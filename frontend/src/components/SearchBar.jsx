import React, { useState } from 'react';

export default function SearchBar({ functions, onSelect }) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);

  const filtered = query.length > 1
    ? functions.filter(f =>
        f.name.toLowerCase().includes(query.toLowerCase()) ||
        f.file.toLowerCase().includes(query.toLowerCase())
      ).slice(0, 10)
    : [];

  return (
    <div style={{ position: 'relative', width: '100%' }}>
      <input
        type="text"
        placeholder="Search function..."
        value={query}
        onChange={e => { setQuery(e.target.value); setOpen(true); }}
        onBlur={() => setTimeout(() => setOpen(false), 200)}
        style={{
          width: '100%', padding: '8px 12px', background: '#1a1a1a',
          border: '1px solid #333', borderRadius: '6px', color: '#e0e0e0',
          fontSize: '13px', outline: 'none'
        }}
      />
      {open && filtered.length > 0 && (
        <div style={{
          position: 'absolute', top: '100%', left: 0, right: 0,
          background: '#1a1a1a', border: '1px solid #333', borderRadius: '6px',
          zIndex: 1000, maxHeight: '200px', overflowY: 'auto'
        }}>
          {filtered.map(f => (
            <div
              key={f.id}
              onClick={() => { onSelect(f); setQuery(''); setOpen(false); }}
              style={{
                padding: '8px 12px', cursor: 'pointer', fontSize: '12px',
                borderBottom: '1px solid #222'
              }}
              onMouseEnter={e => e.target.style.background = '#2a2a2a'}
              onMouseLeave={e => e.target.style.background = 'transparent'}
            >
              <span style={{ color: '#a78bfa' }}>{f.name}</span>
              <span style={{ color: '#555', marginLeft: '8px' }}>{f.file}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
