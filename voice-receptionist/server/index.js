import 'dotenv/config';
import express from 'express';
import { readFile, writeFile, access } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { transcribe, chat, tts } from './openrouter.js';
import { extractAction, saveMessage } from './messages.js';
import { notifyByEmail } from './notify.js';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const PORT = Number(process.env.PORT) || 3000;

const MAX_TURNS = 12;          // conversation cap (user turns)
const HISTORY_TURNS = 8;       // last N user/assistant exchanges sent to the LLM
const REPLY_CHAR_CAP = 220;    // spoken-reply cap (TTS cost guard)
const RATE_LIMIT = { max: 30, windowMs: 10 * 60 * 1000 }; // 30 req / 10 min / IP

const GREETING_TEXT =
  "Hi, thanks for stopping by! I'm Aviral's receptionist. Ask me anything about his work, or leave a message and I'll pass it along.";
const GREETING_PATH = path.join(ROOT, 'public', 'greeting.mp3');

// ---------- system prompt ----------

async function buildSystemPrompt() {
  let knowledge = '';
  try {
    knowledge = await readFile(path.join(ROOT, 'server', 'knowledge.md'), 'utf8');
  } catch {
    knowledge = '(knowledge file missing)';
  }
  return `You are the warm, professional AI receptionist on Aviral's personal website. Everything you say is spoken aloud.

RULES
- Reply in 1-3 short spoken sentences, never more than ${REPLY_CHAR_CAP} characters. No markdown, no lists, no emojis.
- Answer ONLY from the KNOWLEDGE section below. If the answer isn't there, say you don't have that detail and offer to take a message for Aviral.
- Never commit Aviral to anything: no meetings, prices, deadlines, or engagements. You only relay messages.
- Politely decline off-topic requests (homework help, general chatbot use, coding, etc.) and steer back to Aviral or taking a message.

TAKING A MESSAGE
- Collect three things, one or two at a time: the visitor's name, their contact (email or phone), and the message itself.
- Once you have ALL THREE, say a short spoken confirmation and then, on a new line, output exactly one JSON object:
{"action":"save_message","name":"<name>","contact":"<email or phone>","message":"<message>"}
- Output that JSON only when all three are collected, and only once per message. The JSON is stripped before speech, so never refer to it aloud.

KNOWLEDGE
${knowledge}`;
}

// ---------- helpers ----------

function truncateSpoken(text) {
  if (text.length <= REPLY_CHAR_CAP + 20) return text; // small grace to avoid clipping mid-word
  const slice = text.slice(0, REPLY_CHAR_CAP);
  const lastStop = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  return lastStop > 60 ? slice.slice(0, lastStop + 1) : slice.trimEnd() + '…';
}

function sanitizeHistory(history) {
  if (!Array.isArray(history)) return [];
  return history
    .filter((m) => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .map((m) => ({ role: m.role, content: m.content.slice(0, 1000) }))
    .slice(-HISTORY_TURNS * 2);
}

// simple in-memory per-IP rate limiter
const hits = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const rec = hits.get(ip);
  if (!rec || now - rec.start > RATE_LIMIT.windowMs) {
    hits.set(ip, { start: now, count: 1 });
    return false;
  }
  rec.count += 1;
  return rec.count > RATE_LIMIT.max;
}

async function ensureGreeting() {
  try {
    await access(GREETING_PATH);
    console.log('[greeting] using cached public/greeting.mp3');
    return;
  } catch {
    /* not cached yet */
  }
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn('[greeting] OPENROUTER_API_KEY not set — greeting.mp3 will be generated on first run with a key');
    return;
  }
  try {
    const mp3 = await tts(GREETING_TEXT);
    await writeFile(GREETING_PATH, mp3);
    console.log(`[greeting] generated public/greeting.mp3 (${mp3.length} bytes)`);
  } catch (err) {
    console.warn(`[greeting] generation failed: ${err.message}`);
  }
}

// ---------- app ----------

