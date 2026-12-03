import { sveltekit } from '@sveltejs/kit/vite';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [sveltekit()],
  server: {
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://localhost:3000',
        changeOrigin: true,
      },
    },
  },
  // T-027: unit tests (Vitest). jsdom gives the stores a DOM + localStorage; the `$lib` alias
  // is resolved by svelte-kit sync (run via `npm run check` / `svelte-kit sync` before tests).
  test: {
    environment: 'jsdom',
    include: ['src/**/*.{test,spec}.{ts,js}'],
    globals: true,
  },
});