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
    const res = await fetch(`${BASE_URL}/audio/transcriptions`, {
      method: 'POST',
      headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        input_audio: { data: audioBase64, format },
      }),
    });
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
  const res = await fetch(`${BASE_URL}/chat/completions`, {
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
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    throw new Error(`Chat failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const json = await res.json();
  const content = json?.choices?.[0]?.message?.content ?? '';
  return { content, usage: json?.usage ?? null, model };
}

/**
 * Convert text to speech. Returns an MP3 Buffer.
 * @returns {Promise<Buffer>}
 */
export async function tts(text) {
  const model = process.env.TTS_MODEL || 'hexgrad/kokoro-82m';
  const voice = process.env.TTS_VOICE || 'af_bella';
  const res = await fetch(`${BASE_URL}/audio/speech`, {
    method: 'POST',
    headers: { ...baseHeaders(), 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      input: text,
      voice,
      response_format: 'mp3',
    }),
  });
  if (!res.ok) {
    // Errors come back as JSON even though success is raw bytes.
    const detail = await res.text().catch(() => '');
    throw new Error(`TTS failed (${res.status}): ${detail.slice(0, 300)}`);
  }
  const arrayBuffer = await res.arrayBuffer();
  return Buffer.from(arrayBuffer);
}
