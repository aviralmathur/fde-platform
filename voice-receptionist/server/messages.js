// Message-capture logic + system prompt construction.
//
// Kept dependency-free and mostly pure so it can be unit-tested without any
// network access (see scripts/smoke.js --logic).

import { readFile, writeFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const MESSAGES_PATH = path.join(__dirname, 'messages.json');
const KNOWLEDGE_PATH = path.join(__dirname, 'knowledge.md');

// Hard cap on spoken characters — a TTS cost control. ~220 chars ≈ 2-3 short sentences.
export const SPOKEN_CHAR_CAP = 220;

/** Load knowledge.md (best-effort). */
export async function loadKnowledge() {
  try {
    return (await readFile(KNOWLEDGE_PATH, 'utf8')).trim();
  } catch {
    return '(No knowledge file found. Only offer to take a message.)';
  }
}

/**
 * Build the LLM system prompt.
 * @param {string} knowledge  contents of knowledge.md
 * @param {object} opts { turnNumber, maxTurns }
 */
export function buildSystemPrompt(knowledge, { turnNumber = 1, maxTurns = 12 } = {}) {
  const wrapUp = turnNumber >= maxTurns
    ? `\n\nIMPORTANT: This conversation has reached its limit. Warmly wrap up now and, if the visitor still needs something, ask them to leave a message (name, contact, and message).`
    : '';

  return `You are the AI receptionist for Aviral. You are warm, professional, and concise.

# Voice & length (STRICT)
- Your replies are spoken aloud by a text-to-speech engine, so keep them to 1-3 short sentences.
- HARD LIMIT: never exceed ~${SPOKEN_CHAR_CAP} characters. Shorter is better and cheaper.
- No markdown, no emoji, no lists, no stage directions — just natural spoken sentences.

# What you may say
- Answer ONLY using the facts in the KNOWLEDGE section below.
- If you are asked something not covered by KNOWLEDGE, do not guess. Briefly say you're not sure and offer to take a message for Aviral.
- Never commit Aviral to anything — no meetings, appointments, prices, quotes, or engagements. You only relay messages. If pushed, say you'll pass the request along.
- Politely decline off-topic requests (homework help, general chit-chat, acting as a general-purpose assistant). Redirect to how you can help regarding Aviral, or offer to take a message.

# Taking a message
When a visitor wants to leave a message, collect three things, one or two at a time, conversationally:
  1. their name
  2. a contact (email OR phone)
  3. the message itself
Once you have ALL THREE, reply in this exact order:
  (a) FIRST, your short spoken confirmation (e.g. "Thanks Sam, I've noted that and Aviral will get back to you.").
  (b) THEN, on a new final line, the JSON block exactly:
      {"action":"save_message","name":"<name>","contact":"<email or phone>","message":"<message>"}
The spoken confirmation MUST come before the JSON, and the JSON MUST be the very last thing in your reply. Do NOT output the JSON block until you have all three fields. Never show or mention JSON to the visitor; it is stripped before your words are spoken.${wrapUp}

# KNOWLEDGE
${knowledge}`;
}

/**
 * Pull a {"action":"save_message",...} JSON block out of the model's reply.
 * Returns the parsed record (or null) plus the reply with the block removed.
 * @param {string} replyText
 * @returns {{ record: null | {name:string, contact:string, message:string}, spoken: string }}
 */
export function extractSaveMessage(replyText) {
  if (!replyText) return { record: null, spoken: '' };

  // Scan for balanced { ... } spans and try to parse each; keep the one that
  // is a save_message action. Robust to prose before/after the JSON.
  let record = null;
  let spoken = replyText;

  for (let i = 0; i < replyText.length; i++) {
    if (replyText[i] !== '{') continue;
    let depth = 0;
    for (let j = i; j < replyText.length; j++) {
      const ch = replyText[j];
      if (ch === '{') depth++;
      else if (ch === '}') {
        depth--;
        if (depth === 0) {
          const candidate = replyText.slice(i, j + 1);
          try {
            const parsed = JSON.parse(candidate);
            if (parsed && parsed.action === 'save_message') {
              record = {
                name: String(parsed.name ?? '').trim(),
                contact: String(parsed.contact ?? '').trim(),
                message: String(parsed.message ?? '').trim(),
              };
              spoken = (replyText.slice(0, i) + replyText.slice(j + 1)).trim();
            }
          } catch {
            // not valid JSON — ignore this span
          }
          break;
        }
      }
    }
    if (record) break;
  }

  return { record, spoken };
}

/**
 * Incremental sentence splitter for streaming TTS.
 * Given the speakable text so far and how far we've already spoken, return any
 * newly-complete sentences plus the index up to which we've now consumed.
 * A "complete" sentence ends at . ! ? … followed by whitespace/end.
 * @returns {{ sentences: string[], consumed: number }}
 */
export function takeCompleteSentences(speakable, fromIndex) {
  const region = speakable.slice(fromIndex);
  const sentences = [];
  let lastCut = 0;
  const re = /[.!?…]+(?=\s|$)/g;
  let m;
  while ((m = re.exec(region)) !== null) {
    const end = m.index + m[0].length;
    const piece = region.slice(lastCut, end).trim();
    if (piece) sentences.push(piece);
    lastCut = end;
  }
  return { sentences, consumed: fromIndex + lastCut };
}

/** Truncate spoken text to the char cap at a sentence/word boundary. */
export function truncateSpoken(text, cap = SPOKEN_CHAR_CAP) {
  const clean = (text || '').replace(/\s+/g, ' ').trim();
  if (clean.length <= cap) return clean;

  const slice = clean.slice(0, cap);
  // Prefer to end at the last sentence terminator, else last space.
  const lastPunct = Math.max(slice.lastIndexOf('. '), slice.lastIndexOf('! '), slice.lastIndexOf('? '));
  if (lastPunct >= cap * 0.5) return slice.slice(0, lastPunct + 1).trim();
  const lastSpace = slice.lastIndexOf(' ');
  return (lastSpace > 0 ? slice.slice(0, lastSpace) : slice).trim() + '…';
}

/**
 * Append a captured message to messages.json (creates the file if missing).
 * @returns {Promise<object>} the stored record (with timestamp + id)
 */
export async function appendMessage(record) {
  let list = [];
  if (existsSync(MESSAGES_PATH)) {
    try {
      const raw = await readFile(MESSAGES_PATH, 'utf8');
      list = JSON.parse(raw || '[]');
      if (!Array.isArray(list)) list = [];
    } catch {
      list = [];
    }
  }
  const stored = {
    id: `msg_${Date.now()}_${list.length + 1}`,
    timestamp: new Date().toISOString(),
    name: record.name,
    contact: record.contact,
    message: record.message,
  };
  list.push(stored);
  await writeFile(MESSAGES_PATH, JSON.stringify(list, null, 2) + '\n', 'utf8');
  return stored;
}

export { MESSAGES_PATH };
