const logger = require('../utils/logger');

function resolveCallReferences(ir) {
  // Build index: functionName -> funcId
  const funcByName = new Map();
  for (const func of ir.functions) {
    funcByName.set(func.name, func.id);
  }

  // Find call nodes and try to link them to their target functions
  const crossEdges = [];
  for (const node of ir.nodes) {
    if (node.type === 'call' || node.type === 'io') {
      const calledName = node.label.replace('(...)', '').trim();
      if (funcByName.has(calledName)) {
        const targetFuncId = funcByName.get(calledName);
        const targetFunc = ir.functions.find(f => f.id === targetFuncId);
        if (targetFunc && targetFunc.nodeIds.length > 0) {
          crossEdges.push({
            id: `cross_${node.id}_${targetFuncId}`,
            type: 'control',
            source: node.id,
            target: targetFunc.nodeIds[0], // entry node of target function
            crossFile: node.file !== targetFunc.file
          });
        }
      }
    }
  }

  ir.edges.push(...crossEdges);
  logger.ok(`Cross-file resolver: added ${crossEdges.length} cross-reference edges`);
  return ir;
}

module.exports = { resolveCallReferences };
