// Message capture: detect the {"action":"save_message",...} block the LLM
// emits, persist it to messages.json, and strip it from the spoken reply.

import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// MESSAGES_FILE overrides the location so hosts with a persistent disk
// (e.g. Render disk mounted at /data) can keep messages across deploys
const MESSAGES_PATH =
  process.env.MESSAGES_FILE || path.join(path.dirname(fileURLToPath(import.meta.url)), 'messages.json');

// Find a balanced JSON object starting at `start` in `text`.
function balancedJson(text, start) {
  let depth = 0;
  let inString = false;
  for (let i = start; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
    } else if (ch === '"') inString = true;
    else if (ch === '{') depth++;
    else if (ch === '}') {
      depth--;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/**
 * Extract a save_message action from an LLM reply.
 * Returns { spoken, action } where `spoken` has the JSON block (and any
 * code fences around it) removed, and `action` is the parsed object or null.
 */
export function extractAction(reply) {
  const idx = reply.indexOf('{"action"');
  if (idx === -1) return { spoken: reply.trim(), action: null };

  const raw = balancedJson(reply, idx);
  if (!raw) return { spoken: reply.trim(), action: null };

  let action = null;
  try {
    const parsed = JSON.parse(raw);
    if (parsed.action === 'save_message' && parsed.name && parsed.contact && parsed.message) {
      action = { name: String(parsed.name), contact: String(parsed.contact), message: String(parsed.message) };
    }
  } catch {
    // malformed JSON — leave action null, still strip the blob from speech below
  }

  const spoken = reply
    .replace(raw, '')
    .replace(/```(?:json)?\s*```/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return { spoken, action };
}

/** Append a captured message (with timestamp) to messages.json. */
export async function saveMessage(action) {
  let list = [];
  try {
    list = JSON.parse(await readFile(MESSAGES_PATH, 'utf8'));
    if (!Array.isArray(list)) list = [];
  } catch {
    // first message, or unreadable file — start fresh
  }
  const entry = { ...action, receivedAt: new Date().toISOString() };
  list.push(entry);
  await writeFile(MESSAGES_PATH, JSON.stringify(list, null, 2) + '\n', 'utf8');
  return entry;
}
