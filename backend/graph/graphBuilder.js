const logger = require('../utils/logger');

const NODE_TYPE_MAP = {
  entry: 'entry',
  branch: 'branch',
  loop: 'loop',
  state: 'state',
  call: 'call',
  io: 'io',
  await: 'await',
  return: 'return',
  error: 'error'
};

function buildReactFlowGraph(ir, aiResults) {
  const rfNodes = [];
  const rfEdges = [];

  // Build a map of funcId -> aiResult
  const aiByFunc = new Map();
  if (aiResults) {
    for (const result of aiResults) {
      if (result && result.funcId && result.data) {
        aiByFunc.set(result.funcId, result.data);
      }
    }
  }

  // Process each function as a subgraph
  for (const func of ir.functions) {
    const aiData = aiByFunc.get(func.id);

    if (aiData && aiData.nodes && aiData.nodes.length > 0) {
      // Use AI-enriched nodes
      for (const node of aiData.nodes) {
        rfNodes.push({
          id: node.id,
          type: node.type in NODE_TYPE_MAP ? node.type : 'state',
          data: {
            label: node.label,
            file: node.file || func.file,
            line: node.line || 0,
            sourceMap: node.sourceMap || null,
            function: func.name,
            funcId: func.id
          },
          position: { x: 0, y: 0 } // will be set by ELK layout
        });
      }
      for (const edge of aiData.edges) {
        rfEdges.push({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: 'smoothstep',
          animated: edge.type === 'async' || edge.type === 'await',
          label: edge.label || '',
          data: { edgeType: edge.type }
        });
      }
    } else {
      // Use IR nodes directly (fallback)
      const funcNodes = ir.nodes.filter(n => n.function === func.name && n.file === func.file);
      for (const node of funcNodes) {
        rfNodes.push({
          id: node.id,
          type: node.type in NODE_TYPE_MAP ? node.type : 'state',
          data: {
            label: node.label,
            file: node.file,
            line: node.span ? node.span.startLine : 0,
            sourceMap: node.span
              ? {
                startLine: node.span.startLine,
                endLine: node.span.endLine,
                startColumn: node.span.startColumn || 1,
                endColumn: node.span.endColumn || 1
              }
              : null,
            function: func.name,
            funcId: func.id
          },
          position: { x: 0, y: 0 }
        });
      }

      const funcNodeIds = new Set(funcNodes.map(n => n.id));
      // Keep per-function edges local; cross-function edges are appended once later.
      const funcEdges = ir.edges.filter(e => funcNodeIds.has(e.source) && funcNodeIds.has(e.target));
      for (const edge of funcEdges) {
        rfEdges.push({
          id: edge.id,
          source: edge.source,
          target: edge.target,
          type: 'smoothstep',
          animated: edge.type === 'async' || edge.type === 'await',
          label: edge.type === 'true' ? 'true' : edge.type === 'false' ? 'false' : '',
          data: { edgeType: edge.type }
        });
      }
    }
  }

  // Append cross-reference edges only once (avoids duplicate React keys in EdgeRenderer).
  const rfNodeIds = new Set(rfNodes.map(n => n.id));
  const crossEdges = ir.edges.filter(e => e.crossFile || e.id.startsWith('cross_'));
  for (const edge of crossEdges) {
    if (!rfNodeIds.has(edge.source) || !rfNodeIds.has(edge.target)) continue;
    rfEdges.push({
      id: edge.id,
      source: edge.source,
      target: edge.target,
      type: 'smoothstep',
      animated: edge.type === 'async' || edge.type === 'await',
      label: '',
      data: { edgeType: edge.type }
    });
  }

  // Last line of defense against duplicated IDs from mixed sources.
  const uniqueEdges = [];
  const seenEdgeIds = new Set();
  for (const edge of rfEdges) {
    if (seenEdgeIds.has(edge.id)) continue;
    seenEdgeIds.add(edge.id);
    uniqueEdges.push(edge);
  }

  logger.ok(`React Flow graph: ${rfNodes.length} nodes, ${uniqueEdges.length} edges`);
  return { nodes: rfNodes, edges: uniqueEdges, functions: ir.functions, files: ir.files };
}

module.exports = { buildReactFlowGraph };
