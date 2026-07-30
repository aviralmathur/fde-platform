// Real-time streaming conversation over a WebSocket.
//
// Per utterance the server:
//   1. transcribes the audio (batch STT),
//   2. streams the LLM reply token-by-token,
//   3. as each SENTENCE completes, synthesizes it to speech and streams that
//      MP3 back immediately — so the visitor hears the first sentence while the
//      rest is still being written,
//   4. parses/persists any save_message block and finalizes the turn.
//
// Barge-in: a new utterance (or an explicit "interrupt") aborts the in-flight
// turn — the LLM stream is cancelled and no further audio is sent.
//
// Client → server messages: { type:'utterance', audioBase64, format }
//                           { type:'text', text }
//                           { type:'interrupt' }
// Server → client messages: transcript | reply_delta | audio | reply | saved
//                           | done | empty | error

import { WebSocketServer } from 'ws';
import { transcribe, chatStream, tts } from './openrouter.js';
import {
  loadKnowledge,
  buildSystemPrompt,
  extractSaveMessage,
  truncateSpoken,
  takeCompleteSentences,
  appendMessage,
} from './messages.js';

const MAX_TURNS = 12;         // whole-conversation cap
const HISTORY_TURNS = 8;      // how many past turns to send the LLM
const SPOKEN_STREAM_CAP = 320; // max characters we will speak per reply (cost guard)

// Lightweight per-IP utterance rate limit: 40 utterances / 10 min.
const RATE_MAX = 40;
const RATE_WINDOW_MS = 10 * 60 * 1000;
const rateHits = new Map();

function rateOk(ip) {
  const now = Date.now();
  const hits = (rateHits.get(ip) || []).filter((t) => now - t < RATE_WINDOW_MS);
  if (hits.length >= RATE_MAX) return false;
  hits.push(now);
  rateHits.set(ip, hits);
  return true;
}

