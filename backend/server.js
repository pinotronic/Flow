const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { exec } = require('child_process');
const { scanProject } = require('./parser/fileScanner');
const { parseFile } = require('./parser/treeParser');
const { buildIR } = require('./ir/irBuilder');
const { resolveCallReferences } = require('./ir/crossFileResolver');
const { analyzeFunction, refineCodeWithAI, refactorStructureWithAI, suggestCodeImprovements, suggestInlineCompletions } = require('./ai/aiProvider');
const { buildReactFlowGraph } = require('./graph/graphBuilder');
const { appendLocalHistory, createBackup, restoreLatestBackup, runValidation, tryAutoCommit, rollbackWithGitCheckout } = require('./codegen/updateEngine');
const cache = require('./ai/aiCache');
const logger = require('./utils/logger');
const appConfig = require('../config/config.json');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

const parseCache = new Map();
const AI_FUNCTION_TIMEOUT_MS = Math.max(2000, Number(appConfig.aiFunctionTimeoutMs) || 12000);

function withTimeout(promise, ms, label = 'operation') {
  return Promise.race([
    promise,
    new Promise((_, reject) => {
      const timeout = setTimeout(() => {
        clearTimeout(timeout);
        reject(new Error(`${label} timed out after ${ms}ms`));
      }, ms);
    })
  ]);
}

function buildParseCacheKey(fileInfo) {
  return [fileInfo.path, fileInfo.ext, fileInfo.size, Math.floor(fileInfo.mtimeMs || 0)].join('|');
}

function resolveTargetPath(requestedPath, root) {
  const rootPath = root ? path.resolve(String(root)) : null;
  const isAbsolute = path.isAbsolute(String(requestedPath));
  const resolvedPath = isAbsolute
    ? path.resolve(String(requestedPath))
    : rootPath
      ? path.resolve(rootPath, String(requestedPath))
      : path.resolve(String(requestedPath));

  if (rootPath) {
    const withinRoot = resolvedPath === rootPath || resolvedPath.startsWith(rootPath + path.sep);
    if (!withinRoot) {
      throw new Error('Path is outside of analyzed project root');
    }
  }

  return { resolvedPath, rootPath };
}

function detectLanguageFromFile(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.rs') return 'rust';
  if (ext === '.cs') return 'csharp';
  if (ext === '.ts' || ext === '.tsx') return 'typescript';
  if (ext === '.js' || ext === '.jsx') return 'javascript';
  if (ext === '.py') return 'python';
  if (ext === '.php' || ext === '.inc' || ext === '.phtml') return 'php';
  return 'unknown';
}

function buildSimpleDiff(beforeContent, afterContent) {
  const beforeLines = String(beforeContent || '').split('\n');
  const afterLines = String(afterContent || '').split('\n');
  const max = Math.max(beforeLines.length, afterLines.length);
  const out = [];

  for (let i = 0; i < max; i++) {
    const a = beforeLines[i];
    const b = afterLines[i];
    if (a === b) {
      out.push(`  ${a === undefined ? '' : a}`);
      continue;
    }
    if (a !== undefined) out.push(`- ${a}`);
    if (b !== undefined) out.push(`+ ${b}`);
  }

  return out.join('\n');
}

function buildSnippetAroundLine(content, line, radius = 25) {
  const lines = String(content || '').split('\n');
  const target = Math.max(1, Math.min(Number(line) || 1, lines.length || 1));
  const start = Math.max(1, target - radius);
  const end = Math.min(lines.length, target + radius);

  const out = [];
  for (let i = start; i <= end; i++) {
    out.push(`${String(i).padStart(4, ' ')} | ${lines[i - 1] || ''}`);
  }
  return out.join('\n');
}

function buildSnippetAroundOffset(content, offset, radiusChars = 1200) {
  const text = String(content || '');
  const idx = Math.max(0, Math.min(Number(offset) || 0, text.length));
  const start = Math.max(0, idx - radiusChars);
  const end = Math.min(text.length, idx + radiusChars);
  return text.slice(start, end);
}

