import { defineConfig } from 'vitest/config'

// One `npm test` from the root runs every package's tests.
export default defineConfig({
  test: {
    projects: ['packages/core', 'apps/web', 'apps/server'],
  },
})
