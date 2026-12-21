import { defineConfig } from 'vitest/config';
// Integrációs tesztek a helyi Supabase és a helyi FieldFact szerver ellen (npm run test:integration).
export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts'],
    environment: 'node',
    globalSetup: './tests/global-setup.ts',
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 120_000,
  },
});
