import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The API runs next to Vite in development. One address for both means sign-in cookies just work.
const proxy = { '/api': process.env.ARENA_API ?? 'http://127.0.0.1:8787' }

export default defineConfig({
  server: { proxy },
  preview: { proxy },
  plugins: [react()],
  worker: { format: 'es' },
  // It finds its .wasm file next to itself, which only works if Vite does not move it.
  optimizeDeps: { exclude: ['@jitl/quickjs-wasmfile-release-sync'] },
  build: { chunkSizeWarningLimit: 8000 },
})
