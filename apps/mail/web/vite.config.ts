import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

const desktop = fileURLToPath(new URL('../../desktop/src/renderer/src', import.meta.url));

/**
 * The web app of the mail server (E160). It is built into static files that the server hands out, and
 * in development `pnpm dev` passes the API on to a server that runs next to it.
 */
export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@': desktop },
    // The desktop's components find these in their own folder, and two copies of React do not mix.
    dedupe: [
      'react',
      'react-dom',
      'react-router-dom',
      '@tanstack/react-query',
      'sonner',
      'zustand',
      'framer-motion',
    ],
  },
  server: {
    port: 5190,
    strictPort: true,
    proxy: {
      '/api': { target: process.env.MAIL_SERVER ?? 'http://127.0.0.1:8480' },
      '/hubs': { target: process.env.MAIL_SERVER ?? 'http://127.0.0.1:8480', ws: true },
    },
  },
  build: {
    target: 'es2023',
    // A data address in the page would need a hole in its security policy.
    assetsInlineLimit: 0,
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['../../../packages/mail-ui/src/testing/setup.ts'],
    testTimeout: 20_000,
    reporters: process.env.CI
      ? ['default', 'github-actions', ['junit', { outputFile: 'test-results/junit.xml' }]]
      : ['default'],
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/main.tsx'],
      reporter: ['text-summary', 'json-summary', 'lcov', 'html'],
      thresholds: { lines: 90, branches: 80 },
    },
  },
});
