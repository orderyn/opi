import { defineConfig } from 'vitest/config'

// Separate from vite.config.ts on purpose: tests don't need the router or Tailwind plugins.
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
})
