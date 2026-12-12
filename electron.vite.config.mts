import { resolve } from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'electron-vite'

export default defineConfig({
  main:
    process.env.SINTER_BUILD_FIXTURE === '1'
      ? {
          resolve: { alias: { './providers/factory': resolve('tests/e2e/provider.ts') } },
          build: { outDir: 'out/fixture' }
        }
      : {},
  preload: { build: { rollupOptions: { input: { index: resolve('src/preload/index.ts'), browser: resolve('src/preload/browser.ts') } } } },
  renderer: {
    resolve: {
      alias: { '@renderer': resolve(import.meta.dirname, 'src/renderer') }
    },
    plugins: [react(), tailwindcss()]
  }
})
