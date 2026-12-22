import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

// Parcours complets sur une vraie base (Docker requis) : npm run test:e2e
export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  test: { include: ['tests/e2e/**/*.test.ts'], hookTimeout: 90_000, testTimeout: 60_000 },
});
