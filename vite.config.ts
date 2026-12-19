import { execSync } from 'node:child_process'
import { defineConfig } from 'vite'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import viteReact from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

/** The commit of this build: CI passes it in, a local build asks git. */
function commit(): string {
  if (process.env.OPI_COMMIT) return process.env.OPI_COMMIT.slice(0, 7)
  try {
    return execSync('git rev-parse --short HEAD', {
      stdio: ['ignore', 'pipe', 'ignore'],
    })
      .toString()
      .trim()
  } catch {
    return 'unknown'
  }
}

// Plain SPA served to the Tauri WebView. No SSR, no server: every HTTP call to a
// service goes through the Rust `http_send` command instead.
export default defineConfig({
  clearScreen: false,
  define: {
    __OPI_COMMIT__: JSON.stringify(commit()),
    __OPI_BUILD_DATE__: JSON.stringify(
      process.env.OPI_BUILD_DATE ?? new Date().toISOString().slice(0, 10),
    ),
  },
  resolve: { tsconfigPaths: true },
  plugins: [
    tanstackRouter({ target: 'react', autoCodeSplitting: true }),
    tailwindcss(),
    viteReact(),
  ],
  server: {
    port: 1420,
    strictPort: true,
    watch: { ignored: ['**/src-tauri/**'] },
  },
  build: {
    // WebView2 on current Windows is Chromium, so a modern target is safe.
    target: 'es2022',
  },
})