function localCompletionFallback(language, prefix = '') {
  const p = String(prefix || '').toLowerCase();
  const byLang = {
    javascript: ['const', 'let', 'function', 'return', 'if', 'for', 'await', 'try', 'catch'],
    typescript: ['const', 'let', 'interface', 'type', 'function', 'return', 'if', 'for', 'await'],
    python: ['def', 'return', 'if', 'for', 'while', 'try', 'except', 'import', 'from'],
    rust: ['fn', 'let', 'mut', 'if', 'match', 'for', 'while', 'return', 'impl'],
    php: ['function', 'return', 'if', 'foreach', 'while', 'try', 'catch', 'public', 'private']
  };

  const list = byLang[String(language || '').toLowerCase()] || ['if', 'for', 'return'];
  return list
    .filter(item => !p || item.toLowerCase().startsWith(p))
    .slice(0, 6)
    .map(item => ({ label: item, insertText: item, detail: 'Sugerencia local', type: 'keyword' }));
}

function simulateFlowPath(
  nodes,
  edges,
  startNodeId,
  maxSteps = 200,
  branchPreference = 'true',
  simulationMode = 'local',
  maxCallDepth = 4
) {
  const nodeIds = new Set((nodes || []).map(n => n.id));
  const nodeById = new Map((nodes || []).map(n => [n.id, n]));
  const safeEdges = (edges || []).filter(e => nodeIds.has(e.source) && nodeIds.has(e.target));

  const outgoing = new Map();
  const incomingCount = new Map();
  for (const n of nodes || []) {
    outgoing.set(n.id, []);
    incomingCount.set(n.id, 0);
  }
  for (const e of safeEdges) {
    const list = outgoing.get(e.source) || [];
    list.push(e);
    outgoing.set(e.source, list);
    incomingCount.set(e.target, (incomingCount.get(e.target) || 0) + 1);
  }

  const preferredEntries = (nodes || []).filter(n => n.type === 'entry').map(n => n.id);
  const fallbackEntries = (nodes || []).filter(n => (incomingCount.get(n.id) || 0) === 0).map(n => n.id);
  const chosenStart = startNodeId && nodeIds.has(startNodeId)
    ? startNodeId
    : (preferredEntries[0] || fallbackEntries[0] || ((nodes || [])[0] && nodes[0].id));

  if (!chosenStart) return [];

  const visitBudget = new Map();
  const path = [];
  const callStack = [];
  let current = chosenStart;
  const mode = String(simulationMode || 'local').toLowerCase() === 'interprocedural' ? 'interprocedural' : 'local';
  const depthLimit = Math.max(0, Math.min(Number(maxCallDepth) || 4, 12));

  const rankEdge = (edge) => {
    const pref = String(branchPreference || 'true').toLowerCase();
    const type = String(edge?.data?.edgeType || '').toLowerCase();

    const primary = pref === 'false'
      ? ['false', 'control', 'true', 'loop-back']
      : pref === 'control'
        ? ['control', 'true', 'false', 'loop-back']
        : ['true', 'control', 'false', 'loop-back'];

    const idx = primary.indexOf(type);
    return idx === -1 ? 99 : idx + 1;
  };

  for (let step = 0; step < maxSteps && current; step++) {
    const currentNode = nodeById.get(current) || {};
    const budgetKey = `${current}|${callStack.length}`;
    const budget = visitBudget.get(budgetKey) || 0;
    if (budget >= 2) break;
    visitBudget.set(budgetKey, budget + 1);

    path.push({
      nodeId: current,
      viaEdgeId: path.length > 0 ? path[path.length - 1].nextEdgeId || null : null,
      stackDepth: callStack.length,
      transition: null
    });

    // Returning from a function is represented by return nodes or dead-ends in interprocedural mode.
    const isReturnLike = String(currentNode.type || '').toLowerCase() === 'return';
    if (mode === 'interprocedural' && callStack.length > 0 && isReturnLike) {
      const frame = callStack.pop();
      if (frame?.returnNodeId && nodeIds.has(frame.returnNodeId)) {
        path[path.length - 1].nextEdgeId = null;
        path[path.length - 1].transition = 'return';
        current = frame.returnNodeId;
        continue;
      }
    }

    const outs = outgoing.get(current) || [];
    if (outs.length === 0) {
      if (mode === 'interprocedural' && callStack.length > 0) {
        const frame = callStack.pop();
        if (frame?.returnNodeId && nodeIds.has(frame.returnNodeId)) {
          path[path.length - 1].nextEdgeId = null;
          path[path.length - 1].transition = 'return';
          current = frame.returnNodeId;
          continue;
        }
      }
      break;
    }

    const crossEdges = outs.filter(e => String(e.id || '').startsWith('cross_'));
    const localEdges = outs.filter(e => !String(e.id || '').startsWith('cross_'));

    if (mode === 'interprocedural' && crossEdges.length > 0 && callStack.length < depthLimit) {
      const rankedCross = [...crossEdges].sort((a, b) => rankEdge(a) - rankEdge(b));
      const rankedLocal = [...localEdges].sort((a, b) => rankEdge(a) - rankEdge(b));

      const nextCross = rankedCross[0];
      const resumeEdge = rankedLocal[0] || null;

      callStack.push({
        callerNodeId: current,
        returnNodeId: resumeEdge ? resumeEdge.target : null
      });

      path[path.length - 1].nextEdgeId = nextCross.id;
      path[path.length - 1].transition = 'call';
      current = nextCross.target;
      continue;
    }

    // Deterministic choice with optional branch preference for what-if simulation.
    const ranked = [...outs].sort((a, b) => {
      return rankEdge(a) - rankEdge(b);
    });

    const nextEdge = ranked[0];
    path[path.length - 1].nextEdgeId = nextEdge.id;
    current = nextEdge.target;
  }

  return path.map((p, idx) => ({
    index: idx,
    nodeId: p.nodeId,
    edgeId: p.viaEdgeId || null,
    nextEdgeId: p.nextEdgeId || null,
    stackDepth: p.stackDepth || 0,
    transition: p.transition || null
  }));
}

