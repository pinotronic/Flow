import React, { useEffect, useRef, useState } from 'react';

export default function CodeViewer({ file, line, projectRoot, onClose }) {
  const [content, setContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const viewerRef = useRef(null);

  useEffect(() => {
    if (!file) return;
    setLoading(true);
    setError(null);
    const query = new URLSearchParams({ path: file });
    if (projectRoot) query.set('root', projectRoot);

    fetch(`/api/file?${query.toString()}`)
      .then(r => r.json())
      .then(data => {
        if (data.error) throw new Error(data.error);
        setContent(data.content);
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [file, projectRoot]);

  useEffect(() => {
    if (!content || !line || loading || error) return;

    const target = viewerRef.current?.querySelector(`#line-${Math.max(0, line - 1)}`);
    if (!target) return;

    // Keep the highlighted line near the center of the source panel.
    target.scrollIntoView({ block: 'center', behavior: 'smooth' });

    // Delay flash slightly so it remains visible after smooth scroll settles.
    const startTimer = setTimeout(() => {
      target.classList.remove('line-flash');
      // Force reflow so the animation restarts even if the same line is selected again.
      void target.offsetWidth;
      target.classList.add('line-flash');
    }, 280);

    const endTimer = setTimeout(() => target.classList.remove('line-flash'), 2500);
    return () => {
      clearTimeout(startTimer);
      clearTimeout(endTimer);
    };
  }, [content, line, loading, error]);

  const lines = content.split('\n');
  const targetLine = Math.max(0, (line || 1) - 1);

  return (
    <div style={{
      position: 'fixed', right: 0, top: 0, bottom: 0, width: '400px',
      background: '#0a0a0a', borderLeft: '1px solid #222',
      display: 'flex', flexDirection: 'column', zIndex: 100
    }}>
      <style>{`
        .line-flash {
          animation: lineFlashPulse 2.1s ease-out;
        }

        @keyframes lineFlashPulse {
          0% {
            box-shadow: inset 0 0 0 9999px rgba(250, 204, 21, 0.22);
          }
          100% {
            box-shadow: inset 0 0 0 9999px rgba(250, 204, 21, 0);
          }
        }
      `}</style>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid #222', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: '12px', color: '#a78bfa', fontWeight: 'bold' }}>Source</div>
          <div style={{ fontSize: '11px', color: '#555', fontFamily: 'monospace' }}>
            {file ? file.split('/').slice(-2).join('/') : '—'}{line ? `:${line}` : ''}
          </div>
        </div>
        <button
          onClick={onClose}
          style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', fontSize: '18px' }}
        >×</button>
      </div>
      <div ref={viewerRef} style={{ flex: 1, overflowY: 'auto', fontFamily: 'monospace', fontSize: '12px' }}>
        {loading && <div style={{ padding: '16px', color: '#555' }}>Loading...</div>}
        {error && <div style={{ padding: '16px', color: '#ef4444' }}>{error}</div>}
        {!loading && !error && lines.map((l, i) => (
          <div
            key={i}
            id={`line-${i}`}
            style={{
              display: 'flex',
              background: i === targetLine ? '#1a1500' : 'transparent',
              borderLeft: i === targetLine ? '3px solid #f59e0b' : '3px solid transparent',
              padding: '1px 0'
            }}
          >
            <span style={{ minWidth: '40px', textAlign: 'right', paddingRight: '12px', color: '#444', userSelect: 'none', paddingLeft: '8px' }}>
              {i + 1}
            </span>
            <span style={{ color: '#d4d4d4', whiteSpace: 'pre', flex: 1 }}>{l}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
