import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const rendererDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(rendererDir, '..');

export default defineConfig({
  plugins: [react()],
  // 生产以 file:// 加载,需相对路径
  base: './',
  resolve: {
    alias: {
      '@easyshell/core': path.join(repoRoot, 'src'),
    },
  },
  server: {
    port: 5173,
    strictPort: true,
    fs: { allow: [repoRoot] },
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
  },
});