function runShellCommand(command, cwd, timeout = 180000) {
  return new Promise((resolve) => {
    exec(command, { cwd, timeout, windowsHide: true }, (error, stdout, stderr) => {
      resolve({
        ok: !error,
        exitCode: error && Number.isInteger(error.code) ? error.code : (error ? 1 : 0),
        stdout: stdout || '',
        stderr: stderr || '',
        message: error?.message || ''
      });
    });
  });
}

function guessTestCommand(projectRoot) {
  const pkg = path.join(projectRoot, 'package.json');
  const pyProject = path.join(projectRoot, 'pyproject.toml');
  const reqTxt = path.join(projectRoot, 'requirements.txt');
  const cargo = path.join(projectRoot, 'Cargo.toml');

  if (fs.existsSync(pkg)) return 'npm test';
  if (fs.existsSync(cargo)) return 'cargo test -q';
  if (fs.existsSync(pyProject) || fs.existsSync(reqTxt)) return 'pytest -q';
  return '';
}

function parseTraceEventsFromOutput(text) {
  const events = [];
  const lines = String(text || '').split(/\r?\n/);

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed.startsWith('CODEVIZ_TRACE:')) continue;

    const payload = trimmed.slice('CODEVIZ_TRACE:'.length).trim();
    if (!payload) continue;

    try {
      const parsed = JSON.parse(payload);
      if (!parsed || typeof parsed !== 'object') continue;
      events.push({
        file: String(parsed.file || ''),
        line: Number(parsed.line) || 0,
        vars: parsed.vars && typeof parsed.vars === 'object' ? parsed.vars : {},
        message: String(parsed.message || ''),
        ts: parsed.ts || null
      });
    } catch {
      // Ignore malformed trace lines.
    }
  }

  return events;
}

function mapRuntimeTraceToSteps(nodes, edges, events) {
  const normalizedNodes = Array.isArray(nodes) ? nodes : [];
  const normalizedEdges = Array.isArray(edges) ? edges : [];
  const edgeMap = new Map(normalizedEdges.map(e => [`${e.source}->${e.target}`, e.id]));

  const resolveNodeForEvent = (event) => {
    const targetFile = String(event.file || '').replace(/\\/g, '/').toLowerCase();
    const targetLine = Number(event.line) || 0;
    if (!targetFile || targetLine <= 0) return null;

    return normalizedNodes.find(n => {
      const file = String(n.data?.file || '').replace(/\\/g, '/').toLowerCase();
      const sm = n.data?.sourceMap || {};
      const start = Number(sm.startLine || n.data?.line || 0);
      const end = Number(sm.endLine || start);

      const sameFile = file.endsWith(targetFile) || targetFile.endsWith(file);
      return sameFile && targetLine >= start && targetLine <= end;
    }) || null;
  };

  const mapped = [];
  let prevNodeId = null;
  for (let i = 0; i < events.length; i++) {
    const event = events[i];
    const node = resolveNodeForEvent(event);
    if (!node) continue;

    const edgeId = prevNodeId ? (edgeMap.get(`${prevNodeId}->${node.id}`) || null) : null;
    mapped.push({
      index: mapped.length,
      nodeId: node.id,
      edgeId,
      nextEdgeId: null,
      state: event.vars || {},
      traceMessage: event.message || ''
    });
    prevNodeId = node.id;
  }

  for (let i = 0; i < mapped.length - 1; i++) {
    const a = mapped[i];
    const b = mapped[i + 1];
    a.nextEdgeId = edgeMap.get(`${a.nodeId}->${b.nodeId}`) || null;
  }

  return mapped;
}

