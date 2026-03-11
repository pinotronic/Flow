import React, { useEffect, useMemo, useRef, useState } from 'react';
import CodeMirror from '@uiw/react-codemirror';
import { oneDark } from '@codemirror/theme-one-dark';
import { javascript } from '@codemirror/lang-javascript';
import { python } from '@codemirror/lang-python';
import { rust } from '@codemirror/lang-rust';
import { php } from '@codemirror/lang-php';
import { StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView } from '@codemirror/view';

const setFlashLineEffect = StateEffect.define();
const clearFlashLineEffect = StateEffect.define();

const flashLineField = StateField.define({
  create() {
    return Decoration.none;
  },
  update(deco, tr) {
    let next = deco.map(tr.changes);

    for (const effect of tr.effects) {
      if (effect.is(setFlashLineEffect)) {
        const requestedLine = Number(effect.value) > 0 ? Number(effect.value) : 1;
        const clampedLine = Math.max(1, Math.min(requestedLine, tr.state.doc.lines));
        const lineFrom = tr.state.doc.line(clampedLine).from;
        next = Decoration.set([
          Decoration.line({ class: 'cm-line-flash' }).range(lineFrom)
        ]);
      }

      if (effect.is(clearFlashLineEffect)) {
        next = Decoration.none;
      }
    }

    return next;
  },
  provide: field => EditorView.decorations.from(field)
});

function getExtensionsForFile(file) {
  if (!file) return [];
  const ext = file.split('.').pop()?.toLowerCase();
  if (ext === 'js' || ext === 'jsx') return [javascript({ jsx: true })];
  if (ext === 'ts' || ext === 'tsx') return [javascript({ typescript: true })];
  if (ext === 'py') return [python()];
  if (ext === 'rs') return [rust()];
  if (ext === 'php') return [php()];
  return [];
}

