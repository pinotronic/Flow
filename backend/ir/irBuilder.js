const crypto = require('crypto');
const logger = require('../utils/logger');

function buildIR(parsedFiles) {
  const ir = {
    files: [],
    functions: [],
    nodes: [],
    edges: []
  };

  for (const parsed of parsedFiles) {
    if (!parsed) continue;

    ir.files.push(parsed.file);

    for (const func of parsed.functions) {
      const funcId = `func_${crypto.createHash('md5').update(`${parsed.file}:${func.name}:${func.startLine}`).digest('hex').substring(0, 8)}`;

      // Entry node
      const entryId = `${funcId}_entry`;
      ir.nodes.push({
        id: entryId,
        type: 'entry',
        language: parsed.ext,
        file: parsed.file,
        function: func.name,
        label: `${func.name} (entry)`,
        span: {
          startLine: func.startLine,
          endLine: func.startLine,
          startColumn: 1,
          endColumn: 1
        }
      });

      // Convert AST nodes to IR nodes
      const irNodes = func.astNodes.map(n => ({
        id: `${funcId}_${n.id}`,
        type: n.type,
        language: parsed.ext,
        file: parsed.file,
        function: func.name,
        label: n.label,
        span: {
          startLine: n.startLine,
          endLine: n.endLine,
          startColumn: n.startColumn || 1,
          endColumn: n.endColumn || 1
        }
      }));

      ir.nodes.push(...irNodes);

      // Build sequential edges
      const allNodes = [{ id: entryId }, ...irNodes];
      for (let i = 0; i < allNodes.length - 1; i++) {
        const src = allNodes[i];
        const tgt = allNodes[i + 1];
        ir.edges.push({
          id: `edge_${src.id}_${tgt.id}`,
          type: 'control',
          source: src.id,
          target: tgt.id
        });

        // Add branch edges
        if (src.type === 'branch') {
          // true branch -> next
          ir.edges[ir.edges.length - 1].type = 'true';
          // false branch -> skip to after branch block
          const afterBranch = allNodes[i + 2] || null;
          if (afterBranch) {
            ir.edges.push({
              id: `edge_false_${src.id}`,
              type: 'false',
              source: src.id,
              target: afterBranch.id
            });
          }
        }

        // Loop back edge
        if (src.type === 'loop') {
          ir.edges.push({
            id: `edge_loopback_${src.id}`,
            type: 'loop-back',
            source: tgt.id,
            target: src.id
          });
        }
      }

      ir.functions.push({
        id: funcId,
        name: func.name,
        file: parsed.file,
        startLine: func.startLine,
        endLine: func.endLine,
        nodeIds: allNodes.map(n => n.id)
      });
    }
  }

  logger.ok(`IR built: ${ir.functions.length} functions, ${ir.nodes.length} nodes, ${ir.edges.length} edges`);
  return ir;
}

module.exports = { buildIR };
