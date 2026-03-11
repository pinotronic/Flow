const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const cache = require('./aiCache');
const logger = require('../utils/logger');

const config = require('../../config/config.json');
const systemPrompt = fs.readFileSync(path.join(__dirname, '..', '..', 'prompts', 'system_prompt.md'), 'utf8');
const codeRefinerPrompt = fs.readFileSync(path.join(__dirname, '..', '..', 'prompts', 'code_refiner_prompt.md'), 'utf8');
const structuralRefactorPrompt = fs.readFileSync(path.join(__dirname, '..', '..', 'prompts', 'structural_refactor_prompt.md'), 'utf8');

function buildUserPrompt(funcIR) {
  return `Analyze this function IR and produce the enriched graph JSON:\n\n${JSON.stringify(funcIR, null, 2)}`;
}

function buildRefinerPrompt(payload) {
  return [
    'Apply the requested changes to the original source code using the graph JSON and source maps.',
    `Change instructions: ${payload.changeInstructions || 'No extra instruction provided.'}`,
    'React Flow payload:',
    JSON.stringify(payload.graph || {}, null, 2),
    'Original source code:',
    payload.originalCode || ''
  ].join('\n\n');
}

function buildStructuralPrompt(payload) {
  return [
    `Language: ${payload.language || 'unknown'}`,
    `Change instructions: ${payload.changeInstructions || 'No extra instruction provided.'}`,
    'Structural graph operations:',
    JSON.stringify(payload.structuralChanges || [], null, 2),
    'Updated graph snapshot:',
    JSON.stringify(payload.graph || {}, null, 2),
    'Original source code:',
    payload.originalCode || ''
  ].join('\n\n');
}

function buildSuggestPrompt(payload) {
  const maxLines = 80;
  const snippet = String(payload.codeSnippet || '')
    .split('\n')
    .slice(0, maxLines)
    .join('\n');

  return [
    'Return ONLY valid JSON with this shape:',
    '{ "suggestions": [{ "id": "s1", "title": "...", "rationale": "...", "instruction": "...", "risk": "low|medium|high", "estimatedImpact": "..." }] }',
    'Generate 3 concise, practical suggestions to improve readability, maintainability, or reliability.',
    'Do not include markdown fences.',
    `Language: ${payload.language || 'unknown'}`,
    `File: ${payload.filePath || ''}`,
    `Focused line: ${payload.line || 1}`,
    `Node type: ${payload.nodeType || ''}`,
    `Node label: ${payload.nodeLabel || ''}`,
    'Code snippet:',
    snippet
  ].join('\n\n');
}

function buildCompletionPrompt(payload) {
  const cursorOffset = Number(payload.cursorOffset) || 0;
  const prefix = String(payload.prefix || '');
  const snippet = String(payload.codeSnippet || '').split('\n').slice(0, 120).join('\n');

  return [
    'Return ONLY valid JSON with this shape:',
    '{ "suggestions": [{ "label": "...", "insertText": "...", "detail": "...", "type": "keyword|function|variable|snippet" }] }',
    'Generate up to 5 concise code completion candidates that continue naturally from the cursor context.',
    'Prefer short, syntactically valid completions for the detected language.',
    `Language: ${payload.language || 'unknown'}`,
    `File: ${payload.filePath || ''}`,
    `Cursor offset: ${cursorOffset}`,
    `Typed prefix: ${prefix}`,
    'Code context around cursor:',
    snippet
  ].join('\n\n');
}

async function callOllama(funcIR) {
  const payload = {
    model: config.ollamaModel,
    prompt: `${systemPrompt}\n\n${buildUserPrompt(funcIR)}`,
    stream: false,
    options: { temperature: 0.1 }
  };

  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
    timeout: 60000
  });

  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return data.response;
}

async function callOpenAI(funcIR) {
  const { OpenAI } = require('openai');
  const client = new OpenAI({ apiKey: config.openaiApiKey });

  const response = await client.chat.completions.create({
    model: config.openaiModel,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: buildUserPrompt(funcIR) }
    ],
    temperature: 0.1,
    response_format: { type: 'json_object' }
  });

  return response.choices[0].message.content;
}

async function callOllamaRefiner(payload) {
  const req = {
    model: config.ollamaModel,
    prompt: `${codeRefinerPrompt}\n\n${buildRefinerPrompt(payload)}`,
    stream: false,
    options: { temperature: 0.1 }
  };

  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    timeout: 60000
  });

  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return data.response;
}

