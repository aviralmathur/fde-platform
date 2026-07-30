// Smoke test for the AI receptionist.
//
// Two parts:
//   1. LOGIC (offline, no network): proves the message-capture path —
//      parsing a save_message block out of an LLM reply and appending it to
//      messages.json. Deterministic; always runs.
//   2. NETWORK (needs a running server + reachable OpenRouter): hits /health,
//      runs one text-mode turn end-to-end, and confirms an MP3 comes back.
//
// Usage:
//   node server/index.js            # in one terminal (npm run dev)
//   node scripts/smoke.js           # in another  (npm run smoke)
//   node scripts/smoke.js --logic   # offline logic check only
//
// Override the target with SMOKE_URL=http://host:port

import { readFile } from 'node:fs/promises';
import {
  extractSaveMessage,
  appendMessage,
  truncateSpoken,
  MESSAGES_PATH,
} from '../server/messages.js';

const BASE = (process.env.SMOKE_URL || 'http://localhost:3000').replace(/\/$/, '');
const onlyLogic = process.argv.includes('--logic');

let failures = 0;
function pass(msg) { console.log(`  ✓ ${msg}`); }
function fail(msg) { console.log(`  ✗ ${msg}`); failures++; }

function isMp3(buf) {
  if (!buf || buf.length < 3) return false;
  // "ID3" tag, or an MPEG audio frame sync (0xFF followed by 0xE?/0xF?).
  if (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) return true;
  if (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) return true;
  return false;
}

// --- Part 1: offline logic ---------------------------------------------------
async function logicTest() {
  console.log('\n[1] Message-capture logic (offline)');

  // Simulate exactly what the LLM emits once it has all three fields.
  const llmReply =
    'Thanks Sam, I’ve noted that and Aviral will get back to you.\n' +
    '{"action":"save_message","name":"Sam Rivera","contact":"sam@example.com","message":"Interested in a data platform migration."}';

  const { record, spoken } = extractSaveMessage(llmReply);

  if (record && record.name === 'Sam Rivera') pass('parsed name from save_message block');
  else fail('did not parse name');
  if (record && record.contact === 'sam@example.com') pass('parsed contact');
  else fail('did not parse contact');
  if (record && /migration/.test(record.message)) pass('parsed message');
  else fail('did not parse message');
  if (spoken && spoken.indexOf('{') === -1 && /Thanks Sam/.test(spoken)) pass('stripped JSON from spoken reply');
  else fail('JSON not stripped from spoken reply');

  // Truncation guard.
  const long = 'A'.repeat(500);
  if (truncateSpoken(long).length <= 221) pass('truncateSpoken enforces the char cap');
  else fail('truncateSpoken did not cap length');

  // Persist and read back.
  const before = await countMessages();
  const stored = await appendMessage(record);
  const after = await countMessages();
  if (after === before + 1) pass(`appended to messages.json (${MESSAGES_PATH})`);
  else fail('message not appended to messages.json');
  if (stored.timestamp && stored.id) pass('stored record has id + timestamp');
  else fail('stored record missing id/timestamp');

  const list = await readMessages();
  const last = list[list.length - 1];
  if (last && last.name === 'Sam Rivera' && last.contact === 'sam@example.com') {
    pass('message is readable back from messages.json');
  } else {
    fail('could not read the saved message back');
  }
}

async function readMessages() {
  try { return JSON.parse(await readFile(MESSAGES_PATH, 'utf8')); }
  catch { return []; }
}
async function countMessages() { return (await readMessages()).length; }

// --- Part 2: network end-to-end ---------------------------------------------
async function networkTest() {
  console.log(`\n[2] Network end-to-end against ${BASE}`);

  // /health
  try {
    const res = await fetch(`${BASE}/health`, { signal: AbortSignal.timeout(5000) });
    const json = await res.json();
    if (res.ok && json.ok) pass('/health responded ok');
    else fail(`/health returned ${res.status}`);
  } catch (e) {
    fail(`could not reach ${BASE}/health — is the server running? (npm run dev)`);
    console.log(`      ${e.message}`);
    return; // no point continuing
  }

  // one text-mode turn
  try {
    const res = await fetch(`${BASE}/api/turn`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text: 'Hi, what does Aviral do?', history: [] }),
      signal: AbortSignal.timeout(60000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) {
      fail(`/api/turn returned ${res.status}: ${json.error || 'unknown error'}`);
      console.log('      (If this is a network/policy block, run this from a host that can reach openrouter.ai.)');
      return;
    }
    if (json.reply && json.reply.length > 0) pass(`got a spoken reply: "${json.reply}"`);
    else fail('no reply text returned');
    if (json.reply && json.reply.length <= 221) pass('reply respects the ~220 char cap');
    else fail('reply exceeded char cap');

    if (json.audioBase64) {
      const buf = Buffer.from(json.audioBase64, 'base64');
      if (isMp3(buf)) pass(`got an MP3 back (${buf.length} bytes)`);
      else fail(`audio returned but does not look like MP3 (${buf.length} bytes)`);
    } else {
      fail('no audioBase64 returned (TTS did not produce audio)');
    }
  } catch (e) {
    fail('/api/turn request failed');
    console.log(`      ${e.message}`);
  }
}

// --- Run ---------------------------------------------------------------------
console.log('AI Receptionist smoke test');
await logicTest();
if (!onlyLogic) await networkTest();

console.log('');
if (failures === 0) {
  console.log('RESULT: all checks passed ✓');
  process.exit(0);
} else {
  console.log(`RESULT: ${failures} check(s) failed ✗`);
  process.exit(1);
}
