import 'dotenv/config';
import express from 'express';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';

import { transcribe, chat, tts } from './openrouter.js';
import { attachConversationSocket } from './stream.js';
import {
  loadKnowledge,
  buildSystemPrompt,
  extractSaveMessage,
  truncateSpoken,
  appendMessage,
} from './messages.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(__dirname, '..');

const PORT = process.env.PORT || 3000;
const MAX_TURNS = 12;        // cost guardrail: whole conversation cap
const HISTORY_TURNS = 8;     // cost guardrail: how many past turns to send the LLM
const GREETING_PATH = path.join(ROOT, 'public', 'greeting.mp3');
const GREETING_TEXT =
  "Hi there, thanks for stopping by! I'm Aviral's virtual receptionist. " +
  "You can ask me about him, or leave a message and I'll make sure he gets it. How can I help?";

const app = express();
app.use(express.json({ limit: '25mb' }));

// --- CORS (the widget is embedded on other origins) -------------------------
const allowedOrigins = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((s) => s.trim())
  .filter(Boolean);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && (allowedOrigins.length === 0 || allowedOrigins.includes(origin))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  } else if (allowedOrigins.length === 0) {
    res.setHeader('Access-Control-Allow-Origin', '*');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
  if (req.method === 'OPTIONS') return res.sendStatus(204);
  next();
});

// --- Rate limit: 30 requests / 10 min per IP --------------------------------
const RATE_MAX = 30;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const rateHits = new Map(); // ip -> number[] (timestamps)

function rateLimit(req, res, next) {
  const ip = req.ip || req.headers['x-forwarded-for'] || 'unknown';
  const now = Date.now();
  const hits = (rateHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) {
    const retryMs = RATE_WINDOW_MS - (now - hits[0]);
    res.setHeader('Retry-After', Math.ceil(retryMs / 1000));
    return res.status(429).json({ error: 'Too many requests. Please slow down and try again shortly.' });
  }
  hits.push(now);
  rateHits.set(ip, hits);
  next();
}

// --- Health -----------------------------------------------------------------
app.get('/health', (_req, res) => {
  res.json({ ok: true, service: 'voice-receptionist', time: new Date().toISOString() });
});

// --- Greeting info -----------------------------------------------------------
// The widget calls this on open: it shows `text` in the chat log and plays
// `audioUrl` (the pre-generated, cached MP3) if `hasAudio` is true.
app.get('/api/greeting', (_req, res) => {
  res.json({
    text: GREETING_TEXT,
    hasAudio: existsSync(GREETING_PATH),
    audioUrl: '/greeting.mp3',
    maxTurns: MAX_TURNS,
  });
});

// --- Main turn endpoint ------------------------------------------------------
// Body: { text?, audioBase64?, audioFormat?, history? }
//   history: [{ role: 'user'|'assistant', content }] kept in-memory by the client.
// Returns: { transcript, reply, audioBase64, done, turn, savedMessage }
app.post('/api/turn', rateLimit, async (req, res) => {
  const startedAt = Date.now();
  try {
    const { text, audioBase64, audioFormat, history } = req.body || {};
    const priorHistory = Array.isArray(history) ? history : [];

    // Cap what we send to the LLM: last N turns (~2 messages per turn).
    const trimmedHistory = priorHistory.slice(-HISTORY_TURNS * 2);

    const userTurnsSoFar = priorHistory.filter((m) => m.role === 'user').length;
    const currentTurn = userTurnsSoFar + 1;

    // 1) Get the visitor's text — either from audio (STT) or text-mode input.
    let transcript = '';
    let sttModel = null;
    if (audioBase64) {
      const stt = await transcribe(audioBase64, audioFormat || 'webm');
      transcript = stt.text;
      sttModel = stt.model;
    } else if (typeof text === 'string') {
      transcript = text.trim();
    }

    if (!transcript) {
      return res.status(400).json({ error: 'No speech or text received. Please try again.' });
    }

    // Hard conversation cap: past MAX_TURNS we stop calling the LLM entirely.
    if (currentTurn > MAX_TURNS) {
      const closing =
        "We've covered a lot! To make sure nothing's missed, please leave your name, a contact, and a message, and Aviral will follow up.";
      const audio = await safeTts(closing);
      logTurn({ currentTurn, transcript, sttModel, usage: null, spoken: closing, capped: true, startedAt });
      return res.json({ transcript, reply: closing, audioBase64: audio, done: true, turn: currentTurn, savedMessage: false });
    }

    // 2) Ask the LLM.
    const knowledge = await loadKnowledge();
    const system = buildSystemPrompt(knowledge, { turnNumber: currentTurn, maxTurns: MAX_TURNS });
    const messages = [
      { role: 'system', content: system },
      ...trimmedHistory,
      { role: 'user', content: transcript },
    ];
    const { content, usage, model: llmModel } = await chat(messages);

    // 3) Extract any save_message block; persist it; strip from spoken reply.
    const { record, spoken } = extractSaveMessage(content);
    let savedMessage = false;
    let replyText = spoken;
    if (record && record.name && record.contact && record.message) {
      const stored = await appendMessage(record);
      savedMessage = true;
      if (!replyText) {
        replyText = `Thanks ${record.name}, I've noted that and Aviral will get back to you.`;
      }
      console.log(`[message] saved ${stored.id} from ${stored.name} <${stored.contact}>`);
    }
    if (!replyText) {
      replyText = "Sorry, I didn't quite catch that. Could you say it another way?";
    }

    // Hard server-side guard on spoken length (TTS cost control).
    const finalSpoken = truncateSpoken(replyText);

    // 4) Text -> speech (MP3).
    const audio = await safeTts(finalSpoken);

    logTurn({ currentTurn, transcript, sttModel, llmModel, usage, spoken: finalSpoken, startedAt });

    const done = currentTurn >= MAX_TURNS;
    res.json({ transcript, reply: finalSpoken, audioBase64: audio, done, turn: currentTurn, savedMessage });
  } catch (err) {
    console.error('[turn] error:', err.message);
    res.status(502).json({ error: 'The receptionist is having trouble right now. Please try again in a moment.' });
  }
});