async function callOpenAIRefiner(payload) {
  const { OpenAI } = require('openai');
  const client = new OpenAI({ apiKey: config.openaiApiKey });

  const response = await client.chat.completions.create({
    model: config.openaiModel,
    messages: [
      { role: 'system', content: codeRefinerPrompt },
      { role: 'user', content: buildRefinerPrompt(payload) }
    ],
    temperature: 0.1,
    response_format: { type: 'json_object' }
  });

  return response.choices[0].message.content;
}

async function callOllamaStructural(payload) {
  const req = {
    model: config.ollamaModel,
    prompt: `${structuralRefactorPrompt}\n\n${buildStructuralPrompt(payload)}`,
    stream: false,
    options: { temperature: 0.1 }
  };

  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    timeout: 60000
  });

  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return data.response;
}

async function callOpenAIStructural(payload) {
  const { OpenAI } = require('openai');
  const client = new OpenAI({ apiKey: config.openaiApiKey });

  const response = await client.chat.completions.create({
    model: config.openaiModel,
    messages: [
      { role: 'system', content: structuralRefactorPrompt },
      { role: 'user', content: buildStructuralPrompt(payload) }
    ],
    temperature: 0.1,
    response_format: { type: 'json_object' }
  });

  return response.choices[0].message.content;
}

async function callOllamaSuggest(payload) {
  const req = {
    model: config.ollamaModel,
    prompt: `${systemPrompt}\n\n${buildSuggestPrompt(payload)}`,
    stream: false,
    options: { temperature: 0.2 }
  };

  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    timeout: 60000
  });

  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return data.response;
}

async function callOpenAISuggest(payload) {
  const { OpenAI } = require('openai');
  const client = new OpenAI({ apiKey: config.openaiApiKey });

  const response = await client.chat.completions.create({
    model: config.openaiModel,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: buildSuggestPrompt(payload) }
    ],
    temperature: 0.2,
    response_format: { type: 'json_object' }
  });

  return response.choices[0].message.content;
}

async function callOllamaCompletion(payload) {
  const req = {
    model: config.ollamaModel,
    prompt: `${systemPrompt}\n\n${buildCompletionPrompt(payload)}`,
    stream: false,
    options: { temperature: 0.15 }
  };

  const res = await fetch(`${config.ollamaUrl}/api/generate`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(req),
    timeout: 60000
  });

  if (!res.ok) throw new Error(`Ollama HTTP ${res.status}`);
  const data = await res.json();
  return data.response;
}

async function callOpenAICompletion(payload) {
  const { OpenAI } = require('openai');
  const client = new OpenAI({ apiKey: config.openaiApiKey });

  const response = await client.chat.completions.create({
    model: config.openaiModel,
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: buildCompletionPrompt(payload) }
    ],
    temperature: 0.15,
    response_format: { type: 'json_object' }
  });

  return response.choices[0].message.content;
}

function extractJSON(text) {
  // Try direct parse first
  try {
    return JSON.parse(text);
  } catch {}

  // Try to extract JSON block
  const match = text.match(/```(?:json)?\s*([\s\S]*?)```/);
  if (match) {
    try { return JSON.parse(match[1]); } catch {}
  }

  // Try to find { ... } block
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start !== -1 && end !== -1) {
    try { return JSON.parse(text.substring(start, end + 1)); } catch {}
  }

  throw new Error('Could not extract valid JSON from AI response');
}

function validateAIResponse(data) {
  if (!data || typeof data !== 'object') throw new Error('Response is not an object');
  if (!Array.isArray(data.nodes)) throw new Error('Missing nodes array');
  if (!Array.isArray(data.edges)) throw new Error('Missing edges array');

  for (const node of data.nodes) {
    if (!node.id) throw new Error('Node missing id');
    if (!node.type) throw new Error('Node missing type');
    if (!node.label) node.label = node.id;
  }
  for (const edge of data.edges) {
    if (!edge.id) edge.id = `e_${edge.source}_${edge.target}`;
    if (!edge.source || !edge.target) throw new Error('Edge missing source/target');
    if (!edge.type) edge.type = 'control';
  }
  return data;
}

