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
  const resolvedLine = Number(data?.line) > 0
    ? Number(data.line)
    : (Number(data?.sourceMap?.startLine) > 0 ? Number(data.sourceMap.startLine) : 1);
  const hasValidationError = Boolean(data.validationError);
  const isOrphaned = Boolean(data.orphaned);
  const isSimulationActive = Boolean(data.simulationActive);
  const isSimulationVisited = Boolean(data.simulationVisited);
  const simulationTransition = String(data.simulationTransition || '');
  const simulationStackDepth = Number(data.simulationStackDepth || 0);
  const mergedStyle = hasValidationError
    ? {
      ...style,
      borderColor: '#ef4444',
      boxShadow: '0 0 0 1px #ef4444, 0 0 18px rgba(239, 68, 68, 0.5)'
    }
    : isOrphaned
      ? {
        ...style,
        background: '#2b2f36',
        borderColor: '#6b7280',
        color: '#9ca3af',
        opacity: 0.75,
        boxShadow: '0 0 0 1px rgba(107, 114, 128, 0.5)'
      }
      : isSimulationActive
        ? {
          ...style,
          borderColor: '#22d3ee',
          boxShadow: '0 0 0 1px #22d3ee, 0 0 20px rgba(34, 211, 238, 0.6)'
        }
        : isSimulationVisited
          ? {
            ...style,
            borderColor: '#f59e0b',
            boxShadow: '0 0 0 1px rgba(245, 158, 11, 0.7), 0 0 12px rgba(245, 158, 11, 0.35)'
          }
          : style;

  return (
    <div style={mergedStyle} title={hasValidationError ? data.validationError : `${data.file}:${resolvedLine}`}>
      <Handle type="target" position={Position.Top} style={{ background: '#555' }} />
      <div style={{ fontWeight: 'bold', marginBottom: '2px', fontSize: '10px', opacity: 0.7 }}>
        {type.toUpperCase()}
      </div>
      <div>{data.label}</div>
      {hasValidationError && (
        <div style={{ marginTop: '4px', fontSize: '9px', color: '#fca5a5' }}>
          Validation error
        </div>
      )}
      {isOrphaned && !hasValidationError && (
        <div style={{ marginTop: '4px', fontSize: '9px', color: '#d1d5db' }}>
          Orphaned / unreachable
        </div>
      )}
      {isSimulationActive && (
        <div style={{ marginTop: '4px', fontSize: '9px', color: '#67e8f9' }}>
          Paso activo de simulacion
        </div>
      )}
      {isSimulationActive && simulationTransition === 'call' && (
        <div style={{ marginTop: '4px', fontSize: '9px', color: '#c4b5fd' }}>
          CALL -> entrando a funcion
        </div>
      )}
      {isSimulationActive && simulationTransition === 'return' && (
        <div style={{ marginTop: '4px', fontSize: '9px', color: '#86efac' }}>
          RET -> regresando al caller
        </div>
      )}
      {isSimulationActive && simulationStackDepth > 0 && (
        <div style={{ marginTop: '3px', fontSize: '9px', color: '#cbd5e1' }}>
          Stack depth: {simulationStackDepth}
        </div>
      )}
      {data.file && (
        <div style={{ fontSize: '9px', opacity: 0.5, marginTop: '3px' }}>
          {data.file.split('/').pop()}:{resolvedLine}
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
