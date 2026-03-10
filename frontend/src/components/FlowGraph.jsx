import React, { useCallback, useEffect, useState } from 'react';
import {
  ReactFlow, Controls, MiniMap, Background,
  useNodesState, useEdgesState, useReactFlow,
  ReactFlowProvider
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import { nodeTypes } from './NodeTypes';
import { applyElkLayout } from '../graph/layout';

function FlowGraphInner({ rawNodes, rawEdges, onNodeClick }) {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [layoutDone, setLayoutDone] = useState(false);
  const { fitView } = useReactFlow();

  useEffect(() => {
    if (!rawNodes || rawNodes.length === 0) return;
    setLayoutDone(false);

    applyElkLayout(rawNodes, rawEdges).then(({ nodes: laid, edges: laidEdges }) => {
      setNodes(laid);
      setEdges(laidEdges);
      setLayoutDone(true);
    });
  }, [rawNodes, rawEdges]);

  useEffect(() => {
    if (layoutDone) {
      setTimeout(() => fitView({ padding: 0.1, duration: 600 }), 50);
    }
  }, [layoutDone]);

  const handleNodeClick = useCallback((event, node) => {
    onNodeClick && onNodeClick(node);
  }, [onNodeClick]);

  const edgeStyle = useCallback((edge) => {
    const type = edge.data?.edgeType;
    const color = type === 'true' ? '#10b981' : type === 'false' ? '#ef4444' : type === 'loop-back' ? '#f59e0b' : '#555';
    return { stroke: color, strokeWidth: 1.5 };
  }, []);

  return (
    <ReactFlow
      nodes={nodes}
      edges={edges.map(e => ({ ...e, style: edgeStyle(e), markerEnd: { type: 'arrowclosed', color: '#555' } }))}
      onNodesChange={onNodesChange}
      onEdgesChange={onEdgesChange}
      onNodeClick={handleNodeClick}
      nodeTypes={nodeTypes}
      fitView
      minZoom={0.05}
      maxZoom={3}
      style={{ background: '#0d0d0d' }}
    >
      <Background color="#1a1a1a" gap={20} />
      <Controls style={{ background: '#1a1a1a', border: '1px solid #333' }} />
      <MiniMap
        style={{ background: '#1a1a1a', border: '1px solid #333' }}
        nodeColor={n => {
          const colors = { entry: '#fff', branch: '#f59e0b', loop: '#10b981', state: '#3b82f6', call: '#8b5cf6', io: '#f97316', await: '#06b6d4', return: '#22c55e', error: '#ef4444' };
          return colors[n.type] || '#555';
        }}
      />
    </ReactFlow>
  );
}

export default function FlowGraph({ rawNodes, rawEdges, onNodeClick }) {
  return (
    <ReactFlowProvider>
      <FlowGraphInner rawNodes={rawNodes} rawEdges={rawEdges} onNodeClick={onNodeClick} />
    </ReactFlowProvider>
  );
}