async function analyzeFunction(funcIR) {
  // Check cache
  if (config.cacheEnabled) {
    const cached = cache.get(funcIR);
    if (cached) return cached;
  }

  let rawResponse;
  let attempts = 0;
  const maxAttempts = 2;

  while (attempts < maxAttempts) {
    try {
      logger.info(`AI analysis (${config.aiProvider}): ${funcIR.function} [attempt ${attempts + 1}]`);

      if (config.aiProvider === 'ollama') {
        rawResponse = await callOllama(funcIR);
      } else if (config.aiProvider === 'openai') {
        rawResponse = await callOpenAI(funcIR);
      } else {
        throw new Error(`Unknown AI provider: ${config.aiProvider}`);
      }

      const parsed = extractJSON(rawResponse);
      const validated = validateAIResponse(parsed);

      if (config.cacheEnabled) cache.set(funcIR, validated);
      return validated;

    } catch (e) {
      attempts++;
      logger.warn(`AI analysis failed (attempt ${attempts}): ${e.message}`);
      if (attempts >= maxAttempts) {
        logger.warn(`Falling back to IR-based graph for ${funcIR.function}`);
        return null; // will use IR graph directly
      }
    }
  }
}

async function refineCodeWithAI(payload) {
  let rawResponse;
  if (config.aiProvider === 'ollama') {
    rawResponse = await callOllamaRefiner(payload);
  } else if (config.aiProvider === 'openai') {
    rawResponse = await callOpenAIRefiner(payload);
  } else {
    throw new Error(`Unknown AI provider: ${config.aiProvider}`);
  }

  const parsed = extractJSON(rawResponse);
  if (!parsed || typeof parsed.updatedCode !== 'string') {
    throw new Error('Refiner response missing updatedCode');
  }

  return {
    updatedCode: parsed.updatedCode,
    summary: parsed.summary || ''
  };
}

async function refactorStructureWithAI(payload) {
  let rawResponse;
  if (config.aiProvider === 'ollama') {
    rawResponse = await callOllamaStructural(payload);
  } else if (config.aiProvider === 'openai') {
    rawResponse = await callOpenAIStructural(payload);
  } else {
    throw new Error(`Unknown AI provider: ${config.aiProvider}`);
  }

  const parsed = extractJSON(rawResponse);
  if (!parsed || typeof parsed.updatedCode !== 'string') {
    throw new Error('Structural refactor response missing updatedCode');
  }

  return {
    updatedCode: parsed.updatedCode,
    summary: parsed.summary || '',
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings : []
  };
}

function normalizeSuggestionsResponse(raw) {
  const parsed = extractJSON(raw);
  const list = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];

  return list.slice(0, 5).map((s, idx) => ({
    id: String(s.id || `s${idx + 1}`),
    title: String(s.title || `Sugerencia ${idx + 1}`),
    rationale: String(s.rationale || 'Mejora sugerida por IA.'),
    instruction: String(s.instruction || s.title || '').trim(),
    risk: ['low', 'medium', 'high'].includes(String(s.risk || '').toLowerCase())
      ? String(s.risk).toLowerCase()
      : 'medium',
    estimatedImpact: String(s.estimatedImpact || 'Impacto moderado')
  })).filter(s => s.instruction.length > 0);
}

function normalizeCompletionsResponse(raw) {
  const parsed = extractJSON(raw);
  const list = Array.isArray(parsed?.suggestions) ? parsed.suggestions : [];

  return list.slice(0, 8).map((s) => ({
    label: String(s.label || '').trim(),
    insertText: String(s.insertText || s.label || '').trim(),
    detail: String(s.detail || ''),
    type: ['keyword', 'function', 'variable', 'snippet'].includes(String(s.type || '').toLowerCase())
      ? String(s.type).toLowerCase()
      : 'variable'
  })).filter(item => item.label && item.insertText);
}

async function suggestCodeImprovements(payload) {
  let rawResponse;
  if (config.aiProvider === 'ollama') {
    rawResponse = await callOllamaSuggest(payload);
  } else if (config.aiProvider === 'openai') {
    rawResponse = await callOpenAISuggest(payload);
  } else {
    throw new Error(`Unknown AI provider: ${config.aiProvider}`);
  }

  return normalizeSuggestionsResponse(rawResponse);
}

async function suggestInlineCompletions(payload) {
  let rawResponse;
  if (config.aiProvider === 'ollama') {
    rawResponse = await callOllamaCompletion(payload);
  } else if (config.aiProvider === 'openai') {
    rawResponse = await callOpenAICompletion(payload);
  } else {
    throw new Error(`Unknown AI provider: ${config.aiProvider}`);
  }

  return normalizeCompletionsResponse(rawResponse);
}

module.exports = {
  analyzeFunction,
  refineCodeWithAI,
  refactorStructureWithAI,
  suggestCodeImprovements,
  suggestInlineCompletions
};