async function buildGraphForFile(absoluteFilePath, projectRoot, useAI = false, options = {}) {
  const rawExt = options.ext || path.extname(absoluteFilePath).slice(1).toLowerCase();
  const ext = rawExt === 'inc' || rawExt === 'phtml' ? 'php' : rawExt;
  const relativePath = options.relativePath || (projectRoot
    ? path.relative(projectRoot, absoluteFilePath)
    : absoluteFilePath);

  const parsed = parseFile({
    path: absoluteFilePath,
    relativePath,
    ext
  });

  if (!parsed) {
    return { graph: { nodes: [], edges: [], functions: [], files: [] }, sourceMap: {} };
  }

  let ir = buildIR([parsed]);
  ir = resolveCallReferences(ir);

  let aiResults = [];
  if (useAI && ir.functions.length > 0) {
    const aiPromises = ir.functions.map(async func => {
      const funcNodes = ir.nodes.filter(n => n.function === func.name && n.file === func.file);
      if (funcNodes.length === 0) return null;

      const funcIR = {
        function: func.name,
        file: func.file,
        nodes: funcNodes,
        edges: ir.edges.filter(e => {
          const ids = new Set(funcNodes.map(n => n.id));
          return ids.has(e.source) || ids.has(e.target);
        })
      };

      let result = null;
      try {
        result = await withTimeout(
          analyzeFunction(funcIR),
          AI_FUNCTION_TIMEOUT_MS,
          `AI analysis for ${func.name}`
        );
      } catch (e) {
        logger.warn(e.message);
      }
      return result ? { funcId: func.id, data: result } : null;
    });

    aiResults = (await Promise.allSettled(aiPromises))
      .filter(r => r.status === 'fulfilled' && r.value)
      .map(r => r.value);
  }

  const graph = buildReactFlowGraph(ir, aiResults);
  const sourceMap = {};
  for (const node of graph.nodes) {
    sourceMap[node.id] = node.data?.sourceMap || {
      startLine: node.data?.line || 0,
      endLine: node.data?.line || 0,
      startColumn: 1,
      endColumn: 1
    };
  }

  return { graph, sourceMap };
}

// POST /analyze — analyze a project folder
app.post('/analyze', async (req, res) => {
  const { projectPath, useAI = true } = req.body;
  const resolvedProjectPath = path.resolve(projectPath || '');

  if (!projectPath) {
    return res.status(400).json({ error: 'projectPath is required' });
  }

  if (!fs.existsSync(resolvedProjectPath)) {
    return res.status(404).json({ error: `Path not found: ${resolvedProjectPath}` });
  }

  logger.info(`Analyzing: ${resolvedProjectPath}`);

  try {
    // Step 1: Scan
    const files = scanProject(resolvedProjectPath);
    if (files.length === 0) {
      return res.status(400).json({ error: 'No supported files found in project' });
    }

    // Step 2: Parse
    logger.info(`Parsing ${files.length} files...`);
    let cacheHits = 0;
    const parsed = files.map(f => {
      const cacheKey = buildParseCacheKey(f);
      const cached = parseCache.get(cacheKey);
      if (cached) {
        cacheHits += 1;
        return cached;
      }

      try {
        const parsedFile = parseFile(f);
        if (parsedFile) {
          parseCache.set(cacheKey, parsedFile);
        }
        return parsedFile;
      } catch (e) {
        logger.warn(`Parse error: ${f.path} - ${e.message}`);
        return null;
      }
    }).filter(Boolean);

    if (cacheHits > 0) {
      logger.info(`Parse cache hits: ${cacheHits}/${files.length}`);
    }

    // Step 3: Build IR
    let ir = buildIR(parsed);

    // Step 4: Cross-file resolution
    ir = resolveCallReferences(ir);

    // Step 5: AI Analysis (optional)
    let aiResults = [];
    if (useAI && ir.functions.length > 0) {
      logger.info(`Running AI analysis on ${ir.functions.length} functions...`);

      const maxNodes = appConfig.maxNodesPerFunction || 50;

      const aiPromises = ir.functions.map(async func => {
        const funcNodes = ir.nodes.filter(n => n.function === func.name && n.file === func.file);
        if (funcNodes.length === 0 || funcNodes.length > maxNodes) return null;

        const funcIR = {
          function: func.name,
          file: func.file,
          nodes: funcNodes,
          edges: ir.edges.filter(e => {
            const ids = new Set(funcNodes.map(n => n.id));
            return ids.has(e.source) || ids.has(e.target);
          })
        };

        let result = null;
        try {
          result = await withTimeout(
            analyzeFunction(funcIR),
            AI_FUNCTION_TIMEOUT_MS,
            `AI analysis for ${func.name}`
          );
        } catch (e) {
          logger.warn(e.message);
        }
        return result ? { funcId: func.id, data: result } : null;
      });

      aiResults = (await Promise.allSettled(aiPromises))
        .filter(r => r.status === 'fulfilled' && r.value)
        .map(r => r.value);
    }

    // Step 6: Build React Flow graph
    const graph = buildReactFlowGraph(ir, aiResults);

    res.json({
      success: true,
      graph,
      projectRoot: resolvedProjectPath,
      stats: {
        files: files.length,
        functions: ir.functions.length,
        nodes: graph.nodes.length,
        edges: graph.edges.length,
        aiEnriched: aiResults.length
      }
    });

  } catch (e) {
    logger.error(`Analysis failed: ${e.message}\n${e.stack}`);
    res.status(500).json({ error: e.message });
  }
});

