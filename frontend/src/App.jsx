import React, { useState, useCallback } from 'react';
import { ReactFlowProvider } from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import Sidebar from './components/Sidebar';
import CodeViewer from './components/CodeViewer';
import { nodeTypes } from './components/NodeTypes';
import { applyElkLayout } from './graph/layout';
import {
  ReactFlow, Controls, MiniMap, Background,
  useNodesState, useEdgesState, useReactFlow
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
  const { fitView, setCenter } = useReactFlow();

  const analyzeProject = useCallback(async () => {
    const projectPath = prompt('Enter absolute path to project folder:');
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
      setEdges(styledEdges);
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
    setSelectedNode(
      node.data?.file && node.data?.line
        ? { file: node.data.file, line: node.data.line }
        : null
    );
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
            <div style={{ fontSize: '20px', fontWeight: 'bold', marginBottom: '6px', color: '#f8fafc' }}>No project loaded</div>
            <div style={{ fontSize: '13px', color: '#cbd5e1', marginBottom: '12px' }}>Click "Open Project" in the left panel to analyze a codebase</div>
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
              Open Project
            </button>
          </div>
        )}

        <ReactFlow
          nodes={nodes}
          edges={edges}
          onNodesChange={onNodesChange}
          onEdgesChange={onEdgesChange}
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
          projectRoot={projectRoot}
          onClose={() => setSelectedNode(null)}
        />
      )}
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