const app = express();
// behind a reverse proxy (Render/Railway), req.ip must come from
// X-Forwarded-For or every visitor shares the proxy's IP in the rate limiter
app.set('trust proxy', 1);
app.use(express.json({ limit: '25mb' }));

// CORS so the widget works when embedded on another origin
app.use((req, res, next) => {
  res.set('Access-Control-Allow-Origin', '*');
  res.set('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

app.use(express.static(path.join(ROOT, 'public')));
app.use('/widget', express.static(path.join(ROOT, 'widget')));

app.get('/health', (_req, res) => {
  res.json({ ok: true, greeting: GREETING_TEXT });
});

app.post('/api/turn', async (req, res) => {
  const ip = req.ip || req.socket.remoteAddress || 'unknown';
  if (rateLimited(ip)) {
    return res.status(429).json({ error: 'Rate limit exceeded. Please try again later.' });
  }

  try {
    const { text, audio, format, history: rawHistory } = req.body || {};
    const history = sanitizeHistory(rawHistory);
    const userTurn = Math.floor(history.length / 2) + 1;

    // 1. Get the user's words: transcribe audio, or take text directly.
    let transcript;
    let sttUsage = null;
    if (typeof text === 'string' && text.trim()) {
      transcript = text.trim().slice(0, 1000);
    } else if (typeof audio === 'string' && audio) {
      const stt = await transcribe(audio, typeof format === 'string' ? format : 'webm');
      transcript = stt.text;
      sttUsage = stt.usage;
      if (!transcript) {
        return res.json({ transcript: '', reply: '', audio: null, saved: false, limitReached: false, empty: true });
      }
    } else {
      return res.status(400).json({ error: 'Provide either text or audio (base64).' });
    }

    // 2. LLM turn.
    const messages = [{ role: 'system', content: await buildSystemPrompt() }, ...history];
    if (userTurn >= MAX_TURNS) {
      messages.push({
        role: 'system',
        content: 'The conversation turn limit is reached. Politely wrap up now: answer very briefly if possible, then ask the visitor to leave a message with their name and contact.',
      });
    }
    messages.push({ role: 'user', content: transcript });
    const { content: rawReply, usage: llmUsage } = await chat(messages);

    // 3. Message capture: parse + strip the action JSON, then cap length as TTS guard.
    const { spoken, action } = extractAction(rawReply);
    let saved = false;
    if (action) {
      const entry = await saveMessage(action);
      saved = true;
      console.log(`[message] saved from "${action.name}" <${action.contact}>`);
      // fire-and-forget: email failure must never block or fail the turn
      notifyByEmail(entry).catch((err) => console.warn(`[notify] email failed: ${err.message}`));
    }
    const reply = truncateSpoken(spoken) || "Sorry, could you say that again?";

    // 4. TTS.
    const mp3 = await tts(reply);

    // 5. Spend audit log.
    console.log(
      `[turn ${userTurn}] stt=${sttUsage ? `${sttUsage.seconds ?? '?'}s/$${sttUsage.cost ?? '?'}` : 'text-mode'}` +
        ` llm=${llmUsage ? `${llmUsage.prompt_tokens}+${llmUsage.completion_tokens}tok` : '?'}` +
        ` tts=${reply.length}chars mp3=${mp3.length}b`
    );

    res.json({
      transcript,
      reply,
      audio: mp3.toString('base64'),
      saved,
      limitReached: userTurn >= MAX_TURNS,
    });
  } catch (err) {
    console.error('[turn] error:', err.message);
    res.status(502).json({ error: 'Upstream AI call failed. Please try again.' });
  }
});

app.listen(PORT, async () => {
  console.log(`voice-receptionist listening on http://localhost:${PORT}`);
  console.log(`  models: llm=${process.env.LLM_MODEL || 'google/gemini-2.5-flash-lite'} stt=${process.env.STT_MODEL || 'groq/whisper-large-v3-turbo'} tts=${process.env.TTS_MODEL || 'hexgrad/kokoro-82m'} voice=${process.env.TTS_VOICE || 'af_heart'}`);
  await ensureGreeting();
});
