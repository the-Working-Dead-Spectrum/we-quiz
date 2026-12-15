// Vercel output (`.vercel/output`): static assets on the CDN + a serverless
// function serving the SPA shell (`ssr = false` in src/routes/+layout.ts).
// The backend stays cross-origin: see PUBLIC_BACKEND_URL in .env.example.
import adapter from '@sveltejs/adapter-vercel';
import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

/** @type {import('@sveltejs/kit').Config} */
const config = {
  preprocess: vitePreprocess(),
  kit: {
    adapter: adapter(),
    alias: {
      $lib: 'src/lib',
      '$lib/*': 'src/lib/*',
    },
  },
};

export default config;
