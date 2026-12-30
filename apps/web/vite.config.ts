import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const studyOsDir = path.resolve(__dirname, '../../studyos');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

/**
 * Mount the StudyOS frontend under `/study/` on the same Vite dev origin so
 * OneUp and StudyOS run as one unified website without CORS issues.
 */
function mountStudyOsDevPlugin() {
  return {
    name: 'mount-studyos-dev',
    configureServer(server: { middlewares: { use: (prefix: string, fn: (req: { url?: string }, res: { statusCode: number; setHeader: (k: string, v: string) => void; end: (b?: unknown) => void }, next: () => void) => void) => void } }) {
      server.middlewares.use('/study', (req, res, next) => {
        const cleanUrl = (req.url || '/').split('?')[0] || '/';
        const rel = cleanUrl === '/' ? 'index.html' : cleanUrl.replace(/^\/+/, '');
        const resolved = path.resolve(studyOsDir, rel);
        if (!resolved.startsWith(studyOsDir) || !fs.existsSync(resolved) || fs.statSync(resolved).isDirectory()) {
          next();
          return;
        }
        const ext = path.extname(resolved).toLowerCase();
        res.statusCode = 200;
        res.setHeader('Content-Type', MIME_TYPES[ext] ?? 'application/octet-stream');
        res.end(fs.readFileSync(resolved));
      });
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), mountStudyOsDevPlugin()],
  server: {
    port: 5173,
    proxy: {
      // The API sets an httpOnly session cookie, so proxying keeps everything
      // same-origin in development and avoids third-party cookie restrictions.
      '/api': { target: 'http://127.0.0.1:4000', changeOrigin: true },
      // Same-origin proxy to the StudyOS Java/Spring Boot backend.
      '/study-api': {
        target: 'http://127.0.0.1:8081',
        changeOrigin: true,
        rewrite: (p) => p.replace(/^\/study-api/, ''),
      },
    },
  },
  test: {
    environment: 'jsdom',
    globals: true,
    include: ['src/**/*.test.{ts,tsx}'],
    setupFiles: ['src/test/setup.ts'],
  },
});
