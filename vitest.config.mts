import { resolve } from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: { '@renderer': resolve(import.meta.dirname, 'src/renderer') }
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    restoreMocks: true,
    // File-watching and child-process tests wait on real I/O; under a loaded machine 5 s is too tight.
    testTimeout: 15000
  }
})
