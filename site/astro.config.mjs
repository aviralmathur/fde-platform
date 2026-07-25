// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// Static output for Cloudflare Pages. No adapter required — CF Pages serves ./dist directly.
export default defineConfig({
  site: 'https://aviralmathur.dev',
  output: 'static',
  integrations: [mdx(), sitemap()],
  markdown: {
    shikiConfig: {
      // Instrument-panel code theme, consistent with the dark-first palette.
      theme: 'github-dark-dimmed',
      wrap: true,
    },
  },
});