// GET /file — get file contents
app.get('/file', (req, res) => {
  const { path: requestedPath, root } = req.query;
  if (!requestedPath) return res.status(400).json({ error: 'path required' });

  let resolvedPath;
  try {
    ({ resolvedPath } = resolveTargetPath(requestedPath, root));
  } catch (e) {
    return res.status(403).json({ error: e.message });
  }

  try {
    const content = fs.readFileSync(resolvedPath, 'utf8');
    res.json({ content, path: resolvedPath });
  } catch (e) {
    res.status(404).json({ error: `Cannot read file: ${e.message}` });
  }
});

// POST /sync-code — parse current editor code and return refreshed graph without writing to disk
app.post('/sync-code', async (req, res) => {
  const { projectRoot, filePath, content } = req.body;

  if (!projectRoot || !filePath || typeof content !== 'string') {
    return res.status(400).json({ error: 'projectRoot, filePath and content are required' });
  }

  let resolved;
  try {
    resolved = resolveTargetPath(filePath, projectRoot);
  } catch (e) {
    return res.status(403).json({ error: e.message });
  }

  const tempPath = `${resolved.resolvedPath}.codeviz.tmp`;
  try {
    fs.writeFileSync(tempPath, content, 'utf8');
    const originalRelativePath = path.relative(resolved.rootPath || projectRoot, resolved.resolvedPath);
    const originalExt = path.extname(resolved.resolvedPath).slice(1).toLowerCase();
    const { graph, sourceMap } = await buildGraphForFile(tempPath, resolved.rootPath || projectRoot, false, {
      ext: originalExt,
      relativePath: originalRelativePath
    });

    for (const node of graph.nodes) {
      node.data.file = path.relative(resolved.rootPath || projectRoot, resolved.resolvedPath);
    }

    res.json({
      success: true,
      graph,
      sourceMap
    });
  } catch (e) {
    res.status(500).json({ error: e.message });
  } finally {
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch {}
    }
  }
});

