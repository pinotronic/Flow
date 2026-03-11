import React, { useState, useCallback, useRef, useEffect } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import Sidebar from './components/Sidebar';
import CodeViewer from './components/CodeViewer';
import ErrorConsole from './components/ErrorConsole';
import { nodeTypes } from './components/NodeTypes';
import { applyElkLayout } from './graph/layout';
import {
  ReactFlow, Controls, MiniMap, Background,
  useNodesState, useEdgesState, useReactFlow, addEdge
} from '@xyflow/react';

const edgeColor = (type) => {
  if (type === 'true') return '#10b981';
  if (type === 'false') return '#ef4444';
  if (type === 'loop-back') return '#f59e0b';
  if (type === 'async' || type === 'await') return '#06b6d4';
  if (type === 'error') return '#ef4444';
  return '#444';
};

function AppInner() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [stats, setStats] = useState(null);
  const [functions, setFunctions] = useState([]);
  const [selectedNode, setSelectedNode] = useState(null);
  const [projectRoot, setProjectRoot] = useState('');
  const [loading, setLoading] = useState(false);
  const [useAI, setUseAI] = useState(true);
  const [error, setError] = useState(null);
  const [syncSignal, setSyncSignal] = useState(0);
  const [validationErrors, setValidationErrors] = useState([]);
  const [validationFile, setValidationFile] = useState('');
  const [validationState, setValidationState] = useState({ ok: true, command: '', output: '', exitCode: null });
  const [structuralChanges, setStructuralChanges] = useState([]);
  const nodesRef = useRef([]);
  const { fitView, setCenter } = useReactFlow();

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  const getStableNodeKey = useCallback((node) => {
    const sourceMap = node.data?.sourceMap || {};
    const startLine = sourceMap.startLine || node.data?.line || 0;
    const startColumn = sourceMap.startColumn || 1;
    return [
      node.data?.file || '',
      node.data?.function || '',
      node.type || '',
      startLine,
      startColumn
    ].join('|');
  }, []);

  const decorateWithValidation = useCallback((nextNodes, file, errors) => {
    if (!file || !Array.isArray(errors) || errors.length === 0) {
      return nextNodes.map(n => ({
        ...n,
        data: { ...n.data, validationError: null }
      }));
    }

    return nextNodes.map(node => {
      if (node.data?.file !== file) {
        return { ...node, data: { ...node.data, validationError: null } };
      }

      const sm = node.data?.sourceMap || {};
      const start = sm.startLine || node.data?.line || 0;
      const end = sm.endLine || start;
      const hit = errors.find(err => Number(err.line) >= start && Number(err.line) <= end);

      return {
        ...node,
        data: {
          ...node.data,
          validationError: hit ? hit.message || 'Validation error' : null
        }
      };
    });
  }, []);

  const annotateOrphans = useCallback((nextNodes, nextEdges) => {
    const idSet = new Set(nextNodes.map(n => n.id));
    const incoming = new Map();
    const outgoing = new Map();

    for (const node of nextNodes) {
      incoming.set(node.id, 0);
      outgoing.set(node.id, []);
    }

    for (const edge of nextEdges) {
      if (!idSet.has(edge.source) || !idSet.has(edge.target)) continue;
      incoming.set(edge.target, (incoming.get(edge.target) || 0) + 1);
      const list = outgoing.get(edge.source) || [];
      list.push(edge.target);
      outgoing.set(edge.source, list);
    }

    const entryIds = nextNodes
      .filter(n => n.type === 'entry' || incoming.get(n.id) === 0)
      .map(n => n.id);

    const reachable = new Set(entryIds);
    const stack = [...entryIds];
    while (stack.length > 0) {
      const id = stack.pop();
      const targets = outgoing.get(id) || [];
      for (const target of targets) {
        if (reachable.has(target)) continue;
        reachable.add(target);
        stack.push(target);
      }
    }

    return nextNodes.map(node => ({
      ...node,
      data: {
        ...node.data,
        orphaned: node.type !== 'entry' && !reachable.has(node.id)
      }
    }));
  }, []);

  const getLabelType = useCallback((label) => {
    const text = String(label || '').toLowerCase();
    if (text.includes('string')) return 'string';
    if (text.includes('int') || text.includes('integer') || text.includes('number')) return 'number';
    if (text.includes('bool')) return 'boolean';
    return null;
  }, []);

  const edgeCreatesCycle = useCallback((source, target, nextEdges) => {
    const adjacency = new Map();
    for (const edge of nextEdges) {
      if (!adjacency.has(edge.source)) adjacency.set(edge.source, []);
      adjacency.get(edge.source).push(edge.target);
    }

    const stack = [target];
    const visited = new Set();
    while (stack.length > 0) {
      const current = stack.pop();
      if (current === source) return true;
      if (visited.has(current)) continue;
      visited.add(current);
      for (const next of adjacency.get(current) || []) {
        if (!visited.has(next)) stack.push(next);
      }
    }
    return false;
  }, []);

  const applyGraphPayload = useCallback(async (graph) => {
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return;

    const previousNodes = nodesRef.current;
    const previousByKey = new Map(previousNodes.map(n => [getStableNodeKey(n), n.id]));
    const idMap = new Map();

    const stableNodes = graph.nodes.map(node => {
      const key = getStableNodeKey(node);
      const previousId = previousByKey.get(key);
      if (!previousId) return node;
      idMap.set(node.id, previousId);
      return { ...node, id: previousId };
    });

    const remappedEdges = graph.edges.map(edge => {
      const source = idMap.get(edge.source) || edge.source;
      const target = idMap.get(edge.target) || edge.target;
      return {
        ...edge,
        source,
        target,
        id: `${edge.id}__${source}__${target}`
      };
    });

    const uniqueEdges = [];
    const seen = new Set();
    for (const edge of remappedEdges) {
      if (seen.has(edge.id)) continue;
      seen.add(edge.id);
      uniqueEdges.push(edge);
    }

    const validatedNodes = decorateWithValidation(stableNodes, validationFile, validationErrors);
    const preparedNodes = annotateOrphans(validatedNodes, uniqueEdges);
    const { nodes: laid, edges: laidEdges } = await applyElkLayout(preparedNodes, uniqueEdges);
    const styledEdges = laidEdges.map(e => ({
      ...e,
      style: {
        stroke: e.data?.invalidType ? '#ef4444' : edgeColor(e.data?.edgeType),
        strokeWidth: 1.5,
        strokeDasharray: e.data?.invalidType ? '5 4' : undefined
      },
      markerEnd: { type: 'arrowclosed', color: '#555' }
    }));

    nodesRef.current = laid;
    setNodes(laid);
    setEdges(styledEdges);
  }, [decorateWithValidation, getStableNodeKey, setEdges, setNodes, validationErrors, validationFile]);

  const analyzeProject = useCallback(async () => {
    const projectPath = prompt('Ingresa la ruta absoluta de la carpeta del proyecto:');
    if (!projectPath) return;

    setLoading(true);
    setError(null);
    setSelectedNode(null);

    try {
      const res = await fetch('/api/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectPath, useAI })
      });

      const data = await res.json();
      if (!res.ok || !data.success) throw new Error(data.error || 'Analysis failed');

      const { graph } = data;

      // Apply ELK layout
      const { nodes: laid, edges: laidEdges } = await applyElkLayout(
        graph.nodes,
        graph.edges
      );

      const styledEdges = laidEdges.map(e => ({
        ...e,
        style: { stroke: edgeColor(e.data?.edgeType), strokeWidth: 1.5 },
        markerEnd: { type: 'arrowclosed', color: '#555' }
      }));

      setNodes(laid);
      nodesRef.current = laid;
      setEdges(styledEdges);
      setStructuralChanges([]);
      setStats(data.stats);
      setFunctions(graph.functions || []);
      setProjectRoot(data.projectRoot || projectPath);

      setTimeout(() => fitView({ padding: 0.1, duration: 800 }), 100);

    } catch (e) {
      setError(e.message);
      console.error(e);
    } finally {
      setLoading(false);
    }
  }, [useAI, fitView]);

  const handleFunctionSelect = useCallback((func) => {
    const funcNodes = nodes.filter(n => n.data?.funcId === func.id);
    if (funcNodes.length > 0) {
      const first = funcNodes[0];
      setCenter(first.position.x + 90, first.position.y + 30, { zoom: 1.5, duration: 600 });
    }
  }, [nodes, setCenter]);

  const handleNodeClick = useCallback((node) => {
    const sm = node?.data?.sourceMap || {};
    const resolvedLine = Number(node?.data?.line) > 0
      ? Number(node.data.line)
      : (Number(sm.startLine) > 0 ? Number(sm.startLine) : 1);

    setSelectedNode(
      node?.data?.file
        ? {
          file: node.data.file,
          line: resolvedLine,
          nodeId: node.id,
          nodeType: node.type || node.data?.nodeType || '',
          nodeLabel: node.data?.label || ''
        }
        : null
    );
  }, []);

  const handleGraphUpdated = useCallback((graph) => {
    applyGraphPayload(graph);
  }, [applyGraphPayload]);

  const handleValidationErrors = useCallback((errors) => {
    const normalized = Array.isArray(errors) ? errors : [];
    setValidationErrors(normalized);
    setValidationFile(selectedNode?.file || '');

    const next = decorateWithValidation(nodesRef.current, selectedNode?.file || '', normalized);
    nodesRef.current = next;
    setNodes(next);
  }, [decorateWithValidation, selectedNode?.file, setNodes]);

  const handleValidationState = useCallback((state) => {
    const nextState = {
      ok: Boolean(state?.ok),
      command: state?.command || '',
      output: state?.output || '',
      exitCode: Number.isInteger(state?.exitCode) ? state.exitCode : null
    };

    setValidationState(nextState);
  }, []);

  const handleNodesChange = useCallback((changes) => {
    onNodesChange(changes);
    setSyncSignal(v => v + 1);
  }, [onNodesChange]);

  const handleEdgesChange = useCallback((changes) => {
    onEdgesChange(changes);
    setSyncSignal(v => v + 1);
  }, [onEdgesChange]);

  const handleNodeDragStop = useCallback(() => {
    setSyncSignal(v => v + 1);
  }, []);

  const handleNodesDelete = useCallback((deletedNodes) => {
    if (!Array.isArray(deletedNodes) || deletedNodes.length === 0) return;

    setStructuralChanges(prev => ([
      ...prev,
      ...deletedNodes.map(node => ({
        type: 'node-delete',
        nodeId: node.id,
        file: node.data?.file || '',
        sourceMap: node.data?.sourceMap || null,
        timestamp: Date.now()
      }))
    ]));
    setSyncSignal(v => v + 1);
  }, []);

  const handleEdgesDelete = useCallback((deletedEdges) => {
    if (!Array.isArray(deletedEdges) || deletedEdges.length === 0) return;

    setStructuralChanges(prev => ([
      ...prev,
      ...deletedEdges.map(edge => ({
        type: 'edge-delete',
        edgeId: edge.id,
        source: edge.source,
        target: edge.target,
        timestamp: Date.now()
      }))
    ]));

    const currentNodes = nodesRef.current;
    const currentEdgeIds = new Set(deletedEdges.map(e => e.id));
    const nextEdges = edges.filter(e => !currentEdgeIds.has(e.id));
    const orphaned = annotateOrphans(currentNodes, nextEdges);
    nodesRef.current = orphaned;
    setNodes(orphaned);
    setSyncSignal(v => v + 1);
  }, [annotateOrphans, edges, setNodes]);

  const handleConnect = useCallback((connection) => {
    if (!connection?.source || !connection?.target) return;

    const sourceNode = nodesRef.current.find(n => n.id === connection.source);
    const targetNode = nodesRef.current.find(n => n.id === connection.target);
    const nextEdgeCandidate = {
      ...connection,
      id: `edge_manual_${connection.source}_${connection.target}_${Date.now()}`,
      type: 'smoothstep',
      data: { edgeType: 'control' }
    };

    const candidateEdges = [...edges, nextEdgeCandidate];
    const hasCycle = edgeCreatesCycle(connection.source, connection.target, candidateEdges);
    if (hasCycle) {
      setError('Advertencia: esta conexion crea un ciclo potencial no deseado.');
      setStructuralChanges(prev => ([
        ...prev,
        {
          type: 'connect-rejected',
          source: connection.source,
          target: connection.target,
          reason: 'cycle-detected',
          timestamp: Date.now()
        }
      ]));
      return;
    }

    const sourceType = getLabelType(sourceNode?.data?.label);
    const targetType = getLabelType(targetNode?.data?.label);
    const isTypeInvalid = sourceType && targetType && sourceType !== targetType;

    const newEdge = {
      ...nextEdgeCandidate,
      data: {
        edgeType: isTypeInvalid ? 'error' : 'control',
        invalidType: isTypeInvalid,
        sourceType,
        targetType
      },
      label: isTypeInvalid ? 'type-mismatch' : '',
      style: {
        stroke: isTypeInvalid ? '#ef4444' : edgeColor('control'),
        strokeWidth: 1.5,
        strokeDasharray: isTypeInvalid ? '5 4' : undefined
      },
      markerEnd: { type: 'arrowclosed', color: '#555' }
    };

    setEdges(eds => addEdge(newEdge, eds));
    setStructuralChanges(prev => ([
      ...prev,
      {
        type: 'connect',
        source: connection.source,
        target: connection.target,
        sourceType,
        targetType,
        invalidType: isTypeInvalid,
        timestamp: Date.now()
      }
    ]));

    if (isTypeInvalid) {
      setError(`Advertencia de tipo: no se puede conectar de forma segura ${sourceType} -> ${targetType}`);
    }

    setSyncSignal(v => v + 1);
  }, [edgeCreatesCycle, edges, getLabelType, setEdges]);

  const resetStructuralChanges = useCallback(() => {
    setStructuralChanges([]);
  }, []);

  return (
    <div style={{ display: 'flex', height: '100vh', width: '100vw', background: '#0d0d0d' }}>
      <Sidebar
        stats={stats}
        functions={functions}
        onFunctionSelect={handleFunctionSelect}
        onAnalyze={analyzeProject}
        loading={loading}
        useAI={useAI}
        onToggleAI={() => setUseAI(v => !v)}
      />

      <div style={{ flex: 1, position: 'relative' }}>
        <div style={{
          position: 'absolute',
          top: '12px',
          right: '14px',
          zIndex: 20,
          border: `1px solid ${validationState.ok ? '#16a34a' : '#ef4444'}`,
          background: validationState.ok ? 'rgba(22, 163, 74, 0.14)' : 'rgba(127, 29, 29, 0.24)',
          color: validationState.ok ? '#86efac' : '#fca5a5',
          borderRadius: '999px',
          padding: '6px 12px',
          fontSize: '12px',
          fontWeight: 700
        }}>
          {validationState.ok ? '✓ Compila' : '✗ Error de compilacion'}
        </div>

        {error && (
          <div style={{
            position: 'absolute', top: '16px', left: '50%', transform: 'translateX(-50%)',
            background: '#1f0000', border: '1px solid #ef4444', borderRadius: '8px',
            padding: '10px 20px', color: '#f87171', fontSize: '13px', zIndex: 10
          }}>
            {error}
          </div>
        )}

        {nodes.length === 0 && !loading && (
          <div style={{
            position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%,-50%)',
            textAlign: 'center',
            color: '#cbd5e1',
            background: 'rgba(17, 24, 39, 0.72)',
            border: '1px solid #334155',
            borderRadius: '12px',
            padding: '20px 24px',
            boxShadow: '0 10px 35px rgba(0, 0, 0, 0.4)',
            zIndex: 5
          }}>
            <div style={{ fontSize: '40px', marginBottom: '10px', color: '#60a5fa' }}>&#x2B21;</div>
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginBottom: '6px', color: '#f8fafc' }}>No hay proyecto cargado</div>
            <div style={{ fontSize: '13px', color: '#cbd5e1', marginBottom: '12px' }}>Haz clic en "Abrir Proyecto" en el panel izquierdo para analizar tu codigo</div>
            <button
              type="button"
              onClick={analyzeProject}
              style={{
                padding: '10px 14px',
                borderRadius: '8px',
                border: '1px solid #3b82f6',
                background: '#1d4ed8',
                color: '#fff',
                fontSize: '13px',
                fontWeight: 'bold',
                cursor: 'pointer'
              }}
            >
              Abrir Proyecto
            </button>
          </div>
        )}

        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={handleNodesChange}
          onEdgesChange={handleEdgesChange}
          onNodeDragStop={handleNodeDragStop}
          onNodesDelete={handleNodesDelete}
          onEdgesDelete={handleEdgesDelete}
          onConnect={handleConnect}
          onNodeClick={(_, node) => handleNodeClick(node)}
          nodeTypes={nodeTypes}
          fitView
          minZoom={0.02}
          maxZoom={4}
          style={{ background: '#0d0d0d' }}
        >
          <Background color="#1a1a1a" gap={24} variant="dots" />
          <Controls style={{ background: '#111', border: '1px solid #222' }} />
          <MiniMap
            style={{ background: '#111', border: '1px solid #222' }}
            nodeColor={n => {
              const c = { entry:'#fff', branch:'#f59e0b', loop:'#10b981', state:'#3b82f6', call:'#8b5cf6', io:'#f97316', await:'#06b6d4', return:'#22c55e', error:'#ef4444' };
              return c[n.type] || '#555';
            }}
          />
        </ReactFlow>
      </div>

      {selectedNode && (
        <CodeViewer
          file={selectedNode.file}
          line={selectedNode.line}
          nodeType={selectedNode.nodeType}
          nodeLabel={selectedNode.nodeLabel}
          projectRoot={projectRoot}
          graphSnapshot={{ nodes, edges }}
          structuralChanges={structuralChanges}
          syncSignal={syncSignal}
          onGraphUpdated={handleGraphUpdated}
          onValidationErrors={handleValidationErrors}
          onValidationState={handleValidationState}
          onStructuralChangesReset={resetStructuralChanges}
          onClose={() => setSelectedNode(null)}
        />
      )}

      <ErrorConsole
        validationState={validationState}
        leftOffset={260}
        rightOffset={selectedNode ? 460 : 0}
      />
    </div>
  );
}

export default function App() {
  return (
    <ReactFlowProvider>
      <AppInner />
    </ReactFlowProvider>
  );
}
