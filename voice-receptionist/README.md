# AI Receptionist — voice widget

A turn-based, voice AI receptionist you can embed on your website with a single
`<script>` tag. It greets visitors, answers questions about you from a knowledge
file, and takes messages on your behalf. Every AI call routes through
**OpenRouter**, and the whole thing is tuned for the lowest possible
per-conversation cost.

**How it works (real-time streaming over WebSocket):**

The widget is **hands-free**: click *Start conversation* once, then just talk.

1. Browser continuously watches your mic level (**voice-activity detection**) and
   auto-detects when you start and stop speaking — no push-to-talk.
2. Each utterance is sent over a **WebSocket** (`/ws`). The server transcribes it
   via OpenRouter (`openai/whisper-1`, falling back to `openai/whisper-large-v3`).
3. The server **streams** the chat model's reply token-by-token
   (`google/gemini-2.5-flash-lite`, swappable via env).
4. As each **sentence** completes, the server synthesizes it to speech
   (`hexgrad/kokoro-82m`) and streams that MP3 back immediately — so the first
   sentence plays while the rest is still being written.
5. **Barge-in:** start talking while it's speaking and it stops to listen
   (mic uses echo-cancellation so it doesn't hear itself).

A text box is always available as a fallback (skips the mic, still streams a voice
reply). There's also a plain REST endpoint (`POST /api/turn`) used by the smoke
test and available for non-streaming integrations.

> Honest latency note: OpenRouter transcription is a batch step, so first audio
> lands ~1.5–2.5s after you stop speaking — much snappier and more natural than a
> record-then-wait loop, but not as instant as a fully bidirectional voice API.

---

## 1. Run it locally

Requires **Node 20+**.

```bash
cd voice-receptionist
npm install
cp .env.example .env        # then edit .env and set OPENROUTER_API_KEY
npm run dev                 # starts http://localhost:3000
```

Open **http://localhost:3000** — the test page embeds the widget in the
bottom-right corner. Mic capture requires a secure context, which
`http://localhost` satisfies.

### Environment variables (`.env`)

| Var                 | What it does                                                        | Default                         |
| ------------------- | ------------------------------------------------------------------- | ------------------------------- |
| `OPENROUTER_API_KEY`| Your OpenRouter key (required).                                     | —                               |
| `PORT`              | Server port.                                                        | `3000`                          |
| `LLM_MODEL`         | Chat model. Swap this one string to change the brain.              | `google/gemini-2.5-flash-lite`  |
| `STT_MODEL`         | Transcription model. Auto-falls back to `openai/whisper-large-v3`. | `openai/whisper-1`              |
| `TTS_MODEL`         | Text-to-speech model.                                              | `hexgrad/kokoro-82m`            |
| `TTS_VOICE`         | Voice for the TTS model (see below).                               | `af_bella`                      |
| `ALLOWED_ORIGINS`   | Comma-separated origins allowed to call the API (CORS). Unset = allow all — fine for localhost. | (unset) |

### Smoke test

With the server running in one terminal:

```bash
npm run smoke          # offline logic checks + one live end-to-end turn
npm run smoke -- --logic   # offline logic checks only (no network needed)
```

The smoke test:
- **Offline logic:** parses a `save_message` block out of a simulated reply and
  confirms it lands in `server/messages.json` — this exercises the full
  message-capture path deterministically, no network required.
- **Network:** hits `/health`, runs one text-mode turn end-to-end against
  OpenRouter, and confirms a valid **MP3** comes back.

> The live turn only passes from a machine that can reach `openrouter.ai`. If
> you see a network/policy error on the network part, run it from your own
> machine (localhost) with a valid key.

---

## 2. Embed on your site

Copy the whole `voice-receptionist/` folder to your host (or deploy the server —
see §3), then drop **one** tag on any page:

```html
<script src="https://YOUR-BACKEND/widget.js" data-backend="https://YOUR-BACKEND"></script>
```

- `src` points at the `/widget.js` served by this backend.
- `data-backend` (optional) is the API base URL. If omitted, the widget uses the
  origin it was loaded from.

The widget is a single self-contained file. It renders inside a **shadow DOM**,
so your site's CSS can't break it and its CSS can't leak onto your page. There
are no build steps, frameworks, or CDN dependencies.

**What visitors get:** a floating button (bottom-right) → a panel with a chat
transcript, a **Start conversation** button (hands-free voice), and a text box.
It plays a cached greeting on open. Once a conversation starts they just talk —
the widget detects speech automatically and they can interrupt the bot. If mic
permission is denied (or unsupported), the text box still works and streams a
voice reply. Nothing is stored in `localStorage`/`sessionStorage`; the
conversation lives in memory and resets on page reload.

The backend URL must be reachable over WebSocket (`ws://` or `wss://`). When you
deploy behind HTTPS, the widget automatically uses `wss://` — just make sure your
host/proxy allows WebSocket upgrades on `/ws`.

---

## 3. Deploy the server later (notes only — not built yet)

The server is plain Node 20 + Express (ESM) and needs a writable spot for
`server/messages.json` and the cached `public/greeting.mp3`.

### Railway free tier (simplest — closest to as-is)

1. Push this folder to a repo; create a Railway project from it.
2. Set the start command to `npm start` and add the env vars from `.env`.
3. Railway gives you a public URL — use it as `data-backend` in the embed tag.
4. **Persistence:** the container filesystem is ephemeral. Attach a Railway
   volume for `server/messages.json`, or swap the `appendMessage()` in
   `server/messages.json` writes for a database / email / webhook so captured
   messages survive redeploys.

### Cloudflare Workers (cheapest at scale, needs a small refactor)

Workers don't run Express or the Node `fs` module, so:

1. Move the three OpenRouter calls in `server/openrouter.js` into a Worker
   `fetch` handler (they're already plain `fetch`, so they port directly).
2. Replace the greeting-file cache and `messages.json` with **Workers KV** or
   **R2** (there is no local disk). Generate the greeting once into R2/KV.
3. Serve `widget.js` as a static asset (Workers Assets or a `GET` route).
4. The real-time `/ws` conversation socket needs a **Durable Object** (Workers'
   WebSocket server API lives there). This is the main porting effort — Railway
   runs the `ws` server as-is with no changes.
5. Keep the same env vars as Worker secrets (`wrangler secret put …`).
6. Point `data-backend` at your `*.workers.dev` (or custom) domain.

Either way, set `ALLOWED_ORIGINS` to your real site origin(s) in production so
random sites can't spend your OpenRouter credits.

---

## 4. Customizing

### Edit what the receptionist knows

Everything the receptionist may say lives in **`server/knowledge.md`**. Edit it
freely — the agent answers *only* from that file, and offers to take a message
for anything not covered. No restart-time build; it's read per turn.

### Change the voice or models

All in `.env`:

- **Voice:** set `TTS_VOICE`. List available Kokoro voices with:
  ```bash
  curl -sS "https://openrouter.ai/api/v1/models?output_modalities=speech" \
    | jq '.data[] | select(.id=="hexgrad/kokoro-82m") | .supported_voices'
  ```
  (Kokoro voices look like `af_bella`, `af_sarah`, `am_michael`, …. The default
  `af_bella` is a warm, professional American English voice.)
- **Brain:** set `LLM_MODEL` to any OpenRouter chat model.
- **Ears:** set `STT_MODEL` to any OpenRouter transcription model.
- **Mouth:** set `TTS_MODEL` (change the voice list command's model id to match).

Delete `public/greeting.mp3` after changing the voice/model so the greeting is
regenerated with the new settings on next startup.

---

## Cost guardrails (built in)

- **12-turn cap** per conversation — after that the agent wraps up and asks for a
  message.
- **Last 8 turns** of history sent to the LLM per turn (not the whole thread).
- **~220-char cap** on every spoken reply, enforced in the system prompt *and*
  truncated server-side — TTS is priced per character.
- **Rate limit:** 30 requests / 10 minutes per IP on `/api/turn`.
- **Cached greeting:** generated once at startup and served as a static file —
  never regenerated per visitor.
- **Per-turn usage** (STT chars, LLM tokens, TTS chars, latency) is logged to the
  server console so you can audit spend.

## Project layout

```
voice-receptionist/
  server/
    index.js        # HTTP server: /api/turn, /health, /api/greeting, static + WS
    stream.js       # WebSocket /ws: real-time STT -> streaming LLM -> per-sentence TTS
    openrouter.js   # OpenRouter calls: STT, chat, chatStream (SSE), TTS
    messages.js     # system prompt + save_message parsing + sentence splitter + persistence
    knowledge.md    # <- edit this: facts the agent may share
    messages.json   # captured messages (gitignored, created on first save)
  widget/
    widget.js       # the single embeddable file (CSS inlined)
    widget.css      # source of the inlined styles (kept in sync with widget.js)
  public/
    index.html      # localhost test page
    greeting.mp3    # cached greeting (gitignored, generated at startup)
  scripts/
    smoke.js        # health + one live turn + offline logic checks
  .env.example
```
