import React, { useMemo, useState } from 'react';

function statusPalette(isOk) {
  if (isOk) {
    return {
      border: '#166534',
      headerBg: '#052e16',
      headerText: '#86efac',
      bodyBg: '#020617',
      bodyText: '#d1fae5'
    };
  }

  return {
    border: '#7f1d1d',
    headerBg: '#450a0a',
    headerText: '#fca5a5',
    bodyBg: '#0b0b0b',
    bodyText: '#fecaca'
  };
}

export default function ErrorConsole({ validationState, leftOffset = 260, rightOffset = 0 }) {
  const [minimized, setMinimized] = useState(true);
  const isOk = Boolean(validationState?.ok);
  const palette = statusPalette(isOk);

  const title = useMemo(() => {
    if (isOk) return 'VALIDACION OK';
    return 'VALIDACION FALLIDA';
  }, [isOk]);

  const command = validationState?.command || 'validator';
  const exitCode = validationState?.exitCode;
  const output = validationState?.output || (isOk ? 'Sin errores del compilador/linter.' : 'Sin salida de error.');

  return (
    <div style={{
      position: 'fixed',
      left: `${leftOffset}px`,
      right: `${rightOffset}px`,
      bottom: 0,
      zIndex: 130,
      borderTop: `1px solid ${palette.border}`,
      borderLeft: `1px solid ${palette.border}`,
      borderRight: `1px solid ${palette.border}`,
      borderTopLeftRadius: '8px',
      borderTopRightRadius: '8px',
      overflow: 'hidden',
      boxShadow: '0 -8px 20px rgba(0, 0, 0, 0.4)'
    }}>
      <button
        type="button"
        onClick={() => setMinimized(v => !v)}
        style={{
          width: '100%',
          textAlign: 'left',
          padding: '8px 12px',
          border: 'none',
          background: palette.headerBg,
          color: palette.headerText,
          fontFamily: 'Consolas, Monaco, monospace',
          fontSize: '12px',
          fontWeight: 700,
          cursor: 'pointer',
          display: 'flex',
          justifyContent: 'space-between',
          alignItems: 'center'
        }}
      >
        <span>{title} | {command}{Number.isInteger(exitCode) ? ` | exit ${exitCode}` : ''}</span>
        <span>{minimized ? '[+]' : '[-]'}</span>
      </button>

      {!minimized && (
        <div style={{
          background: palette.bodyBg,
          color: palette.bodyText,
          maxHeight: '220px',
          overflow: 'auto',
          padding: '10px 12px 12px',
          fontFamily: 'Consolas, Monaco, monospace',
          fontSize: '11px',
          lineHeight: 1.45,
          whiteSpace: 'pre-wrap'
        }}>
          {output}
        </div>
      )}
    </div>
  );
}
