const express = require('express');
const cors = require('cors');
const path = require('path');
const fs = require('fs');
const { scanProject } = require('./parser/fileScanner');
const { parseFile } = require('./parser/treeParser');
const { buildIR } = require('./ir/irBuilder');
const { resolveCallReferences } = require('./ir/crossFileResolver');
const { analyzeFunction } = require('./ai/aiProvider');
const { buildReactFlowGraph } = require('./graph/graphBuilder');
const cache = require('./ai/aiCache');
const logger = require('./utils/logger');

const app = express();
app.use(cors());
app.use(express.json({ limit: '50mb' }));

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
    const parsed = files.map(f => {
      try {
        return parseFile(f);
      } catch (e) {
        logger.warn(`Parse error: ${f.path} - ${e.message}`);
        return null;
      }
    }).filter(Boolean);

    // Step 3: Build IR
    let ir = buildIR(parsed);

    // Step 4: Cross-file resolution
    ir = resolveCallReferences(ir);

    // Step 5: AI Analysis (optional)
    let aiResults = [];
    if (useAI && ir.functions.length > 0) {
      logger.info(`Running AI analysis on ${ir.functions.length} functions...`);

      const config = require('../config/config.json');
      const maxNodes = config.maxNodesPerFunction || 50;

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

        const result = await analyzeFunction(funcIR);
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
      return res.status(403).json({ error: 'Path is outside of analyzed project root' });
    }
  }

  try {
    const content = fs.readFileSync(resolvedPath, 'utf8');
    res.json({ content, path: resolvedPath });
  } catch (e) {
    res.status(404).json({ error: `Cannot read file: ${e.message}` });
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

const PORT = process.env.PORT || 3001;
app.listen(PORT, () => {
  logger.ok(`Backend server running on http://localhost:${PORT}`);
});
