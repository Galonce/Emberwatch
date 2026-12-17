import { defineConfig } from 'vite';

// GitHub Pages serves the site at /<repo-name>/.
export default defineConfig({
  base: '/emberwatch/',
  worker: { format: 'es' },
});
