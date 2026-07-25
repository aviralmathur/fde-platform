import { defineCollection } from 'astro:content';
import { glob } from 'astro/loaders';
import { z } from 'zod';

// -----------------------------------------------------------------------------
// Builds — the solutions portfolio.
// Adding a build = dropping ONE .mdx file in src/content/builds/. No code
// changes. The filename (minus extension) becomes the route slug and the entry
// id: `retrieval-shim.mdx` -> /builds/retrieval-shim.
//
// Files whose name starts with "_" are DRAFTS: still loaded (which keeps the
// collection non-empty and the build warning-free) but filtered out at query
// time by isPublished() in src/lib/content.ts. `_example.mdx` uses this to
// document the schema without ever becoming a real build — so the empty state
// stays truthful at launch.
//
// The MDX body is optional extended notes; the frontmatter below is the
// structured record BuildPage.astro renders in a fixed order.
// -----------------------------------------------------------------------------
const builds = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/builds' }),
  schema: z.object({
    title: z.string(),
    // Optional explicit override / display value; routing uses the entry id.
    slug: z.string().optional(),
    status: z.enum(['live', 'in-progress', 'archived']),
    summary: z.string(), // one sentence
    problem: z.string(),
    constraint: z.string(), // what made it hard / interesting
    architecture: z.string(), // the key decision and what was rejected
    demoUrl: z.url().nullable().default(null), // live deployment (subdomain)
    repoUrl: z.url().nullable().default(null), // only if available
    byok: z.boolean().default(false), // live demo requires the user's own API key
    unfinished: z.array(z.string()).default([]), // honest list of known gaps
    date: z.coerce.date(),
  }),
});

// -----------------------------------------------------------------------------
// Playbooks — practitioner knowledge. MDX with a compact, versioned history.
// Add a new version = prepend an entry to `history` and bump `version`/`updated`.
// -----------------------------------------------------------------------------
const playbooks = defineCollection({
  loader: glob({ pattern: '**/*.{md,mdx}', base: './src/content/playbooks' }),
  schema: z.object({
    title: z.string(),
    version: z.string(), // e.g. "1.0"
    updated: z.coerce.date(),
    history: z
      .array(
        z.object({
          version: z.string(),
          date: z.coerce.date(),
          note: z.string(),
        }),
      )
      .default([]),
  }),
});

export const collections = { builds, playbooks };
