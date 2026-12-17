import { defineConfig } from 'vite';

// Relative base so the build works at any GitHub Pages path, whatever the repo's capitalization.
export default defineConfig({
  base: './',
  worker: { format: 'es' },
});