// POST /ai/suggest - generate contextual suggestions for selected node or line
app.post('/ai/suggest', async (req, res) => {
  const { projectRoot, filePath, content, line = 1, nodeType = '', nodeLabel = '' } = req.body;

  if (!projectRoot || !filePath || typeof content !== 'string') {
    return res.status(400).json({ error: 'projectRoot, filePath and content are required' });
  }

  let resolved;
  try {
    resolved = resolveTargetPath(filePath, projectRoot);
  } catch (e) {
    return res.status(403).json({ error: e.message });
  }

  const language = detectLanguageFromFile(resolved.resolvedPath);
  const codeSnippet = buildSnippetAroundLine(content, line, 30);

  try {
    const suggestions = await suggestCodeImprovements({
      language,
      filePath: path.relative(resolved.rootPath || projectRoot, resolved.resolvedPath),
      line,
      nodeType,
      nodeLabel,
      codeSnippet
    });

    return res.json({ success: true, language, suggestions });
  } catch (e) {
    logger.warn(`AI suggest failed: ${e.message}`);

    const fallback = [
      {
        id: 'fallback_guard_clause',
        title: 'Agregar guard clause al inicio',
        rationale: 'Reduce anidacion y mejora legibilidad en rutas negativas.',
        instruction: 'Agrega una validacion temprana (guard clause) para entradas invalidas y retorna de inmediato.',
        risk: 'low',
        estimatedImpact: 'Mejora legibilidad y mantenibilidad'
      },
      {
        id: 'fallback_extract_method',
        title: 'Extraer bloque complejo a funcion',
        rationale: 'Reduce complejidad local y facilita pruebas unitarias.',
        instruction: 'Extrae el bloque mas largo o repetitivo a una funcion con nombre descriptivo.',
        risk: 'medium',
        estimatedImpact: 'Mejora modularidad y testabilidad'
      },
      {
        id: 'fallback_logging',
        title: 'Agregar logging en ruta critica',
        rationale: 'Ayuda a observar el flujo y diagnosticar fallos en produccion.',
        instruction: 'Agrega logs estructurados en entradas/salidas y en manejo de errores para esta ruta de codigo.',
        risk: 'low',
        estimatedImpact: 'Mejora observabilidad'
      }
    ];

    return res.json({ success: true, language, suggestions: fallback, fallback: true });
  }
});

// POST /ai/completion - inline code completion candidates (AI with local fallback)
app.post('/ai/completion', async (req, res) => {
  const {
    projectRoot,
    filePath,
    content,
    cursorOffset = 0,
    prefix = '',
    maxItems = 6
  } = req.body || {};

  if (!projectRoot || !filePath || typeof content !== 'string') {
    return res.status(400).json({ error: 'projectRoot, filePath and content are required' });
  }

  let resolved;
  try {
    resolved = resolveTargetPath(filePath, projectRoot);
  } catch (e) {
    return res.status(403).json({ error: e.message });
  }

  const language = detectLanguageFromFile(resolved.resolvedPath);
  const codeSnippet = buildSnippetAroundOffset(content, cursorOffset, 1500);

  try {
    const suggestions = await suggestInlineCompletions({
      language,
      filePath: path.relative(resolved.rootPath || projectRoot, resolved.resolvedPath),
      cursorOffset,
      prefix,
      codeSnippet
    });

    const trimmed = Array.isArray(suggestions) ? suggestions.slice(0, Math.max(1, Math.min(Number(maxItems) || 6, 10))) : [];
    return res.json({ success: true, language, suggestions: trimmed, source: 'ai' });
  } catch (e) {
    logger.warn(`AI completion failed: ${e.message}`);
    const fallback = localCompletionFallback(language, prefix).slice(0, Math.max(1, Math.min(Number(maxItems) || 6, 10)));
    return res.json({ success: true, language, suggestions: fallback, source: 'fallback' });
  }
});

