import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

/** Lab duplicate of Cash4JunkCar — served at /g2g-lab/ on ClientForge host only. */
export default defineConfig({
  base: '/g2g-lab/',
  plugins: [react()],
  build: {
    outDir: 'dist-g2g-lab',
    emptyOutDir: true,
    sourcemap: false,
    rollupOptions: {
      input: path.resolve(__dirname, 'g2g-lab.html'),
    },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:3000',
    },
  },
});