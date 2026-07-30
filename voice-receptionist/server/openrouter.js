// Thin client for the three OpenRouter calls: STT, chat, TTS.
// Endpoint shapes per OpenRouter docs (July 2026):
//   STT: POST /api/v1/audio/transcriptions  JSON {model, input_audio:{data,format}} -> {text, usage}
//   LLM: POST /api/v1/chat/completions       JSON {model, messages, ...} -> choices[0].message.content
//   TTS: POST /api/v1/audio/speech           JSON {model, input, voice, response_format} -> raw audio bytes

const BASE = 'https://openrouter.ai/api/v1';
const STT_FALLBACK_MODEL = 'openai/whisper-1';

function headers() {
  const key = process.env.OPENROUTER_API_KEY;
  if (!key) throw new Error('OPENROUTER_API_KEY is not set');
  return {
    Authorization: `Bearer ${key}`,
    'Content-Type': 'application/json',
    'HTTP-Referer': process.env.APP_URL || 'http://localhost:3000',
    'X-Title': 'voice-receptionist',
  };
}

async function post(path, body) {
  const res = await fetch(`${BASE}${path}`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const detail = await res.text().catch(() => '');
    const err = new Error(`OpenRouter ${path} failed: ${res.status} ${detail.slice(0, 300)}`);
    err.status = res.status;
    throw err;
  }
  return res;
}

/**
 * Transcribe base64 audio. Tries STT_MODEL first, falls back to whisper-1
 * if the primary model is unavailable.
 * @returns {Promise<{text: string, usage: object|undefined}>}
 */
export async function transcribe(base64Audio, format = 'webm') {
  const primary = process.env.STT_MODEL || 'groq/whisper-large-v3-turbo';
  const models = primary === STT_FALLBACK_MODEL ? [primary] : [primary, STT_FALLBACK_MODEL];
  let lastErr;
  for (const model of models) {
    try {
      const res = await post('/audio/transcriptions', {
        model,
        input_audio: { data: base64Audio, format },
      });
      const json = await res.json();
      return { text: (json.text || '').trim(), usage: json.usage, model };
    } catch (err) {
      lastErr = err;
      if (model !== models[models.length - 1]) {
        console.warn(`[stt] ${model} failed (${err.message}); trying fallback`);
      }
    }
  }
  throw lastErr;
}

/**
 * Chat completion. Returns the assistant text plus token usage.
 * @param {Array<{role: string, content: string}>} messages
 */
export async function chat(messages) {
  const res = await post('/chat/completions', {
    model: process.env.LLM_MODEL || 'google/gemini-2.5-flash-lite',
    messages,
    max_tokens: 220,
    temperature: 0.6,
  });
  const json = await res.json();
  const content = json.choices?.[0]?.message?.content ?? '';
  return { content: content.trim(), usage: json.usage };
}

/**
 * Text to speech. Returns an MP3 Buffer.
 */
export async function tts(text) {
  const res = await post('/audio/speech', {
    model: process.env.TTS_MODEL || 'hexgrad/kokoro-82m',
    input: text,
    voice: process.env.TTS_VOICE || 'af_heart',
    response_format: 'mp3',
  });
  return Buffer.from(await res.arrayBuffer());
}