// POST /simulate-flow - compute static flow playback path for current graph
app.post('/simulate-flow', async (req, res) => {
  const {
    nodes = [],
    edges = [],
    startNodeId = null,
    maxSteps = 120,
    branchPreference = 'true',
    simulationMode = 'local',
    maxCallDepth = 4
  } = req.body || {};

  if (!Array.isArray(nodes) || !Array.isArray(edges)) {
    return res.status(400).json({ error: 'nodes and edges arrays are required' });
  }

  try {
    const steps = simulateFlowPath(
      nodes,
      edges,
      startNodeId,
      Math.max(10, Math.min(Number(maxSteps) || 120, 500)),
      branchPreference,
      simulationMode,
      maxCallDepth
    );
    return res.json({
      success: true,
      steps,
      totalSteps: steps.length,
      startNodeId: steps[0]?.nodeId || null,
      branchPreference,
      simulationMode: String(simulationMode || 'local').toLowerCase() === 'interprocedural' ? 'interprocedural' : 'local',
      maxCallDepth: Math.max(0, Math.min(Number(maxCallDepth) || 4, 12))
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// POST /simulate-flow/real-trace - run tests and map runtime trace events to graph steps
app.post('/simulate-flow/real-trace', async (req, res) => {
  const {
    projectRoot,
    nodes = [],
    edges = [],
    testCommand = '',
    maxSteps = 200,
    startNodeId = null,
    branchPreference = 'true',
    simulationMode = 'local',
    maxCallDepth = 4
  } = req.body || {};

  if (!projectRoot || !Array.isArray(nodes) || !Array.isArray(edges)) {
    return res.status(400).json({ error: 'projectRoot, nodes and edges are required' });
  }

  const resolvedRoot = path.resolve(String(projectRoot));
  if (!fs.existsSync(resolvedRoot)) {
    return res.status(404).json({ error: `Project path not found: ${resolvedRoot}` });
  }

  const command = String(testCommand || '').trim() || guessTestCommand(resolvedRoot);
  if (!command) {
    const steps = simulateFlowPath(
      nodes,
      edges,
      startNodeId,
      Math.max(10, Math.min(Number(maxSteps) || 200, 500)),
      branchPreference,
      simulationMode,
      maxCallDepth
    );

    return res.json({
      success: true,
      source: 'static-fallback',
      steps,
      totalSteps: steps.length,
      command: null,
      simulationMode: String(simulationMode || 'local').toLowerCase() === 'interprocedural' ? 'interprocedural' : 'local',
      maxCallDepth: Math.max(0, Math.min(Number(maxCallDepth) || 4, 12)),
      runtime: {
        ok: false,
        exitCode: null,
        traceEvents: 0,
        outputTail: 'No se pudo determinar automaticamente el comando de test. Se uso fallback estatico.'
      }
    });
  }

  try {
    const run = await runShellCommand(command, resolvedRoot, 300000);
    const mergedOutput = `${run.stdout}\n${run.stderr}`.trim();
    const events = parseTraceEventsFromOutput(mergedOutput);

    let steps = [];
    let source = 'runtime';
    if (events.length > 0) {
      steps = mapRuntimeTraceToSteps(nodes, edges, events).slice(0, Math.max(10, Math.min(Number(maxSteps) || 200, 1000)));
    }

    if (steps.length === 0) {
      // Fallback to static simulation when runtime events are unavailable.
      source = 'static-fallback';
      steps = simulateFlowPath(
        nodes,
        edges,
        startNodeId,
        Math.max(10, Math.min(Number(maxSteps) || 200, 500)),
        branchPreference,
        simulationMode,
        maxCallDepth
      );
    }

    return res.json({
      success: true,
      source,
      steps,
      totalSteps: steps.length,
      command,
      simulationMode: String(simulationMode || 'local').toLowerCase() === 'interprocedural' ? 'interprocedural' : 'local',
      maxCallDepth: Math.max(0, Math.min(Number(maxCallDepth) || 4, 12)),
      runtime: {
        ok: run.ok,
        exitCode: run.exitCode,
        traceEvents: events.length,
        outputTail: mergedOutput.split(/\r?\n/).slice(-25).join('\n')
      }
    });
  } catch (e) {
    return res.status(500).json({ error: e.message });
  }
});

// POST /update-code — LLM-assisted reverse editing + validation + history
app.post('/update-code', async (req, res) => {
  const {
    projectRoot,
    filePath,
    graph,
    structuralChanges = [],
    isStructuralEdit = false,
    dryRun = false,
    originalCode,
    updatedCode,
    proposedCode,
    changeInstructions,
    useAIRefiner = true,
    autoCommit = false
  } = req.body;

  if (!projectRoot || !filePath) {
    return res.status(400).json({ error: 'projectRoot and filePath are required' });
  }

  let resolved;
  try {
    resolved = resolveTargetPath(filePath, projectRoot);
  } catch (e) {
    return res.status(403).json({ error: e.message });
  }

  if (!fs.existsSync(resolved.resolvedPath)) {
    return res.status(404).json({ error: `File not found: ${resolved.resolvedPath}` });
  }

  try {
    const beforeContent = typeof originalCode === 'string'
      ? originalCode
      : fs.readFileSync(resolved.resolvedPath, 'utf8');

    const startedAt = Date.now();
    let nextCode = typeof proposedCode === 'string'
      ? proposedCode
      : (typeof updatedCode === 'string' ? updatedCode : beforeContent);
    let refinerSummary = '';
    let warnings = [];
    const language = detectLanguageFromFile(resolved.resolvedPath);

    if (!proposedCode && useAIRefiner) {
      if (isStructuralEdit && structuralChanges.length > 0) {
        const structuralResult = await refactorStructureWithAI({
          graph,
          originalCode: beforeContent,
          changeInstructions,
          structuralChanges,
          language
        });
        nextCode = structuralResult.updatedCode;
        refinerSummary = structuralResult.summary || '';
        warnings = structuralResult.warnings || [];
      } else {
        const refineResult = await refineCodeWithAI({
          graph,
          originalCode: beforeContent,
          changeInstructions
        });
        nextCode = refineResult.updatedCode;
        refinerSummary = refineResult.summary || '';
      }
    }

    if (typeof nextCode !== 'string' || nextCode.length === 0) {
      throw new Error('Generated code is empty');
    }

    if (dryRun) {
      return res.json({
        success: true,
        dryRun: true,
        path: resolved.resolvedPath,
        language,
        code: nextCode,
        refinerSummary,
        warnings,
        diff: buildSimpleDiff(beforeContent, nextCode)
      });
    }

    const backupPath = createBackup(resolved.resolvedPath);
    const originalExt = path.extname(resolved.resolvedPath);
    const tempPath = `${resolved.resolvedPath}.temp${originalExt}`;
    fs.writeFileSync(tempPath, nextCode, 'utf8');

    // Python syntax can be validated directly from temp file.
    // Project-wide compilers (cargo/tsc/dotnet) require staged file content in place.
    if (language !== 'python') {
      fs.copyFileSync(tempPath, resolved.resolvedPath);
    }

    const validationTarget = language === 'python' ? tempPath : resolved.resolvedPath;
    const validation = await runValidation(validationTarget, resolved.rootPath || projectRoot);
    if (!validation.ok) {
      if (fs.existsSync(tempPath)) {
        try { fs.unlinkSync(tempPath); } catch {}
      }

      let rollback = { ok: false, reason: 'Not attempted' };
      if (isStructuralEdit) {
        rollback = await rollbackWithGitCheckout(resolved.rootPath || projectRoot, resolved.resolvedPath);
      }
      if (!rollback.ok) {
        fs.writeFileSync(resolved.resolvedPath, beforeContent, 'utf8');
        rollback = { ok: true, reason: 'Original file preserved (temp validation failed)' };
      }

      return res.status(422).json({
        success: false,
        error: 'Validation failed. Original file was preserved.',
        validation,
        backupPath,
        rollback
      });
    }

    fs.copyFileSync(tempPath, resolved.resolvedPath);
    if (fs.existsSync(tempPath)) {
      try { fs.unlinkSync(tempPath); } catch {}
    }

    const historyPath = appendLocalHistory(
      resolved.rootPath || projectRoot,
      resolved.resolvedPath,
      beforeContent,
      nextCode,
      {
        changeInstructions: changeInstructions || '',
        refinerSummary
      }
    );

    let gitResult = { committed: false, reason: 'Auto-commit disabled' };
    if (autoCommit) {
      gitResult = await tryAutoCommit(
        resolved.rootPath || projectRoot,
        resolved.resolvedPath,
        `chore(codeviz): update ${path.basename(resolved.resolvedPath)} from node map`
      );
    }

    const { graph: refreshedGraph, sourceMap } = await buildGraphForFile(
      resolved.resolvedPath,
      resolved.rootPath || projectRoot,
      false
    );

    const latencyMs = Date.now() - startedAt;
    res.json({
      success: true,
      path: resolved.resolvedPath,
      language,
      code: nextCode,
      refinerSummary,
      warnings,
      sourceMap,
      graph: refreshedGraph,
      validation,
      backupPath,
      historyPath,
      git: gitResult,
      perf: {
        latencyMs,
        withinTarget: latencyMs <= 3000
      }
    });
  } catch (e) {
    logger.error(`Update failed: ${e.message}`);
    res.status(500).json({ error: e.message });
  }
});

// DELETE /cache — clear AI cache
app.delete('/cache', (req, res) => {
  cache.clear();
  res.json({ success: true });
});

// GET /health
app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString() });
});

// POST /rollback — restore latest shadow backup from .mapper_backups
app.post('/rollback', (req, res) => {
  const { projectRoot, filePath } = req.body;
  if (!projectRoot || !filePath) {
    return res.status(400).json({ error: 'projectRoot and filePath are required' });
  }

  let resolved;
  try {
    resolved = resolveTargetPath(filePath, projectRoot);
  } catch (e) {
    return res.status(403).json({ error: e.message });
  }

  try {
    const restore = restoreLatestBackup(resolved.resolvedPath);
    if (!restore.ok) {
      return res.status(404).json({ success: false, error: restore.reason });
    }

    return res.json({
      success: true,
      path: resolved.resolvedPath,
      backupPath: restore.backupPath
    });
  } catch (e) {
    return res.status(500).json({ success: false, error: e.message });
  }
});

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  logger.ok(`Backend server running on http://localhost:${PORT}`);
});
