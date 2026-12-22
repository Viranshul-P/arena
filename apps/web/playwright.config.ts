import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { defineConfig, devices } from '@playwright/test'

const PORT = 4173
const API_PORT = '8788'
// A fresh database for every run. Test workers inherit this variable, so they all see the same one.
process.env.ARENA_STATE ??= mkdtempSync(join(tmpdir(), 'arena-e2e-'))
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 60_000,
  expect: { timeout: 30_000 },
  forbidOnly: !!process.env.CI,
  use: { baseURL: `http://localhost:${PORT}` },
  // The production build, because that is what players get.
  webServer: [
    {
      command: `vite preview --port ${PORT} --strictPort`,
      port: PORT,
      reuseExistingServer: false,
      env: { ARENA_API: `http://127.0.0.1:${API_PORT}` },
    },
    {
      command: 'pnpm --filter @arena/api dev',
      url: `http://127.0.0.1:${API_PORT}/api/me`,
      reuseExistingServer: false,
      env: { ARENA_API_PORT: API_PORT },
    },
  ],
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'], grepInvert: /@phone/ },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }, grep: /@phone/ },
    // Hashes must match in every browser engine, not only Chrome's.
    { name: 'firefox', use: devices['Desktop Firefox'], grep: /@engine/ },
    { name: 'webkit', use: devices['Desktop Safari'], grep: /@engine/ },
  ],
})
