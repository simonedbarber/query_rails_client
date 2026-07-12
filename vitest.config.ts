import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    name: 'client',
    globals: false,
    environment: 'node',
    // Pure unit tests: the scoped URL builders + the Cube-SQL → extended-REST
    // reverse transform (loads the @polyglot-sql/sdk wasm lazily; no network).
    include: ['src/**/*.test.ts'],
    exclude: ['node_modules', 'dist'],
    root: __dirname,
  },
})
