import * as ElkModule from 'elkjs/lib/elk.bundled.js';

function resolveElkCtor(mod) {
  const nestedDefault = mod?.default;
  const nestedModuleExports = mod?.['module.exports'];
  return (
    (typeof mod === 'function' && mod) ||
    (typeof mod.default === 'function' && mod.default) ||
    (typeof mod.default?.default === 'function' && mod.default.default) ||
    (typeof mod.default?.ELK === 'function' && mod.default.ELK) ||
    (typeof mod.default?.default?.default === 'function' && mod.default.default.default) ||
    (typeof mod['module.exports'] === 'function' && mod['module.exports']) ||
    (typeof mod['module.exports']?.default === 'function' && mod['module.exports'].default) ||
    (typeof nestedDefault?.['module.exports'] === 'function' && nestedDefault['module.exports']) ||
    (typeof nestedModuleExports?.default === 'function' && nestedModuleExports.default) ||
    (typeof mod.ELK === 'function' && mod.ELK) ||
    null
  );
}

const ELK = resolveElkCtor(ElkModule);
const elk = ELK ? new ELK() : null;

const ELK_OPTIONS = {
  'elk.algorithm': 'layered',
  'elk.direction': 'DOWN',
  'elk.layered.spacing.nodeNodeBetweenLayers': '80',
  'elk.spacing.nodeNode': '40',
  'elk.layered.nodePlacement.strategy': 'BRANDES_KOEPF',
  'elk.edgeRouting': 'ORTHOGONAL'
};

export async function applyElkLayout(nodes, edges) {
  if (!nodes || nodes.length === 0) return { nodes, edges };

  const nodeWidth = 180;
  const nodeHeight = 60;

  const elkGraph = {
    id: 'root',
    layoutOptions: ELK_OPTIONS,
    children: nodes.map(n => ({
      id: n.id,
      width: nodeWidth,
      height: nodeHeight
    })),
    edges: edges
      .filter(e => nodes.find(n => n.id === e.source) && nodes.find(n => n.id === e.target))
      .map(e => ({
        id: e.id,
        sources: [e.source],
        targets: [e.target]
      }))
  };

  if (!elk) {
    // Keep the app usable even when ELK module format is incompatible in the browser.
    return {
      nodes: nodes.map((n, i) => ({ ...n, position: { x: 0, y: i * 100 } })),
      edges
    };
  }

  try {
    const layouted = await elk.layout(elkGraph);
    const nodePositions = new Map(layouted.children.map(n => [n.id, { x: n.x, y: n.y }]));

    return {
      nodes: nodes.map(n => ({
        ...n,
        position: nodePositions.get(n.id) || n.position
      })),
      edges
    };
  } catch (e) {
    console.error('ELK layout error:', e);
    // Fallback: stack vertically
    return {
      nodes: nodes.map((n, i) => ({ ...n, position: { x: 0, y: i * 100 } })),
      edges
    };
  }
}