// TTS that never throws — returns null so the client can still show text.
async function safeTts(text) {
  try {
    const buf = await tts(text);
    return buf.toString('base64');
  } catch (err) {
    console.warn('[tts] failed, returning text-only:', err.message);
    return null;
  }
}

function logTurn({ currentTurn, transcript, sttModel, llmModel, usage, spoken, capped, startedAt }) {
  const ms = Date.now() - startedAt;
  const parts = [
    `[turn ${currentTurn}/${MAX_TURNS}]`,
    `${ms}ms`,
    sttModel ? `stt=${sttModel}(${transcript.length}c)` : `text-in(${transcript.length}c)`,
  ];
  if (capped) parts.push('CAPPED');
  else if (llmModel) parts.push(`llm=${llmModel}`);
  if (usage) {
    parts.push(`tokens=${usage.total_tokens ?? '?'}(p${usage.prompt_tokens ?? '?'}/c${usage.completion_tokens ?? '?'})`);
  }
  parts.push(`tts_chars=${spoken.length}`);
  console.log(parts.join(' '));
}

// --- Static assets ----------------------------------------------------------
// The embeddable widget (single file) and the localhost test page.
app.get('/widget.js', (_req, res) => {
  res.type('application/javascript');
  res.sendFile(path.join(ROOT, 'widget', 'widget.js'));
});
app.use(express.static(path.join(ROOT, 'public')));

// --- Startup: pre-generate the cached greeting once -------------------------
async function ensureGreeting() {
  if (existsSync(GREETING_PATH)) {
    console.log('[greeting] cached greeting.mp3 present — reusing.');
    return;
  }
  if (!process.env.OPENROUTER_API_KEY) {
    console.warn('[greeting] OPENROUTER_API_KEY not set — skipping greeting generation for now.');
    return;
  }
  try {
    console.log('[greeting] generating cached greeting.mp3 (one-time)…');
    const buf = await tts(GREETING_TEXT);
    await writeFile(GREETING_PATH, buf);
    console.log(`[greeting] wrote ${GREETING_PATH} (${buf.length} bytes).`);
  } catch (err) {
    console.warn('[greeting] could not generate greeting audio (widget will use a text greeting):', err.message);
  }
}

// One HTTP server for both Express (REST + static) and the WebSocket used by
// the real-time streaming voice loop.
const server = http.createServer(app);
attachConversationSocket(server);

server.listen(PORT, async () => {
  console.log(`\n  AI Receptionist server running: http://localhost:${PORT}`);
  console.log(`  Test page:  http://localhost:${PORT}/`);
  console.log(`  Health:     http://localhost:${PORT}/health`);
  console.log(`  Widget:     http://localhost:${PORT}/widget.js`);
  console.log(`  Voice WS:   ws://localhost:${PORT}/ws\n`);
  await ensureGreeting();
});

export { app };
