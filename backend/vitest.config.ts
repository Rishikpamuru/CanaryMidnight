import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    environment: 'node',
    // The WASM-backed Merkle oracle in merkle.test.ts is slow to initialise.
    testTimeout: 30_000,
  },
});
