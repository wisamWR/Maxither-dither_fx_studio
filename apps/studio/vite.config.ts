import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// Resolve paths from this file's URL instead of `path`/`__dirname`, so
// `tsc -b` can type-check this config without @types/node.
const fromHere = (relative: string) =>
  decodeURIComponent(new URL(relative, import.meta.url).pathname);

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@ditherforge/core': fromHere('../../packages/core/src'),
      '@ditherforge/hardware': fromHere('../../packages/hardware/src'),
    },
  },
});
