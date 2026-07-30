# Voice Receptionist

A voice-based AI receptionist widget for your personal website. Visitors talk to it (or type),
it answers questions about you from `server/knowledge.md`, and takes messages into
`server/messages.json`. All AI calls (speech-to-text, chat, text-to-speech) route through
[OpenRouter](https://openrouter.ai) — one API key, cheap models, turn-based REST (no WebRTC).

## 1. Run locally

```bash
npm install
cp .env.example .env        # then paste your OpenRouter key into .env
npm run dev                 # → http://localhost:3000
```

Open http://localhost:3000 — the test page embeds the widget bottom-right.
Click the mic bubble, hold **Hold to talk**, speak, release. Deny mic permission to
test the text fallback (replies are still spoken).

On first startup with a valid key, the server generates `public/greeting.mp3` once and
caches it — it is never regenerated per visitor.

Smoke test (server must be running):

```bash
npm run smoke
```

It checks `/health`, runs one text-mode turn against OpenRouter and verifies an MP3 comes
back, then walks a full message-capture flow and confirms the entry lands in
`server/messages.json`.

## 2. Embed on your site

One script tag, anywhere before `</body>`:

```html
<script src="https://YOUR-BACKEND-URL/widget/widget.js"
        data-backend="https://YOUR-BACKEND-URL"></script>
```

- `data-backend` — base URL of the deployed server (defaults to the origin the script was
  loaded from, so it's optional if the script is served by the same backend).
- The widget renders in a closed shadow root, so your site's CSS can't break it and vice versa.
- No cookies, no localStorage — conversation state lives in page memory and resets on reload.

## 3. Deploying (Render)

A blueprint lives at the repo root (`render.yaml`): Render dashboard → **New → Blueprint**
→ connect the `fde-platform` repo. Render prompts for `OPENROUTER_API_KEY` on first
deploy; everything else (models, voice, health check on `/health`) is preconfigured.
The server reads Render's `PORT` automatically, and `autoDeploy` redeploys on push.

Once live at `https://voice-receptionist-XXXX.onrender.com`, set
`PUBLIC_RECEPTIONIST_URL` to that URL in the Vercel project env and redeploy the site —
the widget only renders when that variable is set.

Free-plan caveats:
- Spins down when idle → the first request after a quiet period takes ~30-60s.
  The greeting MP3 regenerates once per cold start (one TTS call, fractions of a cent).
- **No persistent disk: `messages.json` is wiped on every spin-down/redeploy.** For a
  personal site this may be fine short-term; to keep messages, switch the service to
  `starter`, uncomment the `disk` + `MESSAGES_FILE` lines in `render.yaml`, and messages
  land on the mounted disk at `/data/messages.json`.

**Cloudflare Workers (alternative, not built):** Express doesn't run on Workers; the
server would need porting to `fetch`-handler style (Hono is a near drop-in) and file
storage replaced (knowledge → static asset, messages → KV, greeting → R2). The
OpenRouter calls are plain `fetch` and port unchanged.

## 4. Customizing

- **Facts the agent can share:** edit `server/knowledge.md` (plain markdown; the agent
  answers only from this file and offers to take a message for anything else).
  Restart not required per-request — it's re-read every turn.
- **Captured messages:** `server/messages.json` (gitignored), one JSON array with timestamps.
  With `RESEND_API_KEY` + `NOTIFY_EMAIL` set, each captured message is also emailed to you
  immediately via [Resend](https://resend.com) (fire-and-forget — an email failure never
  blocks the visitor's turn). Without a verified domain, `NOTIFY_EMAIL` must be the
  Resend account owner's address and the sender stays `onboarding@resend.dev`.
- **Models & voice:** edit `.env`
  - `LLM_MODEL` — chat model (default `google/gemini-2.5-flash-lite`)
  - `STT_MODEL` — transcription (default `groq/whisper-large-v3-turbo`, auto-falls back to `openai/whisper-1`)
  - `TTS_MODEL` — speech synthesis (default `hexgrad/kokoro-82m`)
  - `TTS_VOICE` — default `af_heart` (warm/professional); try `af_bella`, `am_michael`, `bf_emma`
  - Delete `public/greeting.mp3` after changing the voice so the greeting regenerates once.

## Cost guardrails (built in)

- Replies hard-capped at ~220 characters (prompt + server-side truncation) to limit TTS spend.
- Conversation capped at 12 turns, then the agent wraps up and asks for a message.
- Only the last 8 exchanges are sent to the LLM each turn.
- `/api/turn` rate-limited to 30 requests / 10 minutes / IP.
- Per-turn usage (STT seconds/cost, LLM tokens, TTS characters) logged to the server console.
