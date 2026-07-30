// Thin client for the three OpenRouter calls this app makes:
//   1. transcribe()  -> POST /api/v1/audio/transcriptions   (audio in, text out)
//   2. chat()        -> POST /api/v1/chat/completions        (OpenAI-compatible)
//   3. tts()         -> POST /api/v1/audio/speech            (text in, MP3 bytes out)
//
// Request shapes follow OpenRouter's current audio API docs:
//   - Transcription accepts a JSON body with an `input_audio` object
//     ({ data: <base64>, format: "webm" }) and returns JSON { text, usage }.
//   - Speech accepts { model, input, voice, response_format } and returns
//     RAW audio bytes on 200; JSON only on error.

const BASE_URL = 'https://openrouter.ai/api/v1';

// Per-call upstream timeout. Without this, a hung OpenRouter request would hang
// the whole /api/turn response forever, which freezes the widget (its busy flag
// never clears, so no further messages can be sent).
const UPSTREAM_TIMEOUT_MS = Number(process.env.OPENROUTER_TIMEOUT_MS || 45000);

// fetch() with an abort-on-timeout signal and a clearer timeout error.
async function fetchWithTimeout(url, options, label) {
  try {
    return await fetch(url, { ...options, signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS) });
  } catch (err) {
    if (err && (err.name === 'TimeoutError' || err.name === 'AbortError')) {
      throw new Error(`${label} timed out after ${UPSTREAM_TIMEOUT_MS}ms`);
    }
    throw err;
  }
}

function apiKey() {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) {
    throw new Error('OPENROUTER_API_KEY is not set. Copy .env.example to .env and fill it in.');
  }
  return key;
}

// A few headers OpenRouter uses for attribution/ranking. Harmless if unset.
function baseHeaders() {
  return {
    Authorization: `Bearer ${apiKey()}`,
    'HTTP-Referer': process.env.PUBLIC_URL || 'http://localhost:3000',
    'X-Title': 'AI Receptionist',
  };
}

/**
 * Transcribe base64-encoded audio to text.
 * Falls back to openai/whisper-1 if the primary STT model errors.
 * @returns {Promise<{ text: string, model: string }>}
 */
export async function transcribe(audioBase64, format = 'webm') {
  // openai/whisper-1 is a valid OpenRouter transcription slug that works across
  // providers; it is the reliable default. (The earlier default
  // "groq/whisper-large-v3-turbo" is NOT a real OpenRouter model id and 400s.)
  const primary = process.env.STT_MODEL || 'openai/whisper-1';
  const fallback = 'openai/whisper-large-v3';

  const attempt = async (model) => {
    const res = await fetchWithTimeout(`${BASE_URL}/audio/transcriptions`, {
      method: 'POST',
      headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input_audio: { data: audioBase64, format },
      }),
    }, `Transcription (${model})`);
    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      const err = new Error(`Transcription failed (${res.status}) for ${model}: ${detail.slice(0, 300)}`);
      err.status = res.status;
      throw err;
    }
    const json = await res.json();
    // OpenRouter returns { text, usage? } (OpenAI-compatible).
    return { text: (json.text || '').trim(), model };
  };

  try {
    return await attempt(primary);
  } catch (err) {
    if (primary === fallback) throw err;
    console.warn(`[stt] primary model "${primary}" failed (${err.message}). Falling back to "${fallback}".`);
    return await attempt(fallback);
  }
}

/**
 * Send messages to the chat model.
 * @param {Array<{role:string, content:string}>} messages
 * @returns {Promise<{ content: string, usage: object|null, model: string }>}
 */
export async function chat(messages) {
  const model = process.env.LLM_MODEL || 'google/gemini-2.5-flash-lite';
  const res = await fetchWithTimeout(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      // Keep replies short & cheap. The system prompt also enforces this,
      // and the server truncates as a hard guard.
      max_tokens: 160,
      temperature: 0.5,
    }),
  }, `Chat (${model})`);
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Chat failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content ?? '';
  return { content, usage: json?.usage ?? null, model };
}

/**
 * Streaming chat. Calls onDelta(deltaText, fullText) as tokens arrive and
 * resolves with the full text. Pass an AbortSignal to cancel mid-stream
 * (used for barge-in / interrupt).
 * @returns {Promise<{ content: string, model: string }>}
 */
export async function chatStream(messages, { onDelta, signal } = {}) {
  const model = process.env.LLM_MODEL || 'google/gemini-2.5-flash-lite';
  const res = await fetch(`${BASE_URL}/chat/completions`, {
    method: 'POST',
    headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages,
      max_tokens: 200,
      temperature: 0.5,
      stream: true,
    }),
    signal,
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Chat stream failed (${res.status}): ${detail.slice(0, 300)}`);
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let full = '';
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, nl).trim();
      buffer = buffer.slice(nl + 1);
      if (!line || line.startsWith(':')) continue;      // keep-alive comment
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return { content: full, model };
      try {
        const json = JSON.parse(data);
        const delta = json?.choices?.[0]?.delta?.content || '';
        if (delta) { full += delta; if (onDelta) onDelta(delta, full); }
      } catch { /* partial/invalid line — ignore */ }
    }
  }
  return { content: full, model };
}

/**
 * Convert text to speech. Returns an MP3 Buffer.
 * @returns {Promise<Buffer>}
 */
export async function tts(text) {
  const model = process.env.TTS_MODEL || 'hexgrad/kokoro-82m';
  const voice = process.env.TTS_VOICE || 'af_bella';
  const res = await fetchWithTimeout(`${BASE_URL}/audio/speech`, {
    method: 'POST',
    headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      input: text,
      voice,
      response_format: 'mp3',
    }),
  }, `TTS (${model})`);
  if (!res.ok) {
    // Errors come back as JSON even though success is raw bytes.
    const detail = await res.text().catch(() => '');
    throw new Error(`TTS failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