export function attachConversationSocket(server) {
  const wss = new WebSocketServer({ server, path: '/ws' });

  wss.on('connection', (ws, req) => {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || 'unknown').split(',')[0].trim();
    const history = [];      // [{ role, content }]
    let current = null;      // the in-flight turn context, or null

    const send = (obj) => { try { if (ws.readyState === 1) ws.send(JSON.stringify(obj)); } catch { /* closed */ } };

    function abortCurrent() {
      if (current && !current.settled) {
        current.aborted = true;
        try { current.controller.abort(); } catch { /* noop */ }
      }
    }

    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(raw.toString()); } catch { return; }

      if (msg.type === 'interrupt') { abortCurrent(); return; }

      if (msg.type === 'utterance' || msg.type === 'text') {
        // Barge-in: a new input cancels whatever is currently playing.
        abortCurrent();

        if (!rateOk(ip)) { send({ type: 'error', message: 'Too many requests — please slow down.' }); return; }

        try {
          let transcript = '';
          if (msg.type === 'utterance' && msg.audioBase64) {
            const stt = await transcribe(msg.audioBase64, msg.format || 'webm');
            transcript = stt.text;
          } else if (msg.type === 'text' && typeof msg.text === 'string') {
            transcript = msg.text.trim();
          }
          if (!transcript) { send({ type: 'empty' }); return; }
          send({ type: 'transcript', text: transcript });

          await runTurn(transcript);
        } catch (err) {
          console.error('[ws] turn error:', err.message);
          send({ type: 'error', message: 'The receptionist hit a snag. Please try again.' });
        }
      }
    });

    async function runTurn(transcript) {
      const userTurnsSoFar = history.filter((m) => m.role === 'user').length;
      const currentTurn = userTurnsSoFar + 1;

      const ctx = {
        aborted: false,
        settled: false,
        controller: new AbortController(),
        consumed: 0,
        seq: 0,
        spokenChars: 0,
        full: '',
        spokenText: '',
        ttsChain: Promise.resolve(),
      };
      current = ctx;

      const startedAt = Date.now();

      // Past the cap: stop calling the LLM; give a canned wrap-up.
      if (currentTurn > MAX_TURNS) {
        const closing = "We've covered a lot! Please leave your name, a contact, and a message and Aviral will follow up.";
        enqueueTts(closing);
        history.push({ role: 'user', content: transcript });
        history.push({ role: 'assistant', content: closing });
        await ctx.ttsChain;
        send({ type: 'reply', text: closing });
        finish(ctx, currentTurn, startedAt, transcript, true);
        return;
      }

      const knowledge = await loadKnowledge();
      const system = buildSystemPrompt(knowledge, { turnNumber: currentTurn, maxTurns: MAX_TURNS });
      const trimmed = history.slice(-HISTORY_TURNS * 2);
      const messages = [{ role: 'system', content: system }, ...trimmed, { role: 'user', content: transcript }];

      try {
        await chatStream(messages, {
          signal: ctx.controller.signal,
          onDelta: (_delta, full) => {
            if (ctx.aborted) return;
            ctx.full = full;
            const brace = full.indexOf('{');
            const speakable = brace >= 0 ? full.slice(0, brace) : full;
            const { sentences, consumed } = takeCompleteSentences(speakable, ctx.consumed);
            ctx.consumed = consumed;
            for (const s of sentences) {
              if (ctx.spokenChars >= SPOKEN_STREAM_CAP) { try { ctx.controller.abort(); } catch {} break; }
              ctx.spokenChars += s.length;
              ctx.spokenText += (ctx.spokenText ? ' ' : '') + s;
              send({ type: 'reply_delta', text: s });
              enqueueTts(s);
            }
          },
        });
      } catch (err) {
        // AbortError is expected on barge-in / cap; anything else is real.
        if (!ctx.aborted && err.name !== 'AbortError') {
          console.warn('[ws] chatStream:', err.message);
        }
      }

      if (ctx.aborted) { ctx.settled = true; return; }

      // Speak any trailing partial sentence (before the JSON block).
      const brace = ctx.full.indexOf('{');
      const speakable = brace >= 0 ? ctx.full.slice(0, brace) : ctx.full;
      const tail = speakable.slice(ctx.consumed).trim();
      if (tail && ctx.spokenChars < SPOKEN_STREAM_CAP) {
        ctx.spokenChars += tail.length;
        ctx.spokenText += (ctx.spokenText ? ' ' : '') + tail;
        send({ type: 'reply_delta', text: tail });
        enqueueTts(tail);
      }

      // Persist any captured message.
      const { record } = extractSaveMessage(ctx.full);
      if (record && record.name && record.contact && record.message) {
        try {
          const stored = await appendMessage(record);
          send({ type: 'saved' });
          console.log(`[message] saved ${stored.id} from ${stored.name} <${stored.contact}>`);
          if (!ctx.spokenText) {
            const confirm = `Thanks ${record.name}, I've noted that and Aviral will get back to you.`;
            ctx.spokenText = confirm;
            enqueueTts(confirm);
          }
        } catch (e) { console.warn('[message] save failed:', e.message); }
      }

      const finalSpoken = truncateSpoken(ctx.spokenText || 'Sorry, could you say that another way?');
      history.push({ role: 'user', content: transcript });
      history.push({ role: 'assistant', content: finalSpoken });

      await ctx.ttsChain;
      if (ctx.aborted) { ctx.settled = true; return; }
      send({ type: 'reply', text: finalSpoken });
      finish(ctx, currentTurn, startedAt, transcript, currentTurn >= MAX_TURNS);
    }

    function enqueueTts(text) {
      const ctx = current;
      ctx.ttsChain = ctx.ttsChain.then(async () => {
        if (ctx.aborted) return;
        try {
          const buf = await tts(text);
          if (ctx.aborted) return;
          send({ type: 'audio', seq: ctx.seq++, mp3Base64: buf.toString('base64') });
        } catch (e) {
          console.warn('[ws tts]', e.message);
        }
      });
    }

    function finish(ctx, currentTurn, startedAt, transcript, done) {
      ctx.settled = true;
      console.log(`[ws turn ${currentTurn}/${MAX_TURNS}] ${Date.now() - startedAt}ms in="${transcript.slice(0, 40)}" spoken_chars=${ctx.spokenChars}`);
      send({ type: 'done', turn: currentTurn, done });
    }

    ws.on('close', () => abortCurrent());
    ws.on('error', () => abortCurrent());
  });

  return wss;
}
