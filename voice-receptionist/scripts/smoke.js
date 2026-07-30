// Smoke test: /health, one text-mode turn (checks an MP3 comes back), and a
// full message-capture flow ending in a messages.json entry.
// Requires the server running (npm run dev) and OPENROUTER_API_KEY set.
// Usage: node scripts/smoke.js [baseUrl]

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const BASE = process.argv[2] || process.env.SMOKE_URL || 'http://localhost:3000';
const MESSAGES_PATH = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'server', 'messages.json');

let failures = 0;
function check(name, ok, detail = '') {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ` — ${detail}` : ''}`);
  if (!ok) failures++;
}

function isMp3(buf) {
  // MP3 = ID3 tag or raw frame sync (0xFF Ex/Fx)
  return (
    (buf[0] === 0x49 && buf[1] === 0x44 && buf[2] === 0x33) ||
    (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0)
  );
}

async function turn(text, history) {
  const res = await fetch(`${BASE}/api/turn`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ text, history }),
  });
  if (!res.ok) throw new Error(`/api/turn ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.json();
}

// 1. Health
const health = await fetch(`${BASE}/health`).then((r) => r.json()).catch(() => null);
check('/health responds', !!health?.ok);

// 2. One text-mode turn end-to-end (LLM + TTS)
try {
  const t = await turn('Hi, what does Aviral do?', []);
  check('turn returns a reply', typeof t.reply === 'string' && t.reply.length > 0, JSON.stringify(t.reply));
  check('reply within 240 chars (TTS guard)', (t.reply || '').length <= 240, `${t.reply.length} chars`);
  const mp3 = Buffer.from(t.audio || '', 'base64');
  check('turn returns an MP3', mp3.length > 500 && isMp3(mp3), `${mp3.length} bytes, header ${mp3.subarray(0, 3).toString('hex')}`);
} catch (err) {
  check('turn returns a reply', false, err.message);
}

// 3. Message-capture flow: name -> contact -> message -> messages.json entry
try {
  const before = await readFile(MESSAGES_PATH, 'utf8').then((s) => JSON.parse(s).length).catch(() => 0);
  const history = [];
  const steps = [
    "I'd like to leave a message for Aviral.",
    'My name is Smoke Test and my email is smoke@example.com.',
    'The message is: the smoke test ran successfully, please ignore.',
  ];
  let saved = false;
  for (const text of steps) {
    const t = await turn(text, history);
    history.push({ role: 'user', content: t.transcript }, { role: 'assistant', content: t.reply });
    console.log(`      visitor: ${text}`);
    console.log(`      agent:   ${t.reply}`);
    if (t.saved) { saved = true; break; }
  }
  const after = await readFile(MESSAGES_PATH, 'utf8').then((s) => JSON.parse(s)).catch(() => []);
  check('agent emitted save_message action', saved);
  check('message appended to messages.json', after.length > before, `now ${after.length} entr${after.length === 1 ? 'y' : 'ies'}`);
  if (after.length > before) console.log('      last entry:', JSON.stringify(after[after.length - 1]));
} catch (err) {
  check('message-capture flow', false, err.message);
}

console.log(failures ? `\n${failures} check(s) FAILED` : '\nAll smoke checks passed.');
process.exit(failures ? 1 : 0);
