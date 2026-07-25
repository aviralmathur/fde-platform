# Personal FDE Platform

A public engineering lab notebook: a portfolio of production AI **builds** and a
library of practitioner **playbooks**. Static, fast, no cookies, no trackers.

- **Home** (`/`) — positioning, builds, playbooks, contact.
- **Builds** (`/builds`, `/builds/[slug]`) — the solutions portfolio.
- **Playbooks** (`/playbooks`, `/playbooks/[slug]`) — versioned practitioner notes.
- **About + Contact** (`/about`).

Built with [Astro](https://astro.build) (static output) + MDX. Deploys to
Cloudflare Pages. Each build/tool deploys separately on its own subdomain; this
site only links or embeds them.

---

## Repository structure

```
/site                      ← the Astro site (this is what deploys to CF Pages)
  /src
    config.ts              ← ALL contact details live here (single source of truth)
    content.config.ts      ← content collection schemas (builds, playbooks)
    /content
      /builds              ← one .mdx file per build (empty at launch; _example.mdx documents the schema)
      /playbooks           ← one .mdx file per playbook (two seed docs)
    /components            ← BuildCard, BuildPage, ByokDemo, ContactBlock, VersionHistory, …
    /layouts               ← BaseLayout.astro
    /lib/content.ts        ← published-content helpers (draft filtering, sorting)
    /pages                 ← routes
    /styles                ← tokens.css (palette) + global.css
  /public                  ← favicon, robots.txt, _headers (CSP/caching)
/tools                     ← one folder per future tool (each its own CF project)
README.md                  ← this file
```

---

## Local development

```bash
cd site
npm install
npm run dev        # http://localhost:4321
```

Other scripts:

```bash
npm run build      # static build → site/dist
npm run preview    # serve the production build locally
npm run check      # astro check (types + content schema)
```

The build is expected to complete with **zero warnings**.

---

## Adding a build

Adding a build is **one file, no code changes**. Drop an `.mdx` file into
`site/src/content/builds/`. The filename (minus extension) becomes the URL:
`retrieval-shim.mdx` → `/builds/retrieval-shim`.

Copy `site/src/content/builds/_example.mdx` as a starting point — it documents
every field. Frontmatter schema (see `site/src/content.config.ts`):

```yaml
title: string
slug: string?              # optional display override; routing uses the filename
status: live | in-progress | archived
summary: string            # one sentence
problem: string
constraint: string         # what made it hard / interesting
architecture: string       # the key decision and what was rejected
demoUrl: string | null     # live deployment URL (subdomain), if public
repoUrl: string | null     # GitHub repo, only if available
byok: boolean              # true if the live demo requires the user's own API key
unfinished: string[]       # honest list of known gaps/bugs
date: YYYY-MM-DD
```

The MDX **body** is optional extended notes; it renders as a "Notes" section on
the build page. Leave it empty to omit that section.

**Drafts:** any file whose name starts with `_` (e.g. `_example.mdx`,
`_wip-thing.mdx`) is loaded but hidden from all listings and routes. That's how
the schema template ships without becoming a real build — and it's why the empty
state stays truthful at launch.

The build page always renders in this fixed order: title + status badge →
summary → Problem → Constraint → Architecture decision → (Notes) → live demo →
repo link → "Still unfinished" → the fixed provenance line.

---

## Adding a playbook / a new version

A playbook is an `.mdx` file in `site/src/content/playbooks/` with frontmatter:

```yaml
title: string
version: "1.0"
updated: YYYY-MM-DD
history:
  - version: "1.0"
    date: YYYY-MM-DD
    note: First cut.
```

To **publish a new version**, do three things in the frontmatter:

1. Bump `version` and `updated`.
2. Prepend a new entry to `history` (newest first; the component also sorts by
   date, so order is forgiving):
   ```yaml
   history:
     - version: "1.1"
       date: 2026-03-14
       note: Added an evaluation section.
     - version: "1.0"
       date: 2026-07-25
       note: First cut.
   ```
3. Edit the body.

The version-history block renders each entry as `v1.1 — added evaluation
section — Mar 2026`, with the current version marked.

Leave `TODO` markers in the body only inside sections you intend to fill later.

---

## Deploying the site to Cloudflare Pages

Static output — no adapter needed. Create a Pages project pointed at this repo:

| Setting            | Value            |
| ------------------ | ---------------- |
| Framework preset   | Astro            |
| Root directory     | `site`           |
| Build command      | `npm run build`  |
| Build output dir   | `dist`           |

`site/public/_headers` sets a strict CSP, caching for fingerprinted assets, and
security headers; Cloudflare Pages applies it automatically. `robots.txt` and the
generated `sitemap-index.xml` ship in the build.

Contact details are **not** environment variables — edit `site/src/config.ts`.

---

## Deploying a tool to a subdomain

Each build/tool is its **own** project, kept in `/tools/<tool-name>/`, and
deploys independently — the site only links or embeds it via the build's
`demoUrl`.

1. Build the tool under `tools/<tool-name>/` (any stack — static, Worker,
   full-stack).
2. Create a separate Cloudflare Pages/Workers project for it.
3. Add a subdomain DNS record and map it, e.g. `tool.aviralmathur.dev`.
4. Set that URL as `demoUrl` in the build's `.mdx`. If the demo calls an LLM API
   with the visitor's own key, also set `byok: true` so the build page shows the
   key-privacy notice.

Keeping tools separate means a heavy demo can't slow the site, and each tool
scales, deploys, and fails on its own.

---

## The BYOK (bring-your-own-key) demo pattern

For a tool demo that calls an LLM API directly from the browser, use
`site/src/components/ByokDemo.astro` **inside the tool's own demo page** (in
`/tools/...`). It owns the key lifecycle so individual demos don't reinvent it.

