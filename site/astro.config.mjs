// @ts-check
import { defineConfig } from 'astro/config';
import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';

// Static output deployed on Vercel (push-to-deploy from main). CF Pages would also
// serve ./dist directly. `site` drives canonical URLs + the generated sitemap.
export default defineConfig({
  site: 'https://fdefieldguide.com',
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
