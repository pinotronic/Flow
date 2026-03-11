import React from 'react';
import SearchBar from './SearchBar';

const typeColors = {
  entry: '#ffffff', branch: '#f59e0b', loop: '#10b981',
  state: '#3b82f6', call: '#8b5cf6', io: '#f97316',
  await: '#06b6d4', return: '#22c55e', error: '#ef4444'
};

export default function Sidebar({
  stats,
  functions,
  onFunctionSelect,
  onAnalyze,
  loading,
  useAI,
  onToggleAI,
  collapsed = false,
  onToggleCollapse
}) {
  return (
    <div style={{
      width: collapsed ? '46px' : '260px', background: '#111', borderRight: '1px solid #222',
      display: 'flex', flexDirection: 'column', padding: collapsed ? '8px' : '16px', gap: collapsed ? '10px' : '16px',
      height: '100vh', overflow: 'hidden'
    }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: collapsed ? 'center' : 'space-between', gap: '8px' }}>
        {!collapsed && (
          <div>
            <h1 style={{ fontSize: '16px', fontWeight: 'bold', color: '#fff', marginBottom: '4px' }}>
              Code Flow
            </h1>
            <p style={{ fontSize: '11px', color: '#555' }}>Sistema de observabilidad</p>
          </div>
        )}
        <button
          type="button"
          onClick={onToggleCollapse}
          title={collapsed ? 'Expandir menu lateral' : 'Colapsar menu lateral'}
          style={{
            width: '30px',
            height: '30px',
            border: '1px solid #334155',
            borderRadius: '6px',
            background: '#0f172a',
            color: '#cbd5e1',
            cursor: 'pointer',
            fontSize: '13px',
            fontWeight: 'bold'
          }}
        >
          {collapsed ? '>' : '<'}
        </button>
      </div>

      <div>
        <button
          onClick={onAnalyze}
          disabled={loading}
          style={{
            width: '100%', padding: '10px', background: loading ? '#1a1a1a' : '#4f46e5',
            color: loading ? '#555' : '#fff', border: 'none', borderRadius: '6px',
            cursor: loading ? 'not-allowed' : 'pointer', fontWeight: 'bold', fontSize: '13px'
          }}
        >
          {collapsed ? (loading ? '...' : '+') : (loading ? 'Analizando...' : 'Abrir Proyecto')}
        </button>
        {!collapsed && (
          <label style={{ display: 'flex', alignItems: 'center', gap: '8px', marginTop: '10px', cursor: 'pointer', fontSize: '12px', color: '#888' }}>
            <input type="checkbox" checked={useAI} onChange={onToggleAI} style={{ cursor: 'pointer' }} />
            Usar enriquecimiento con IA
          </label>
        )}
      </div>

      {!collapsed && stats && (
        <div style={{ background: '#1a1a1a', borderRadius: '8px', padding: '12px' }}>
          <div style={{ fontSize: '11px', color: '#555', marginBottom: '8px', textTransform: 'uppercase' }}>Estadisticas</div>
          {[
            ['Archivos', stats.files],
            ['Funciones', stats.functions],
            ['Nodos', stats.nodes],
            ['Conexiones', stats.edges],
            ['Con IA', stats.aiEnriched]
          ].map(([k, v]) => (
            <div key={k} style={{ display: 'flex', justifyContent: 'space-between', fontSize: '12px', padding: '2px 0' }}>
              <span style={{ color: '#666' }}>{k}</span>
              <span style={{ color: '#e0e0e0', fontWeight: 'bold' }}>{v ?? '—'}</span>
            </div>
          ))}
        </div>
      )}

      {!collapsed && functions && functions.length > 0 && (
        <div style={{ flex: 1, overflow: 'hidden', display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <SearchBar functions={functions} onSelect={onFunctionSelect} />
          <div style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '4px' }}>
            {functions.slice(0, 50).map(f => (
              <div
                key={f.id}
                onClick={() => onFunctionSelect(f)}
                style={{
                  padding: '6px 10px', borderRadius: '5px', cursor: 'pointer',
                  background: '#1a1a1a', fontSize: '11px'
                }}
                onMouseEnter={e => e.currentTarget.style.background = '#222'}
                onMouseLeave={e => e.currentTarget.style.background = '#1a1a1a'}
              >
                <div style={{ color: '#a78bfa', fontFamily: 'monospace' }}>{f.name}</div>
                <div style={{ color: '#444', fontSize: '10px' }}>{f.file.split('/').pop()}</div>
              </div>
            ))}
          </div>
        </div>
      )}

      {!collapsed && (
        <div>
          <div style={{ fontSize: '10px', color: '#333', marginBottom: '6px', textTransform: 'uppercase' }}>Leyenda</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px' }}>
            {Object.entries(typeColors).map(([type, color]) => (
              <div key={type} style={{ display: 'flex', alignItems: 'center', gap: '4px', fontSize: '10px', color: '#555' }}>
                <div style={{ width: '8px', height: '8px', borderRadius: '2px', background: color }} />
                {type}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
