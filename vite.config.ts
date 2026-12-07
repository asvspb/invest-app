import { defineConfig } from 'vite';
import vue from '@vitejs/plugin-vue';
import { resolve } from 'node:path';

// Vite config: dev-server с proxy к Express (:7777), билд в dist/
// Dev: Vite :5173 (HMR) → /api/* проксируется на Express
// Prod: npm run build → dist/ (фронт); Express раздаёт dist/ + /api/*
export default defineConfig({
  root: '.',
  plugins: [vue()],
  resolve: {
    alias: {
      '@shared': resolve(__dirname, 'src/shared')
    }
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true
  },
  server: {
    port: 5173,
    strictPort: true,
    proxy: {
      '/api': {
        target: 'http://localhost:7777',
        // changeOrigin: false — Host остаётся localhost:5173 (origin страницы),
        // иначе CSRF-проверка сессий (isSameOriginRequest) отбрасывает вход.
        changeOrigin: false
      }
    }
  }
});
