const fs = require('fs');
const path = require('path');
const fetch = require('node-fetch');
const cache = require('./aiCache');
const logger = require('../utils/logger');

const config = require('../../config/config.json');
const systemPrompt = fs.readFileSync(path.join(__dirname, '..', '..', 'prompts', 'system_prompt.md'), 'utf8');

function buildUserPrompt(funcIR) {
  return `Analyze this function IR and produce the enriched graph JSON:\n\n${JSON.stringify(funcIR, null, 2)}`;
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

module.exports = { analyzeFunction };
