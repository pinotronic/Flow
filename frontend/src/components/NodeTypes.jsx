import React, { memo } from 'react';
import { Handle, Position } from '@xyflow/react';

const baseStyle = {
  padding: '8px 12px',
  borderRadius: '6px',
  fontSize: '11px',
  fontFamily: 'monospace',
  minWidth: '140px',
  maxWidth: '200px',
  textAlign: 'center',
  border: '1.5px solid',
  boxShadow: '0 2px 8px rgba(0,0,0,0.4)',
  wordBreak: 'break-word',
  lineHeight: '1.4'
};

const styles = {
  entry:  { ...baseStyle, background: '#1a1a2e', borderColor: '#ffffff', color: '#ffffff', borderRadius: '50px' },
  branch: { ...baseStyle, background: '#2d2000', borderColor: '#f59e0b', color: '#fbbf24', transform: 'rotate(0deg)', borderRadius: '4px' },
  loop:   { ...baseStyle, background: '#002d1a', borderColor: '#10b981', color: '#34d399', borderRadius: '50px' },
  state:  { ...baseStyle, background: '#001530', borderColor: '#3b82f6', color: '#60a5fa' },
  call:   { ...baseStyle, background: '#1a0030', borderColor: '#8b5cf6', color: '#a78bfa' },
  io:     { ...baseStyle, background: '#1f1000', borderColor: '#f97316', color: '#fb923c' },
  await:  { ...baseStyle, background: '#00202d', borderColor: '#06b6d4', color: '#22d3ee' },
  return: { ...baseStyle, background: '#002000', borderColor: '#22c55e', color: '#4ade80', borderRadius: '50px' },
  error:  { ...baseStyle, background: '#1f0000', borderColor: '#ef4444', color: '#f87171', borderRadius: '0px' }
};

function BaseNode({ data, type }) {
  const style = styles[type] || styles.state;
  return (
    <div style={style} title={`${data.file}:${data.line}`}>
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
      <div style={{ fontWeight: 'bold', marginBottom: '2px', fontSize: '10px', opacity: 0.7 }}>
        {type.toUpperCase()}
      </div>
      <div>{data.label}</div>
      {data.file && (
        <div style={{ fontSize: '9px', opacity: 0.5, marginTop: '3px' }}>
          {data.file.split('/').pop()}:{data.line}
        </div>
      )}
      <Handle type="source" position={Position.Bottom} style={{ background: '#555' }} />
    </div>
  );
}

export const EntryNode  = memo(({ data }) => <BaseNode data={data} type="entry" />);
export const BranchNode = memo(({ data }) => <BaseNode data={data} type="branch" />);
export const LoopNode   = memo(({ data }) => <BaseNode data={data} type="loop" />);
export const StateNode  = memo(({ data }) => <BaseNode data={data} type="state" />);
export const CallNode   = memo(({ data }) => <BaseNode data={data} type="call" />);
export const IoNode     = memo(({ data }) => <BaseNode data={data} type="io" />);
export const AwaitNode  = memo(({ data }) => <BaseNode data={data} type="await" />);
export const ReturnNode = memo(({ data }) => <BaseNode data={data} type="return" />);
export const ErrorNode  = memo(({ data }) => <BaseNode data={data} type="error" />);

export const nodeTypes = {
  entry:  EntryNode,
  branch: BranchNode,
  loop:   LoopNode,
  state:  StateNode,
  call:   CallNode,
  io:     IoNode,
  await:  AwaitNode,
  return: ReturnNode,
  error:  ErrorNode
};
