import React, { useState, useCallback, useRef, useEffect, useMemo } from 'react';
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

const SIM_PREFS_KEY = 'codeviz.simulation.prefs.v1';
const SIM_DEFAULTS = {
  simulationSpeedMs: 850,
  followSimulation: true,
  followCodeSimulation: true,
  simulationZoom: 1.35,
  branchPreference: 'true',
  simulationMode: 'local',
  maxCallDepth: 4
};

function AppInner() {
  const [nodes, setNodes, onNodesChange] = useNodesState([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState([]);
  const [stats, setStats] = useState(null);
  const [functions, setFunctions] = useState([]);
  const [selectedFunctionId, setSelectedFunctionId] = useState('');
  const [selectedNode, setSelectedNode] = useState(null);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const [projectRoot, setProjectRoot] = useState('');
  const [loading, setLoading] = useState(false);
  const [useAI, setUseAI] = useState(true);
  const [error, setError] = useState(null);
  const [syncSignal, setSyncSignal] = useState(0);
  const [validationErrors, setValidationErrors] = useState([]);
  const [validationFile, setValidationFile] = useState('');
  const [validationState, setValidationState] = useState({ ok: true, command: '', output: '', exitCode: null });
  const [structuralChanges, setStructuralChanges] = useState([]);
  const [simulationSteps, setSimulationSteps] = useState([]);
  const [simulationIndex, setSimulationIndex] = useState(-1);
  const [simulationRunning, setSimulationRunning] = useState(false);
  const [simulationSpeedMs, setSimulationSpeedMs] = useState(SIM_DEFAULTS.simulationSpeedMs);
  const [followSimulation, setFollowSimulation] = useState(SIM_DEFAULTS.followSimulation);
  const [followCodeSimulation, setFollowCodeSimulation] = useState(SIM_DEFAULTS.followCodeSimulation);
  const [simulationZoom, setSimulationZoom] = useState(SIM_DEFAULTS.simulationZoom);
  const [branchPreference, setBranchPreference] = useState(SIM_DEFAULTS.branchPreference);
  const [simulationMode, setSimulationMode] = useState(SIM_DEFAULTS.simulationMode);
  const [maxCallDepth, setMaxCallDepth] = useState(SIM_DEFAULTS.maxCallDepth);
  const [traceCommand, setTraceCommand] = useState('');
  const [simulationSource, setSimulationSource] = useState('static');
  const [runtimeInfo, setRuntimeInfo] = useState(null);
  const [lineFocusToken, setLineFocusToken] = useState(0);
  const [timelineCollapsed, setTimelineCollapsed] = useState(false);
  const [timelineFileFilter, setTimelineFileFilter] = useState('');
  const [timelineVariableFilter, setTimelineVariableFilter] = useState('');
  const [timelineSearch, setTimelineSearch] = useState('');
  const nodesRef = useRef([]);
  const edgesRef = useRef([]);
  const activeTimelineStepRef = useRef(null);
  const { fitView, setCenter } = useReactFlow();

  useEffect(() => {
    try {
      const raw = localStorage.getItem(SIM_PREFS_KEY);
      if (!raw) return;

      const prefs = JSON.parse(raw);
      if (!prefs || typeof prefs !== 'object') return;

      if (typeof prefs.followSimulation === 'boolean') setFollowSimulation(prefs.followSimulation);
      if (typeof prefs.followCodeSimulation === 'boolean') setFollowCodeSimulation(prefs.followCodeSimulation);
      if (typeof prefs.branchPreference === 'string') {
        const allowed = new Set(['true', 'false', 'control']);
        if (allowed.has(prefs.branchPreference)) setBranchPreference(prefs.branchPreference);
      }
      if (typeof prefs.simulationMode === 'string') {
        const allowed = new Set(['local', 'interprocedural']);
        if (allowed.has(prefs.simulationMode)) setSimulationMode(prefs.simulationMode);
      }

      const zoom = Number(prefs.simulationZoom);
      if (Number.isFinite(zoom)) setSimulationZoom(Math.max(1.0, Math.min(2.2, zoom)));

      const speed = Number(prefs.simulationSpeedMs);
      if (Number.isFinite(speed)) setSimulationSpeedMs(Math.max(300, Math.min(1800, speed)));

      const depth = Number(prefs.maxCallDepth);
      if (Number.isFinite(depth)) setMaxCallDepth(Math.max(0, Math.min(8, Math.round(depth))));
    } catch {
      // Ignore malformed local preferences and use defaults.
    }
  }, []);

  useEffect(() => {
    try {
      const payload = {
        followSimulation,
        followCodeSimulation,
        simulationZoom,
        simulationSpeedMs,
        branchPreference,
        simulationMode,
        maxCallDepth
      };
      localStorage.setItem(SIM_PREFS_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage errors (private mode or blocked storage).
    }
  }, [
    branchPreference,
    followCodeSimulation,
    followSimulation,
    maxCallDepth,
    simulationMode,
    simulationSpeedMs,
    simulationZoom
  ]);

  useEffect(() => {
    nodesRef.current = nodes;
  }, [nodes]);

  useEffect(() => {
    edgesRef.current = edges;
  }, [edges]);

  const resetSimulationPreferences = useCallback(() => {
    setSimulationSpeedMs(SIM_DEFAULTS.simulationSpeedMs);
    setFollowSimulation(SIM_DEFAULTS.followSimulation);
    setFollowCodeSimulation(SIM_DEFAULTS.followCodeSimulation);
    setSimulationZoom(SIM_DEFAULTS.simulationZoom);
    setBranchPreference(SIM_DEFAULTS.branchPreference);
    setSimulationMode(SIM_DEFAULTS.simulationMode);
    setMaxCallDepth(SIM_DEFAULTS.maxCallDepth);

    try {
      localStorage.removeItem(SIM_PREFS_KEY);
    } catch {
      // Ignore storage errors (private mode or blocked storage).
    }
  }, []);

  useEffect(() => () => {
    setSimulationRunning(false);
  }, []);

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

  const applyGraphPayload = useCallback(async (graph, options = {}) => {
    if (!graph || !Array.isArray(graph.nodes) || !Array.isArray(graph.edges)) return;

    const previousNodes = nodesRef.current;
    const previousEdges = edgesRef.current;
    const source = String(options?.source || 'unknown');
    const targetFileRaw = String(options?.filePath || '').trim();
    const normalizePath = (p) => String(p || '').replace(/\\/g, '/').toLowerCase();
    const targetFile = normalizePath(targetFileRaw);

    let nextGraph = graph;

    // Sync/save responses are file-scoped. Merge them into current graph instead of replacing all nodes.
    if ((source === 'sync' || source === 'save') && previousNodes.length > 0 && targetFile) {
      // While editing or saving, parser output can be temporarily empty.
      // Keep the last valid graph instead of removing nodes from canvas.
      if (graph.nodes.length === 0) {
        return;
      }

      const incomingNodes = Array.isArray(graph.nodes) ? graph.nodes : [];
      const incomingEdges = Array.isArray(graph.edges) ? graph.edges : [];

      const keptNodes = previousNodes.filter(n => normalizePath(n?.data?.file) !== targetFile);
      const keptNodeIds = new Set(keptNodes.map(n => n.id));

      const keptEdges = previousEdges.filter(e => keptNodeIds.has(e.source) && keptNodeIds.has(e.target));

      nextGraph = {
        ...graph,
        nodes: [...keptNodes, ...incomingNodes],
        edges: [...keptEdges, ...incomingEdges]
      };
    }

    const previousByKey = new Map(previousNodes.map(n => [getStableNodeKey(n), n.id]));
    const idMap = new Map();

    const stableNodes = nextGraph.nodes.map(node => {
      const key = getStableNodeKey(node);
      const previousId = previousByKey.get(key);
      if (!previousId) return node;
      idMap.set(node.id, previousId);
      return { ...node, id: previousId };
    });

    const remappedEdges = nextGraph.edges.map(edge => {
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
    edgesRef.current = styledEdges;
    setSimulationRunning(false);
    setSimulationSteps([]);
    setSimulationIndex(-1);
    setSimulationSource('static');
    setRuntimeInfo(null);
  }, [decorateWithValidation, getStableNodeKey, setEdges, setNodes, validationErrors, validationFile]);

  const getBaseEdgeStyle = useCallback((edge) => ({
    stroke: edge.data?.invalidType ? '#ef4444' : edgeColor(edge.data?.edgeType),
    strokeWidth: 1.5,
    strokeDasharray: edge.data?.invalidType ? '5 4' : undefined
  }), []);

  const clearSimulationOverlay = useCallback(() => {
    const clearedNodes = nodesRef.current.map(n => ({
      ...n,
      data: {
        ...n.data,
        simulationActive: false,
        simulationVisited: false,
        simulationTransition: null,
        simulationStackDepth: 0
      }
    }));

    const clearedEdges = edgesRef.current.map(e => ({
      ...e,
      style: getBaseEdgeStyle(e)
    }));

    nodesRef.current = clearedNodes;
    edgesRef.current = clearedEdges;
    setNodes(clearedNodes);
    setEdges(clearedEdges);
  }, [getBaseEdgeStyle, setEdges, setNodes]);

  const applySimulationFrame = useCallback((index, steps) => {
    if (!Array.isArray(steps) || steps.length === 0 || index < 0 || index >= steps.length) {
      clearSimulationOverlay();
      return;
    }

    const activeStep = steps[index];
    const visitedNodeIds = new Set(steps.slice(0, index + 1).map(s => s.nodeId));
    const visitedEdgeIds = new Set(steps.slice(0, index + 1).map(s => s.edgeId).filter(Boolean));
    const activeEdgeId = activeStep?.nextEdgeId || null;

    const nextNodes = nodesRef.current.map(n => ({
      ...n,
      data: {
        ...n.data,
        simulationVisited: visitedNodeIds.has(n.id),
        simulationActive: n.id === activeStep.nodeId,
        simulationTransition: n.id === activeStep.nodeId ? (activeStep.transition || null) : null,
        simulationStackDepth: n.id === activeStep.nodeId ? Number(activeStep.stackDepth || 0) : 0
      }
    }));

    const nextEdges = edgesRef.current.map(e => {
      let style = getBaseEdgeStyle(e);
      if (visitedEdgeIds.has(e.id)) {
        style = { ...style, stroke: '#f59e0b', strokeWidth: 2.4 };
      }
      if (activeEdgeId && e.id === activeEdgeId) {
        style = { ...style, stroke: '#22d3ee', strokeWidth: 3 };
      }
      return { ...e, style };
    });

    nodesRef.current = nextNodes;
    edgesRef.current = nextEdges;
    setNodes(nextNodes);
    setEdges(nextEdges);

    const activeNode = nextNodes.find(n => n.id === activeStep.nodeId);
    if (followCodeSimulation && activeNode?.data?.file) {
      const sm = activeNode.data?.sourceMap || {};
      const resolvedLine = Number(activeNode.data?.line) > 0
        ? Number(activeNode.data.line)
        : (Number(sm.startLine) > 0 ? Number(sm.startLine) : 1);

      setSelectedNode({
        file: activeNode.data.file,
        line: resolvedLine,
        nodeId: activeNode.id,
        nodeType: activeNode.type || activeNode.data?.nodeType || '',
        nodeLabel: activeNode.data?.label || ''
      });
      setLineFocusToken(v => v + 1);
    }

    if (followSimulation) {
      if (activeNode) {
        // Keep active step in view so users can follow playback easily.
        setCenter(
          activeNode.position.x + 90,
          activeNode.position.y + 30,
          { zoom: simulationZoom, duration: 320 }
        );
      }
    }
  }, [clearSimulationOverlay, followCodeSimulation, followSimulation, getBaseEdgeStyle, setCenter, setEdges, setNodes, simulationZoom]);

  const startFlowSimulation = useCallback(async () => {
    if (!nodesRef.current.length) return;

    setError(null);
    try {
      const useStrictScope = selectedFunctionId && simulationMode !== 'interprocedural';
      const scopeNodeIds = useStrictScope
        ? new Set(nodesRef.current.filter(n => n.data?.funcId === selectedFunctionId).map(n => n.id))
        : null;

      const scopedNodes = scopeNodeIds
        ? nodesRef.current.filter(n => scopeNodeIds.has(n.id))
        : nodesRef.current;

      const scopedEdges = scopeNodeIds
        ? edgesRef.current.filter(e => scopeNodeIds.has(e.source) && scopeNodeIds.has(e.target))
        : edgesRef.current;

      const scopedStartNode = selectedNode?.nodeId && (!scopeNodeIds || scopeNodeIds.has(selectedNode.nodeId))
        ? selectedNode.nodeId
        : (scopedNodes[0]?.id || null);

      const res = await fetch('/api/simulate-flow', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          nodes: scopedNodes.map(n => ({
            id: n.id,
            type: n.type,
            data: {
              funcId: n.data?.funcId || null,
              function: n.data?.function || '',
              label: n.data?.label || ''
            }
          })),
          edges: scopedEdges.map(e => ({ id: e.id, source: e.source, target: e.target, data: e.data || {} })),
          startNodeId: scopedStartNode,
          maxSteps: 200,
          branchPreference,
          simulationMode,
          maxCallDepth
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudo iniciar la simulacion');
      }

      const steps = Array.isArray(data.steps) ? data.steps : [];
      if (steps.length === 0) {
        throw new Error('No hay pasos de simulacion para el flujo actual');
      }

      setSimulationSteps(steps);
      setSimulationIndex(0);
      applySimulationFrame(0, steps);
      setSimulationRunning(true);
      setSimulationSource('static');
      setRuntimeInfo(null);
      setTimelineCollapsed(false);
    } catch (e) {
      setSimulationRunning(false);
      setSimulationSteps([]);
      setSimulationIndex(-1);
      setSimulationSource('static');
      setRuntimeInfo(null);
      setError(e.message || 'Error al simular flujo');
    }
  }, [applySimulationFrame, branchPreference, maxCallDepth, selectedFunctionId, selectedNode?.nodeId, simulationMode]);

  const runRealTraceSimulation = useCallback(async () => {
    if (!nodesRef.current.length || !projectRoot) return;

    setError(null);
    setSimulationRunning(false);

    try {
      const useStrictScope = selectedFunctionId && simulationMode !== 'interprocedural';
      const scopeNodeIds = useStrictScope
        ? new Set(nodesRef.current.filter(n => n.data?.funcId === selectedFunctionId).map(n => n.id))
        : null;

      const scopedNodes = scopeNodeIds
        ? nodesRef.current.filter(n => scopeNodeIds.has(n.id))
        : nodesRef.current;

      const scopedEdges = scopeNodeIds
        ? edgesRef.current.filter(e => scopeNodeIds.has(e.source) && scopeNodeIds.has(e.target))
        : edgesRef.current;

      const scopedStartNode = selectedNode?.nodeId && (!scopeNodeIds || scopeNodeIds.has(selectedNode.nodeId))
        ? selectedNode.nodeId
        : (scopedNodes[0]?.id || null);

      const res = await fetch('/api/simulate-flow/real-trace', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectRoot,
          testCommand: traceCommand,
          nodes: scopedNodes.map(n => ({
            id: n.id,
            type: n.type,
            data: {
              file: n.data?.file,
              line: n.data?.line,
              sourceMap: n.data?.sourceMap || null,
              label: n.data?.label || ''
            }
          })),
          edges: scopedEdges.map(e => ({ id: e.id, source: e.source, target: e.target, data: e.data || {} })),
          startNodeId: scopedStartNode,
          maxSteps: 300,
          branchPreference,
          simulationMode,
          maxCallDepth
        })
      });

      const data = await res.json();
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'No se pudo ejecutar la traza real');
      }

      const steps = Array.isArray(data.steps) ? data.steps : [];
      if (steps.length === 0) {
        throw new Error('La traza no devolvio pasos');
      }

      setSimulationSteps(steps);
      setSimulationIndex(0);
      applySimulationFrame(0, steps);
      setSimulationRunning(true);
      setSimulationSource(data.source || 'runtime');
      setRuntimeInfo(data.runtime || null);
      setTimelineCollapsed(false);
    } catch (e) {
      setSimulationRunning(false);
      setSimulationSteps([]);
      setSimulationIndex(-1);
      setSimulationSource('runtime');
      setRuntimeInfo(null);
      setError(e.message || 'Error al ejecutar traza real');
    }
  }, [applySimulationFrame, branchPreference, maxCallDepth, projectRoot, selectedFunctionId, selectedNode?.nodeId, simulationMode, traceCommand]);

  const jumpToSimulationStep = useCallback((idx) => {
    if (!simulationSteps.length) return;
    const clamped = Math.max(0, Math.min(idx, simulationSteps.length - 1));
    setSimulationRunning(false);
    setSimulationIndex(clamped);
    applySimulationFrame(clamped, simulationSteps);
  }, [applySimulationFrame, simulationSteps]);

  const stepSimulationForward = useCallback(() => {
    if (!simulationSteps.length) return;
    const nextIdx = Math.min(simulationIndex + 1, simulationSteps.length - 1);
    setSimulationIndex(nextIdx);
    applySimulationFrame(nextIdx, simulationSteps);
    if (nextIdx >= simulationSteps.length - 1) {
      setSimulationRunning(false);
    }
  }, [applySimulationFrame, simulationIndex, simulationSteps]);

  const resetSimulation = useCallback(() => {
    setSimulationRunning(false);
    setSimulationSteps([]);
    setSimulationIndex(-1);
    setSimulationSource('static');
    setRuntimeInfo(null);
    setTimelineCollapsed(false);
    clearSimulationOverlay();
  }, [clearSimulationOverlay]);

  const timelineItems = useMemo(() => {
    const fileFilter = timelineFileFilter.trim().toLowerCase();
    const varFilter = timelineVariableFilter.trim();
    const search = timelineSearch.trim().toLowerCase();

    return simulationSteps
      .map((step, idx) => {
        const node = nodesRef.current.find(n => n.id === step.nodeId);
        const file = String(node?.data?.file || '');
        const baseLabel = String(node?.data?.label || step.nodeId);
        const func = String(node?.data?.function || '');
        const message = String(step.traceMessage || '');
        const state = step.state && typeof step.state === 'object' ? step.state : {};
        const transition = String(step.transition || '');
        const depth = Number(step.stackDepth || 0);

        const transitionPrefix = transition === 'call'
          ? '[CALL] '
          : transition === 'return'
            ? '[RET] '
            : '';
        const stackPrefix = depth > 0 ? `[d${depth}] ` : '';
        const label = `${stackPrefix}${transitionPrefix}${baseLabel}`;

        return {
          idx,
          step,
          file,
          label,
          functionName: func,
          message,
          state
        };
      })
      .filter(item => {
        if (selectedFunctionId) {
          const node = nodesRef.current.find(n => n.id === item.step.nodeId);
          if (node?.data?.funcId !== selectedFunctionId) return false;
        }

        if (fileFilter && !item.file.toLowerCase().includes(fileFilter)) return false;
        if (varFilter && !(varFilter in item.state)) return false;

        if (search) {
          const hay = `${item.label} ${item.message} ${item.file} ${item.functionName}`.toLowerCase();
          if (!hay.includes(search)) return false;
        }

        return true;
      });
  }, [selectedFunctionId, simulationSteps, timelineFileFilter, timelineSearch, timelineVariableFilter]);

  useEffect(() => {
    if (timelineCollapsed) return;
    if (!activeTimelineStepRef.current) return;
    activeTimelineStepRef.current.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }, [simulationIndex, timelineCollapsed, timelineItems.length]);

  const exportSimulationJson = useCallback(() => {
    if (!simulationSteps.length) return;

    const enrichedSteps = simulationSteps.map((step, idx) => {
      const node = nodesRef.current.find(n => n.id === step.nodeId);
      return {
        index: idx,
        nodeId: step.nodeId,
        label: node?.data?.label || step.nodeId,
        file: node?.data?.file || '',
        function: node?.data?.function || '',
        edgeId: step.edgeId || null,
        nextEdgeId: step.nextEdgeId || null,
        stackDepth: step.stackDepth || 0,
        transition: step.transition || null,
        traceMessage: step.traceMessage || '',
        state: step.state && typeof step.state === 'object' ? step.state : {}
      };
    });

    const payload = {
      exportedAt: new Date().toISOString(),
      projectRoot,
      simulation: {
        source: simulationSource,
        mode: simulationMode,
        maxCallDepth,
        branchPreference,
        selectedFunctionId: selectedFunctionId || null,
        speedMs: simulationSpeedMs,
        runtimeInfo: runtimeInfo || null
      },
      steps: enrichedSteps
    };

    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `codeviz-trace-${Date.now()}.json`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }, [branchPreference, maxCallDepth, projectRoot, runtimeInfo, selectedFunctionId, simulationMode, simulationSource, simulationSpeedMs, simulationSteps]);

  useEffect(() => {
    if (!simulationRunning || !simulationSteps.length) return;
    if (simulationIndex >= simulationSteps.length - 1) {
      setSimulationRunning(false);
      return;
    }

    const timer = setTimeout(() => {
      const nextIdx = Math.min(simulationIndex + 1, simulationSteps.length - 1);
      setSimulationIndex(nextIdx);
      applySimulationFrame(nextIdx, simulationSteps);
      if (nextIdx >= simulationSteps.length - 1) {
        setSimulationRunning(false);
      }
    }, Math.max(250, simulationSpeedMs));

    return () => clearTimeout(timer);
  }, [applySimulationFrame, simulationIndex, simulationRunning, simulationSpeedMs, simulationSteps]);

  const analyzeProject = useCallback(async () => {
    const projectPathInput = prompt('Ingresa la ruta absoluta de la carpeta del proyecto:');
    if (!projectPathInput) return;

    let projectPath = String(projectPathInput).split(/\r?\n/)[0].trim();
    if (!projectPath) return;

    projectPath = projectPath
      .replace(/^Error:\s*/i, '')
      .replace(/^Path not found:\s*/i, '')
      .trim();

    const looksLikeConsoleNoise = /\b(POST|GET)\b\s+https?:\/\/|chunk-|callCallback|invokeGuarded|dispatchEvent/i.test(projectPath);
    if (looksLikeConsoleNoise) {
      setError('El valor capturado parece una traza de consola. En "Open Project" debes ingresar solo la ruta de carpeta del proyecto.');
      return;
    }

    const looksLikeCommand = /\b(npm|pnpm|yarn|node|pytest|cargo|dotnet)\b|--prefix|\brun\b/i.test(projectPath);
    if (looksLikeCommand) {
      setError('La ruta del proyecto parece un comando. En "Open Project" debes capturar solo la carpeta, por ejemplo: C:\\repo\\mi-proyecto');
      return;
    }

    // If user pastes a file location (e.g. C:\repo\src\App.jsx:551), fallback to its folder.
    const fileLineMatch = projectPath.match(/^(.*[\\/])[^\\/]+\.[A-Za-z0-9]+:\d+$/);
    if (fileLineMatch) {
      projectPath = fileLineMatch[1].replace(/[\\/]$/, '');
    }

    const stillLooksLikeFileLine = /\.(jsx|tsx|js|ts|py|php|rs|cs):\d+$/i.test(projectPath);
    if (stillLooksLikeFileLine) {
      setError('La ruta parece apuntar a un archivo con numero de linea. Usa la carpeta raiz del proyecto.');
      return;
    }

    setLoading(true);
    setError(null);
    setSelectedNode(null);

    try {
      const requestAnalyze = async (enableAI) => {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 45000);
        try {
          const res = await fetch('/api/analyze', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ projectPath, useAI: enableAI }),
            signal: controller.signal
          });

          const data = await res.json();
          if (!res.ok || !data.success) throw new Error(data.error || 'Analysis failed');
          return data;
        } finally {
          clearTimeout(timeout);
        }
      };

      let data;
      try {
        data = await requestAnalyze(useAI);
      } catch (e) {
        const timedOut = e?.name === 'AbortError';
        if (timedOut && useAI) {
          // Retry quickly without AI enrichment so user still gets a graph.
          data = await requestAnalyze(false);
          setError('El analisis con IA tardo demasiado; se cargo el grafo sin enriquecimiento IA.');
        } else if (timedOut) {
          throw new Error('El analisis tardo demasiado. Intenta con una carpeta mas pequena o revisa el backend.');
        } else {
          throw e;
        }
      }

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
      edgesRef.current = styledEdges;
      setStructuralChanges([]);
      setSimulationRunning(false);
      setSimulationSteps([]);
      setSimulationIndex(-1);
      setSimulationSource('static');
      setRuntimeInfo(null);
      setSelectedFunctionId('');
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
    setSelectedFunctionId(func?.id || '');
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

  const handleGraphUpdated = useCallback((graph, meta = {}) => {
    applyGraphPayload(graph, meta);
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
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(v => !v)}
      />

      <div style={{ flex: 1, position: 'relative' }}>
        <div style={{
          position: 'absolute',
          top: '12px',
          left: '14px',
          zIndex: 25,
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          background: 'rgba(2, 6, 23, 0.82)',
          border: '1px solid #334155',
          borderRadius: '10px',
          padding: '8px 10px'
        }}>
          <button
            type="button"
            onClick={startFlowSimulation}
            disabled={loading || nodes.length === 0}
            style={{ border: '1px solid #1d4ed8', background: '#1e3a8a', color: '#dbeafe', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            Simular
          </button>
          <button
            type="button"
            onClick={runRealTraceSimulation}
            disabled={loading || nodes.length === 0 || !projectRoot}
            style={{ border: '1px solid #7c3aed', background: '#4c1d95', color: '#ede9fe', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            Traza real
          </button>
          <button
            type="button"
            onClick={() => setSimulationRunning(v => !v)}
            disabled={!simulationSteps.length}
            style={{ border: '1px solid #0369a1', background: '#0c4a6e', color: '#cffafe', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            {simulationRunning ? 'Pausa' : 'Play'}
          </button>
          <button
            type="button"
            onClick={stepSimulationForward}
            disabled={!simulationSteps.length || simulationIndex >= simulationSteps.length - 1}
            style={{ border: '1px solid #475569', background: '#1e293b', color: '#e2e8f0', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            Paso
          </button>
          <button
            type="button"
            onClick={resetSimulation}
            disabled={!simulationSteps.length}
            style={{ border: '1px solid #7f1d1d', background: '#450a0a', color: '#fecaca', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            Reset
          </button>
          <button
            type="button"
            onClick={resetSimulationPreferences}
            style={{ border: '1px solid #4b5563', background: '#111827', color: '#d1d5db', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            Restaurar ajustes
          </button>
          <button
            type="button"
            onClick={exportSimulationJson}
            disabled={!simulationSteps.length}
            style={{ border: '1px solid #047857', background: '#065f46', color: '#d1fae5', borderRadius: '6px', padding: '5px 8px', fontSize: '11px', cursor: 'pointer' }}
          >
            Exportar JSON
          </button>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            Velocidad
            <input
              type="range"
              min="300"
              max="1800"
              step="100"
              value={simulationSpeedMs}
              onChange={(e) => setSimulationSpeedMs(Number(e.target.value))}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            Seguir nodo
            <input
              type="checkbox"
              checked={followSimulation}
              onChange={(e) => setFollowSimulation(e.target.checked)}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            Seguir codigo
            <input
              type="checkbox"
              checked={followCodeSimulation}
              onChange={(e) => setFollowCodeSimulation(e.target.checked)}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            Zoom
            <input
              type="range"
              min="1.0"
              max="2.2"
              step="0.1"
              value={simulationZoom}
              onChange={(e) => setSimulationZoom(Number(e.target.value))}
            />
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            What-if
            <select
              value={branchPreference}
              onChange={(e) => setBranchPreference(e.target.value)}
              style={{
                background: '#0f172a',
                color: '#e2e8f0',
                border: '1px solid #334155',
                borderRadius: '5px',
                fontSize: '10px',
                padding: '2px 4px'
              }}
            >
              <option value="true">Preferir true</option>
              <option value="false">Preferir false</option>
              <option value="control">Preferir control</option>
            </select>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            Modo
            <select
              value={simulationMode}
              onChange={(e) => setSimulationMode(e.target.value)}
              style={{
                background: '#0f172a',
                color: '#e2e8f0',
                border: '1px solid #334155',
                borderRadius: '5px',
                fontSize: '10px',
                padding: '2px 4px'
              }}
            >
              <option value="local">Local</option>
              <option value="interprocedural">Con llamadas</option>
            </select>
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: '4px', color: '#94a3b8', fontSize: '10px' }}>
            Prof. llamada
            <input
              type="range"
              min="0"
              max="8"
              step="1"
              value={maxCallDepth}
              onChange={(e) => setMaxCallDepth(Number(e.target.value))}
            />
            <span style={{ color: '#cbd5e1' }}>{maxCallDepth}</span>
          </label>
          <span style={{ color: '#94a3b8', fontSize: '10px' }}>
            {simulationSteps.length ? `${Math.max(0, simulationIndex + 1)}/${simulationSteps.length}` : '0/0'}
          </span>
          <span style={{ color: '#64748b', fontSize: '10px' }}>
            {selectedFunctionId ? 'Scope: Funcion seleccionada' : 'Scope: Flujo global'}
          </span>
          <span style={{ color: '#64748b', fontSize: '10px' }}>
            Fuente: {simulationSource === 'runtime' ? 'Runtime' : simulationSource === 'static-fallback' ? 'Fallback estatico' : 'Estatico'}
          </span>
          <span style={{ color: '#64748b', fontSize: '10px' }}>
            Flujo: {simulationMode === 'interprocedural' ? 'Con llamadas' : 'Local'}
          </span>
        </div>

        <div style={{
          position: 'absolute',
          top: '62px',
          left: '286px',
          zIndex: 24,
          width: '280px',
          background: 'rgba(2, 6, 23, 0.9)',
          border: '1px solid #334155',
          borderRadius: '10px',
          padding: '8px'
        }}>
          <div style={{ fontSize: '10px', color: '#c4b5fd', marginBottom: '6px', fontWeight: 700 }}>
            Comando de traza real (opcional)
          </div>
          <input
            type="text"
            value={traceCommand}
            onChange={(e) => setTraceCommand(e.target.value)}
            placeholder="Ej: npm test"
            style={{
              width: '100%',
              background: '#0f172a',
              color: '#e2e8f0',
              border: '1px solid #334155',
              borderRadius: '6px',
              padding: '6px 8px',
              fontSize: '11px'
            }}
          />
          {runtimeInfo && (
            <div style={{ marginTop: '6px', fontSize: '10px', color: '#94a3b8' }}>
              exit: {runtimeInfo.exitCode} | eventos: {runtimeInfo.traceEvents}
            </div>
          )}
          {simulationSource === 'runtime' && (
            <div style={{ marginTop: '6px', fontSize: '10px', color: '#86efac' }}>
              Runtime real activo: se mapearon eventos CODEVIZ_TRACE al grafo.
            </div>
          )}
          {simulationSource === 'static-fallback' && (
            <div style={{ marginTop: '6px', fontSize: '10px', color: '#fbbf24' }}>
              Fallback estatico: no se detectaron eventos CODEVIZ_TRACE en la salida de tests.
            </div>
          )}
        </div>

        {simulationSteps.length > 0 && (
          <div style={{
            position: 'absolute',
            top: '136px',
            left: '14px',
            zIndex: 24,
            width: '260px',
            maxHeight: timelineCollapsed ? '44px' : '360px',
            overflow: 'hidden',
            background: 'rgba(2, 6, 23, 0.9)',
            border: '1px solid #334155',
            borderRadius: '10px',
            padding: '8px'
          }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: timelineCollapsed ? 0 : '6px' }}>
              <div style={{ fontSize: '10px', color: '#93c5fd', fontWeight: 700 }}>
                Timeline de simulacion
              </div>
              <button
                type="button"
                onClick={() => setTimelineCollapsed(v => !v)}
                style={{
                  border: '1px solid #334155',
                  background: '#0f172a',
                  color: '#cbd5e1',
                  borderRadius: '5px',
                  padding: '2px 6px',
                  fontSize: '10px',
                  cursor: 'pointer'
                }}
              >
                {timelineCollapsed ? 'Mostrar' : 'Ocultar'}
              </button>
            </div>
            {!timelineCollapsed && (
              <>
                <input
                  type="text"
                  value={timelineSearch}
                  onChange={(e) => setTimelineSearch(e.target.value)}
                  placeholder="Buscar en timeline"
                  style={{ width: '100%', marginBottom: '5px', background: '#0f172a', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '5px', padding: '4px 6px', fontSize: '10px' }}
                />
                <input
                  type="text"
                  value={timelineFileFilter}
                  onChange={(e) => setTimelineFileFilter(e.target.value)}
                  placeholder="Filtro por archivo"
                  style={{ width: '100%', marginBottom: '5px', background: '#0f172a', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '5px', padding: '4px 6px', fontSize: '10px' }}
                />
                <input
                  type="text"
                  value={timelineVariableFilter}
                  onChange={(e) => setTimelineVariableFilter(e.target.value)}
                  placeholder="Variable (ej. userId)"
                  style={{ width: '100%', marginBottom: '6px', background: '#0f172a', color: '#e2e8f0', border: '1px solid #334155', borderRadius: '5px', padding: '4px 6px', fontSize: '10px' }}
                />
                <div style={{ fontSize: '10px', color: '#64748b', marginBottom: '6px' }}>
                  Mostrando {timelineItems.length} de {simulationSteps.length}
                </div>
                {simulationIndex >= 0 && simulationIndex < simulationSteps.length && (
                  <div style={{
                    marginBottom: '8px',
                    border: '1px solid #334155',
                    borderRadius: '8px',
                    padding: '6px',
                    fontSize: '10px',
                    color: '#cbd5e1'
                  }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '4px' }}>
                      <div style={{ color: '#93c5fd', fontWeight: 700 }}>Estado del paso</div>
                      <div style={{
                        color: simulationSource === 'runtime' ? '#86efac' : '#fbbf24',
                        border: `1px solid ${simulationSource === 'runtime' ? '#14532d' : '#92400e'}`,
                        background: simulationSource === 'runtime' ? 'rgba(20, 83, 45, 0.4)' : 'rgba(146, 64, 14, 0.35)',
                        borderRadius: '999px',
                        padding: '1px 6px',
                        fontSize: '9px',
                        fontWeight: 700
                      }}>
                        {simulationSource === 'runtime' ? 'runtime' : 'estimado'}
                      </div>
                    </div>
                    {simulationSteps[simulationIndex]?.traceMessage && (
                      <div style={{ marginBottom: '4px', color: '#a5b4fc' }}>
                        {simulationSteps[simulationIndex].traceMessage}
                      </div>
                    )}
                    {simulationSteps[simulationIndex]?.state && Object.keys(simulationSteps[simulationIndex].state).length > 0 ? (
                      <pre style={{ whiteSpace: 'pre-wrap', color: '#94a3b8', margin: 0 }}>
                        {JSON.stringify(simulationSteps[simulationIndex].state, null, 2)}
                      </pre>
                    ) : (
                      <div style={{ color: '#64748b' }}>Sin estado disponible para este paso.</div>
                    )}
                  </div>
                )}

                <div style={{ maxHeight: '140px', overflowY: 'auto', paddingRight: '2px' }}>
                  {timelineItems.map(({ step, idx, label }) => {
                    const active = idx === simulationIndex;
                    return (
                      <button
                        key={`${step.nodeId}_${idx}`}
                        ref={active ? activeTimelineStepRef : null}
                        type="button"
                        onClick={() => jumpToSimulationStep(idx)}
                        style={{
                          width: '100%',
                          textAlign: 'left',
                          marginBottom: '4px',
                          border: active ? '1px solid #22d3ee' : '1px solid #334155',
                          background: active ? 'rgba(8, 145, 178, 0.24)' : '#0f172a',
                          color: active ? '#cffafe' : '#cbd5e1',
                          borderRadius: '6px',
                          padding: '5px 7px',
                          fontSize: '10px',
                          cursor: 'pointer'
                        }}
                      >
                        #{idx + 1} {label}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
          </div>
        )}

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
          lineFocusToken={lineFocusToken}
          suspendSync={simulationRunning}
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
        leftOffset={sidebarCollapsed ? 46 : 260}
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