export default function CodeViewer({
  file,
  line,
  projectRoot,
  graphSnapshot,
  structuralChanges,
  syncSignal,
  onClose,
  onGraphUpdated,
  onValidationErrors,
  onValidationState,
  onStructuralChangesReset
}) {
  const buildValidationOutput = (validation, fallbackMessage) => {
    const command = validation?.command || '';
    const exitCode = Number.isInteger(validation?.exitCode) ? validation.exitCode : null;
    const output = validation?.output || [
      validation?.stderr || '',
      validation?.stdout || ''
    ].filter(Boolean).join('\n');

    return {
      ok: Boolean(validation?.ok),
      command,
      exitCode,
      output: output || fallbackMessage || ''
    };
  };
  const [content, setContent] = useState('');
  const [originalContent, setOriginalContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);
  const [syncStatus, setSyncStatus] = useState('idle');
  const [changeInstructions, setChangeInstructions] = useState('');
  const [useAIRefiner, setUseAIRefiner] = useState(true);
  const [autoCommit, setAutoCommit] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const [previewCode, setPreviewCode] = useState('');
  const [previewDiff, setPreviewDiff] = useState('');
  const [previewWarnings, setPreviewWarnings] = useState([]);
  const editorViewRef = useRef(null);
  const flashTimerRef = useRef(null);

  const isDirty = content !== originalContent;
  const hasStructuralChanges = Array.isArray(structuralChanges) && structuralChanges.length > 0;
  const cmExtensions = useMemo(() => [
    ...getExtensionsForFile(file),
    flashLineField
  ], [file]);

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
        setOriginalContent(data.content);
      })
      .catch(e => setError(e.message))
      .finally(() => setLoading(false));
  }, [file, projectRoot]);

  useEffect(() => {
    const view = editorViewRef.current;
    if (!view || loading) return;

    const targetLine = Number(line) > 0 ? Number(line) : 1;
    const clampedLine = Math.max(1, Math.min(targetLine, view.state.doc.lines));
    const lineFrom = view.state.doc.line(clampedLine).from;

    view.dispatch({
      // Keep the target line centered so node-to-code navigation is consistent.
      effects: [
        setFlashLineEffect.of(clampedLine),
        EditorView.scrollIntoView(lineFrom, { y: 'center' })
      ],
      selection: { anchor: lineFrom }
    });

    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    flashTimerRef.current = setTimeout(() => {
      const currentView = editorViewRef.current;
      if (!currentView) return;
      currentView.dispatch({ effects: [clearFlashLineEffect.of(true)] });
    }, 1200);

    view.focus();
  }, [file, line, loading]);

  useEffect(() => () => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
  }, []);

  useEffect(() => {
    if (!file || !projectRoot || !isDirty) return;
    const timer = setTimeout(async () => {
      try {
        setSyncStatus('syncing');
        const res = await fetch('/api/sync-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectRoot,
            filePath: file,
            content
          })
        });

        const data = await res.json();
        if (!res.ok || !data.success) throw new Error(data.error || 'Sync failed');

        onGraphUpdated && onGraphUpdated(data.graph, data.sourceMap);
        setSyncStatus('synced');
      } catch (e) {
        setSyncStatus('error');
        setError(e.message);
      }
    }, 500);

    return () => clearTimeout(timer);
  }, [file, projectRoot, content, isDirty, syncSignal, onGraphUpdated]);

  const handleSave = async () => {
    if (!file || !projectRoot) return;
    setSaving(true);
    setError(null);
    onValidationErrors && onValidationErrors([]);

    try {
      if (hasStructuralChanges) {
        const previewRes = await fetch('/api/update-code', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            projectRoot,
            filePath: file,
            graph: graphSnapshot,
            structuralChanges,
            isStructuralEdit: true,
            dryRun: true,
            originalCode: originalContent,
            updatedCode: content,
            changeInstructions,
            useAIRefiner
          })
        });

        const previewData = await previewRes.json();
        if (!previewRes.ok || !previewData.success) {
          throw new Error(previewData.error || 'El preanalisis (dry run) fallo');
        }

        setPreviewCode(previewData.code || '');
        setPreviewDiff(previewData.diff || '');
        setPreviewWarnings(Array.isArray(previewData.warnings) ? previewData.warnings : []);
        setPreviewOpen(true);
        setSaving(false);
        return;
      }

      const res = await fetch('/api/update-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          filePath: file,
          graph: graphSnapshot,
          originalCode: originalContent,
          updatedCode: content,
          changeInstructions,
          useAIRefiner,
          autoCommit
        })
      });

      const data = await res.json();
      if (res.status === 422) {
        onValidationErrors && onValidationErrors(data.validation?.errors || []);
        onValidationState && onValidationState(
          buildValidationOutput(data.validation, data.error || 'Validation failed')
        );
        throw new Error(data.error || 'Validation failed');
      }
      if (!res.ok || !data.success) throw new Error(data.error || 'Update failed');

      setContent(data.code);
      setOriginalContent(data.code);
      onGraphUpdated && onGraphUpdated(data.graph, data.sourceMap);
      onValidationState && onValidationState(
        buildValidationOutput({ ...(data.validation || {}), ok: true }, 'Validacion exitosa.')
      );
      onStructuralChangesReset && onStructuralChangesReset();
      setSyncStatus('saved');
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleApplyPreview = async () => {
    if (!previewCode) return;
    setSaving(true);
    setError(null);

    try {
      const res = await fetch('/api/update-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          filePath: file,
          graph: graphSnapshot,
          structuralChanges,
          isStructuralEdit: true,
          dryRun: false,
          originalCode: originalContent,
          proposedCode: previewCode,
          changeInstructions,
          useAIRefiner: false,
          autoCommit
        })
      });

      const data = await res.json();
      if (res.status === 422) {
        onValidationErrors && onValidationErrors(data.validation?.errors || []);
        onValidationState && onValidationState(
          buildValidationOutput(data.validation, data.error || 'Validation failed')
        );
        throw new Error(data.error || 'Validation failed');
      }
      if (!res.ok || !data.success) throw new Error(data.error || 'Apply failed');

      setContent(data.code);
      setOriginalContent(data.code);
      setPreviewOpen(false);
      setPreviewCode('');
      setPreviewDiff('');
      setPreviewWarnings([]);
      onGraphUpdated && onGraphUpdated(data.graph, data.sourceMap);
      onValidationState && onValidationState(
        buildValidationOutput({ ...(data.validation || {}), ok: true }, 'Validacion exitosa.')
      );
      onStructuralChangesReset && onStructuralChangesReset();
      setSyncStatus('saved');
    } catch (e) {
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  const handleRollback = async () => {
    if (!file || !projectRoot) return;
    setSaving(true);
    setError(null);

    try {
      const rollbackRes = await fetch('/api/rollback', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, filePath: file })
      });
      const rollbackData = await rollbackRes.json();
      if (!rollbackRes.ok || !rollbackData.success) {
        throw new Error(rollbackData.error || 'Rollback failed');
      }

      const query = new URLSearchParams({ path: file });
      if (projectRoot) query.set('root', projectRoot);
      const fileRes = await fetch(`/api/file?${query.toString()}`);
      const fileData = await fileRes.json();
      if (!fileRes.ok || fileData.error) {
        throw new Error(fileData.error || 'Cannot load rolled back file');
      }

      setContent(fileData.content);
      setOriginalContent(fileData.content);
      onValidationErrors && onValidationErrors([]);
      onValidationState && onValidationState({
        ok: true,
        command: 'rollback',
        exitCode: 0,
        output: `Rollback aplicado desde: ${rollbackData.backupPath}`
      });

      const syncRes = await fetch('/api/sync-code', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ projectRoot, filePath: file, content: fileData.content })
      });
      const syncData = await syncRes.json();
      if (syncRes.ok && syncData.success) {
        onGraphUpdated && onGraphUpdated(syncData.graph, syncData.sourceMap);
      }
      onStructuralChangesReset && onStructuralChangesReset();
      setSyncStatus('saved');
    } catch (e) {
      onValidationState && onValidationState({
        ok: false,
        command: 'rollback',
        exitCode: 1,
        output: e.message
      });
      setError(e.message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div style={{
      position: 'fixed', right: 0, top: 0, bottom: 0, width: '460px',
      background: '#0a0a0a', borderLeft: '1px solid #222',
      display: 'flex', flexDirection: 'column', zIndex: 100
    }}>
      <div style={{ padding: '12px 16px', borderBottom: '1px solid #222', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
        <div>
          <div style={{ fontSize: '12px', color: '#22d3ee', fontWeight: 'bold' }}>Editor en vivo</div>
          <div style={{ fontSize: '11px', color: '#94a3b8', fontFamily: 'monospace' }}>
            {file ? file.split('/').slice(-2).join('/') : '-'}{line ? `:${line}` : ''}
          </div>
        </div>
        <button
          onClick={onClose}
          style={{ background: 'none', border: 'none', color: '#666', cursor: 'pointer', fontSize: '18px' }}
        >x</button>
      </div>

      <div style={{ padding: '10px 12px', borderBottom: '1px solid #1f2937', display: 'grid', gap: '8px' }}>
        <input
          type="text"
          value={changeInstructions}
          onChange={(e) => setChangeInstructions(e.target.value)}
          placeholder="Instrucciones de cambio (ej. Agrega un log antes del return)"
          style={{
            width: '100%',
            border: '1px solid #334155',
            borderRadius: '6px',
            background: '#0f172a',
            color: '#e2e8f0',
            fontSize: '12px',
            padding: '8px'
          }}
        />

        <div style={{ display: 'flex', gap: '10px', alignItems: 'center', fontSize: '11px', color: '#94a3b8' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <input type="checkbox" checked={useAIRefiner} onChange={() => setUseAIRefiner(v => !v)} />
            Refinador LLM
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
            <input type="checkbox" checked={autoCommit} onChange={() => setAutoCommit(v => !v)} />
            Auto-commit
          </label>
        </div>

        <div style={{ display: 'flex', gap: '8px' }}>
          <button
            type="button"
            onClick={handleSave}
            disabled={saving || loading || !isDirty}
            style={{
              border: '1px solid #0891b2',
              background: saving ? '#155e75' : '#0e7490',
              color: '#ecfeff',
              fontSize: '12px',
              borderRadius: '6px',
              padding: '8px 12px',
              cursor: 'pointer'
            }}
          >
            {saving ? 'Guardando...' : 'Guardar Cambios'}
          </button>
          <button
            type="button"
            onClick={handleRollback}
            disabled={saving || loading}
            style={{
              border: '1px solid #f59e0b',
              background: '#78350f',
              color: '#fef3c7',
              fontSize: '12px',
              borderRadius: '6px',
              padding: '8px 12px',
              cursor: 'pointer'
            }}
          >
            Deshacer
          </button>
          <span style={{ fontSize: '11px', color: '#64748b', alignSelf: 'center' }}>
            Estado: {syncStatus}{isDirty ? ' (pendiente)' : ''}
          </span>
        </div>
        {hasStructuralChanges && (
          <div style={{ fontSize: '11px', color: '#facc15' }}>
            Ediciones estructurales en cola: {structuralChanges.length}. Guardar ejecuta preanalisis y diff.
          </div>
        )}
      </div>

      <div className="code-editor-container">
        {loading && <div style={{ padding: '16px', color: '#64748b' }}>Cargando...</div>}
        {error && <div style={{ padding: '10px 16px', color: '#ef4444', fontSize: '12px' }}>{error}</div>}
        {!loading && (
          <CodeMirror
            className="code-editor"
            value={content}
            height="100%"
            theme={oneDark}
            extensions={cmExtensions}
            onCreateEditor={(view) => {
              editorViewRef.current = view;
            }}
            onChange={(value) => setContent(value)}
            basicSetup={{
              lineNumbers: true,
              highlightActiveLine: true,
              foldGutter: true
            }}
          />
        )}
      </div>

      {previewOpen && (
        <div style={{
          position: 'absolute',
          inset: '8% 6%',
          background: '#020617',
          border: '1px solid #334155',
          borderRadius: '10px',
          zIndex: 140,
          display: 'grid',
          gridTemplateRows: 'auto 1fr auto'
        }}>
          <div style={{ padding: '10px 12px', borderBottom: '1px solid #1e293b', color: '#e2e8f0', fontSize: '13px', fontWeight: 700 }}>
            Vista previa de diff (preanalisis)
          </div>
          <div style={{ padding: '10px', overflow: 'auto', fontFamily: 'monospace', fontSize: '11px', color: '#cbd5e1', whiteSpace: 'pre' }}>
            {previewDiff || '(No diff)'}
            {previewWarnings.length > 0 && `\n\nWarnings:\n- ${previewWarnings.join('\n- ')}`}
          </div>
          <div style={{ padding: '10px', borderTop: '1px solid #1e293b', display: 'flex', gap: '8px', justifyContent: 'flex-end' }}>
            <button
              type="button"
              onClick={() => setPreviewOpen(false)}
              style={{
                border: '1px solid #475569',
                background: '#1e293b',
                color: '#e2e8f0',
                borderRadius: '6px',
                padding: '6px 10px',
                cursor: 'pointer'
              }}
            >
              Cancelar
            </button>
            <button
              type="button"
              onClick={handleApplyPreview}
              style={{
                border: '1px solid #0ea5e9',
                background: '#0369a1',
                color: '#e0f2fe',
                borderRadius: '6px',
                padding: '6px 10px',
                cursor: 'pointer'
              }}
            >
              Aplicar refactor estructural
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
