const fs = require('fs');
const Parser = require('tree-sitter');
const logger = require('../utils/logger');

let parsers = {};

function getLineFromIndex(text, idx) {
  return text.slice(0, idx).split('\n').length;
}

function getIndexFromLine(lines, lineNumber) {
  let idx = 0;
  for (let i = 0; i < lineNumber - 1 && i < lines.length; i++) {
    idx += lines[i].length + 1;
  }
  return idx;
}

function findMatchingBrace(text, openBraceIdx) {
  let depth = 0;
  for (let i = openBraceIdx; i < text.length; i++) {
    const ch = text[i];
    if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return -1;
}

function extractRustFunctions(code) {
  const fns = [];
  const fnRegex = /^\s*(?:pub(?:\([^)]*\))?\s+)?(?:async\s+)?fn\s+([A-Za-z_]\w*)\s*\(/gm;
  let match;

  while ((match = fnRegex.exec(code)) !== null) {
    const fnName = match[1];
    const startIdx = match.index;
    const bodyStart = code.indexOf('{', match.index);
    if (bodyStart === -1) continue;

    const bodyEnd = findMatchingBrace(code, bodyStart);
    if (bodyEnd === -1) continue;

    const startLine = getLineFromIndex(code, startIdx);
    const endLine = getLineFromIndex(code, bodyEnd);

    fns.push({
      name: fnName,
      startLine,
      endLine,
      bodyStart,
      bodyEnd
    });
  }

  return fns;
}

function extractRustNodes(func, code, filePath) {
  const astNodes = [];
  const lines = code.split('\n');
  let nodeCounter = 0;

  function nodeId(type, line) {
    return `rs_${filePath.replace(/[^a-z0-9]/gi, '_')}_${type}_${line}_${nodeCounter++}`;
  }

  for (let line = func.startLine; line <= func.endLine && line <= lines.length; line++) {
    const rawLine = lines[line - 1] || '';
    const text = rawLine.trim();
    const firstNonWs = rawLine.search(/\S/);
    const startColumn = firstNonWs === -1 ? 1 : firstNonWs + 1;
    const endColumn = startColumn + Math.max(text.length - 1, 0);
    if (!text || text.startsWith('//')) continue;

    if (/^(if\s|if\()/.test(text) || /^(match\s|match\()/.test(text)) {
      astNodes.push({ id: nodeId('branch', line), type: 'branch', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'rust_branch' });
      continue;
    }

    if (/^(for\s|while\s|loop\s*\{?)/.test(text)) {
      astNodes.push({ id: nodeId('loop', line), type: 'loop', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'rust_loop' });
      continue;
    }

    if (/^return\b/.test(text)) {
      astNodes.push({ id: nodeId('return', line), type: 'return', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'rust_return' });
      continue;
    }

    if (text.includes('.await')) {
      astNodes.push({ id: nodeId('await', line), type: 'await', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'rust_await' });
      continue;
    }

    if (/\b(let\s+mut\s+|let\s+|\w+\s*=\s*)/.test(text) && !/(==|!=|<=|>=)/.test(text)) {
      astNodes.push({ id: nodeId('state', line), type: 'state', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'rust_assignment' });
      continue;
    }

    const callMatch = text.match(/([A-Za-z_]\w*(?:::[A-Za-z_]\w*)*)\s*\(/);
    if (callMatch && !/^fn\s/.test(text)) {
      const funcName = callMatch[1];
      const isIO = /println|print|eprintln|read|write|open|fs::|tokio::fs|http|reqwest/.test(funcName.toLowerCase());
      astNodes.push({
        id: nodeId(isIO ? 'io' : 'call', line),
        type: isIO ? 'io' : 'call',
        label: `${funcName}(...)`,
        startLine: line,
        endLine: line,
        startColumn,
        endColumn,
        nodeType: 'rust_call'
      });
    }
  }

  return astNodes;
}

function parseRustFile(fileInfo) {
  const { path: filePath, relativePath } = fileInfo;
  let code;

  try {
    code = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    logger.error(`Cannot read file: ${filePath}`);
    return null;
  }

  const functions = extractRustFunctions(code);

  return {
    file: relativePath,
    ext: 'rs',
    functions: functions.map(f => ({
      name: f.name,
      startLine: f.startLine,
      endLine: f.endLine,
      astNodes: extractRustNodes(f, code, relativePath)
    }))
  };
}

function extractPhpFunctions(code) {
  const fns = [];
  // Support legacy PHP 5 patterns like "function &name(...)" and mixed modifiers.
  const fnRegex = /^\s*(?:(?:abstract|final|public|private|protected|static)\s+)*function\s*&?\s*([A-Za-z_\x80-\xff][\w\x80-\xff]*)\s*\(/gim;
  let match;

  while ((match = fnRegex.exec(code)) !== null) {
    const fnName = match[1];
    const startIdx = match.index;
    const bodyStart = code.indexOf('{', match.index);
    if (bodyStart === -1) continue;

    const bodyEnd = findMatchingBrace(code, bodyStart);
    if (bodyEnd === -1) continue;

    const startLine = getLineFromIndex(code, startIdx);
    const endLine = getLineFromIndex(code, bodyEnd);

    fns.push({ name: fnName, startLine, endLine, bodyStart, bodyEnd });
  }

  return fns;
}

function extractPhpNodes(func, code, filePath) {
  const astNodes = [];
  const lines = code.split('\n');
  let nodeCounter = 0;

  function nodeId(type, line) {
    return `php_${filePath.replace(/[^a-z0-9]/gi, '_')}_${type}_${line}_${nodeCounter++}`;
  }

  for (let line = func.startLine; line <= func.endLine && line <= lines.length; line++) {
    const rawLine = lines[line - 1] || '';
    const text = rawLine.trim();
    const firstNonWs = rawLine.search(/\S/);
    const startColumn = firstNonWs === -1 ? 1 : firstNonWs + 1;
    const endColumn = startColumn + Math.max(text.length - 1, 0);
    if (!text || text.startsWith('//') || text.startsWith('#')) continue;

    if (/^(if\s*\(|elseif\s*\(|switch\s*\()/.test(text)) {
      astNodes.push({ id: nodeId('branch', line), type: 'branch', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'php_branch' });
      continue;
    }

    if (/^(for\s*\(|foreach\s*\(|while\s*\(|do\s*\{?)/.test(text)) {
      astNodes.push({ id: nodeId('loop', line), type: 'loop', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'php_loop' });
      continue;
    }

    if (/^return\b/.test(text)) {
      astNodes.push({ id: nodeId('return', line), type: 'return', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'php_return' });
      continue;
    }

    if (/\$[A-Za-z_]\w*\s*=/.test(text) && !/(==|!=|<=|>=)/.test(text)) {
      astNodes.push({ id: nodeId('state', line), type: 'state', label: text.substring(0, 60), startLine: line, endLine: line, startColumn, endColumn, nodeType: 'php_assignment' });
      continue;
    }

    const callMatch = text.match(/([A-Za-z_]\w*(?:::[A-Za-z_]\w*)?)\s*\(/);
    if (callMatch && !/^function\s/.test(text)) {
      const funcName = callMatch[1];
      const isIO = /echo|print|file_get_contents|file_put_contents|fopen|fwrite|fread|curl|http|request|response|read|write/.test(funcName.toLowerCase());
      astNodes.push({
        id: nodeId(isIO ? 'io' : 'call', line),
        type: isIO ? 'io' : 'call',
        label: `${funcName}(...)`,
        startLine: line,
        endLine: line,
        startColumn,
        endColumn,
        nodeType: 'php_call'
      });
    }
  }

  return astNodes;
}

function parsePhpFile(fileInfo) {
  const { path: filePath, relativePath } = fileInfo;
  let code;

  try {
    code = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    logger.error(`Cannot read file: ${filePath}`);
    return null;
  }

  const functions = extractPhpFunctions(code);

  return {
    file: relativePath,
    ext: 'php',
    functions: functions.map(f => ({
      name: f.name,
      startLine: f.startLine,
      endLine: f.endLine,
      astNodes: extractPhpNodes(f, code, relativePath)
    }))
  };
}

function getParser(ext) {
  if (parsers[ext]) return parsers[ext];

  const parser = new Parser();
  try {
    let Language;
    if (ext === 'js' || ext === 'jsx') {
      Language = require('tree-sitter-javascript');
    } else if (ext === 'ts' || ext === 'tsx') {
      const ts = require('tree-sitter-typescript');
      Language = ext === 'tsx' ? ts.tsx : ts.typescript;
    } else if (ext === 'py') {
      Language = require('tree-sitter-python');
    } else {
      return null;
    }
    parser.setLanguage(Language);
    parsers[ext] = parser;
    return parser;
  } catch (e) {
    logger.error(`Failed to load parser for .${ext}: ${e.message}`);
    return null;
  }
}

const RELEVANT_NODE_TYPES = new Set([
  'function_declaration', 'function_definition', 'arrow_function',
  'method_definition', 'function', 'decorated_definition',
  'if_statement', 'if_statement', 'conditional_expression',
  'for_statement', 'for_in_statement', 'while_statement', 'do_statement',
  'for_statement', 'for_loop', 'while_statement',
  'switch_statement', 'match_statement',
  'return_statement', 'return',
  'try_statement', 'except_clause',
  'await_expression',
  'assignment_expression', 'augmented_assignment', 'assignment',
  'call_expression', 'call',
  'variable_declaration', 'variable_declarator', 'lexical_declaration',
  'expression_statement'
]);

function extractFunctions(node, code, filePath, ext) {
  const functions = [];
  const lines = code.split('\n');

  function getFunctionName(node) {
    // Try various ways to get function name
    if (node.childForFieldName) {
      const nameNode = node.childForFieldName('name');
      if (nameNode) return nameNode.text;
    }
    // Arrow function assigned to variable
    if (node.parent && (node.parent.type === 'variable_declarator' || node.parent.type === 'assignment_expression')) {
      const nameNode = node.parent.childForFieldName ? node.parent.childForFieldName('name') : null;
      if (nameNode) return nameNode.text;
    }
    return 'anonymous';
  }

  function walkForFunctions(node) {
    const isFunctionNode = [
      'function_declaration', 'function_definition', 'arrow_function',
      'method_definition', 'function', 'decorated_definition'
    ].includes(node.type);

    if (isFunctionNode) {
      const name = getFunctionName(node);
      const startLine = node.startPosition.row + 1;
      const endLine = node.endPosition.row + 1;
      const body = lines.slice(node.startPosition.row, node.endPosition.row + 1).join('\n');

      functions.push({
        name,
        startLine,
        endLine,
        body,
        node
      });
    }

    for (let i = 0; i < node.childCount; i++) {
      walkForFunctions(node.child(i));
    }
  }

  walkForFunctions(node);
  return functions;
}

function extractNodesFromFunction(funcNode, code, filePath, ext) {
  const astNodes = [];
  let nodeCounter = 0;
  const lines = code.split('\n');

  function nodeId(type, line) {
    return `${ext}_${filePath.replace(/[^a-z0-9]/gi, '_')}_${type}_${line}_${nodeCounter++}`;
  }

  function getLineText(startLine) {
    return lines[startLine] ? lines[startLine].trim().substring(0, 80) : '';
  }

  function walkNode(node) {
    const type = node.type;
    const startLine = node.startPosition.row + 1;

    if (['if_statement'].includes(type)) {
      const condition = node.childForFieldName ? node.childForFieldName('condition') : null;
      astNodes.push({
        id: nodeId('branch', startLine),
        type: 'branch',
        label: condition ? condition.text.substring(0, 60) : 'if condition',
        startLine,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['for_statement', 'for_in_statement', 'while_statement', 'do_statement', 'for_loop'].includes(type)) {
      astNodes.push({
        id: nodeId('loop', startLine),
        type: 'loop',
        label: getLineText(node.startPosition.row).substring(0, 60) || 'loop',
        startLine,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['switch_statement', 'match_statement'].includes(type)) {
      astNodes.push({
        id: nodeId('branch', startLine),
        type: 'branch',
        label: getLineText(node.startPosition.row).substring(0, 60) || 'switch/match',
        startLine,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['return_statement', 'return'].includes(type)) {
      astNodes.push({
        id: nodeId('return', startLine),
        type: 'return',
        label: getLineText(node.startPosition.row).substring(0, 60) || 'return',
        startLine,
        endLine: startLine,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['try_statement'].includes(type)) {
      astNodes.push({
        id: nodeId('error', startLine),
        type: 'error',
        label: 'try/catch block',
        startLine,
        endLine: node.endPosition.row + 1,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['await_expression'].includes(type)) {
      astNodes.push({
        id: nodeId('await', startLine),
        type: 'await',
        label: getLineText(node.startPosition.row).substring(0, 60) || 'await',
        startLine,
        endLine: startLine,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['assignment_expression', 'augmented_assignment', 'assignment'].includes(type)) {
      const left = node.childForFieldName ? node.childForFieldName('left') : null;
      astNodes.push({
        id: nodeId('state', startLine),
        type: 'state',
        label: left ? `${left.text.substring(0, 40)} = ...` : getLineText(node.startPosition.row).substring(0, 60),
        startLine,
        endLine: startLine,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    } else if (['call_expression', 'call'].includes(type)) {
      const funcNode2 = node.childForFieldName ? node.childForFieldName('function') : null;
      const funcName = funcNode2 ? funcNode2.text.substring(0, 50) : 'call';
      const isIO = /fetch|axios|request|http|console|log|print|write|read|open|close/.test(funcName.toLowerCase());
      astNodes.push({
        id: nodeId(isIO ? 'io' : 'call', startLine),
        type: isIO ? 'io' : 'call',
        label: funcName + '(...)',
        startLine,
        endLine: startLine,
        startColumn: node.startPosition.column + 1,
        endColumn: node.endPosition.column + 1,
        nodeType: type
      });
    }

    // Only recurse into non-function children to avoid nested functions
    const skipTypes = new Set(['function_declaration', 'function_definition', 'arrow_function', 'method_definition', 'function']);
    if (!skipTypes.has(type) || node === funcNode.node) {
      for (let i = 0; i < node.childCount; i++) {
        walkNode(node.child(i));
      }
    }
  }

  walkNode(funcNode.node);
  return astNodes;
}

function parseFile(fileInfo) {
  const { path: filePath, relativePath, ext } = fileInfo;

  if (ext === 'rs') {
    return parseRustFile(fileInfo);
  }

  if (ext === 'php') {
    return parsePhpFile(fileInfo);
  }

  const parser = getParser(ext);
  if (!parser) return null;

  let code;
  try {
    code = fs.readFileSync(filePath, 'utf8');
  } catch (e) {
    logger.error(`Cannot read file: ${filePath}`);
    return null;
  }

  let tree;
  try {
    tree = parser.parse(code);
  } catch (e) {
    logger.error(`Parse error in ${filePath}: ${e.message}`);
    return null;
  }

  const functions = extractFunctions(tree.rootNode, code, relativePath, ext);
  const result = {
    file: relativePath,
    ext,
    functions: functions.map(f => ({
      name: f.name,
      startLine: f.startLine,
      endLine: f.endLine,
      astNodes: extractNodesFromFunction(f, code, relativePath, ext)
    }))
  };

  return result;
}

module.exports = { parseFile };