Rules the component enforces:

- The visitor pastes **their own** API key.
- The key is held in `sessionStorage` **only** and is sent directly from the
  browser to the provider's API — never to any server owned by this site. The
  component states this in one line on screen.
- There is a **Clear key** control.
- With no key, the demo controls are **disabled with a short explanation, not
  hidden**.

Contract for the embedded demo (passed as the component's default slot):

```html
<ByokDemo provider="the model provider" providerKeysUrl="https://…" storageKey="mytool_key">
  <!-- your demo controls: inputs/buttons are auto-enabled/disabled with the key -->
  <button data-run>Run</button>
</ByokDemo>
```

```js
// Read the current key from your demo code:
const key = window.byokGetKey();            // string | null
// React to key changes:
document.addEventListener('byok:change', (e) => {
  const { hasKey } = e.detail;              // enable/disable extra UI
});
```

The call to the provider happens in **your** demo code, from the browser, using
`window.byokGetKey()`. Never POST the key to this site.

---

## Content rules (apply to every word of site copy)

1. **Never** name any AI coding assistant, model provider, or tool used to build
   the solutions. Describe *what* was built and *why* — never the authoring tool.
2. **No sales language** anywhere — no "hire me", services, clients, pricing, or
   testimonials. The quiet contact block does that job.
3. **Tone:** plain, direct, first person, engineer's register. Specific beats
   clever. No filler, no superlatives.

Quick check before publishing (should print nothing meaningful):

```bash
cd site && npm run build
grep -rioaE "\bclaude\b|\banthropic\b|\bopenai\b|\bchatgpt\b|gpt-?[0-9]|\bcopilot\b|\bcursor\b|\bgemini\b|\bcodeium\b" dist --include="*.html"
```

---

## Design

Palette **"Nightshift Lab"** and the full type scale live in
`site/src/styles/tokens.css` (with a rationale comment). Dark-first, with a
genuine daylight inversion for light mode; both are checked. Type: Space Grotesk
(display) · Newsreader (body) · JetBrains Mono (the instrument-readout voice for
status badges, dates, and version numbers) — all self-hosted via Fontsource, so
the site makes **no** third-party requests. Motion is near-zero and respects
`prefers-reduced-motion`.
