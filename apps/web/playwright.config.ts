import { defineConfig, devices } from '@playwright/test'

const PORT = 4173
export default defineConfig({
  testDir: 'e2e',
  fullyParallel: true,
  workers: 4,
  timeout: 60_000,
  expect: { timeout: 30_000 },
  forbidOnly: !!process.env.CI,
  use: { baseURL: `http://localhost:${PORT}` },
  // The production build, because that is what players get.
  webServer: { command: `vite preview --port ${PORT} --strictPort`, port: PORT, reuseExistingServer: false },
  projects: [
    { name: 'chromium', use: devices['Desktop Chrome'], grepInvert: /@phone/ },
    { name: 'phone', use: { ...devices['Pixel 7'], viewport: { width: 360, height: 740 } }, grep: /@phone/ },
    // Hashes must match in every browser engine, not only Chrome's.
    { name: 'firefox', use: devices['Desktop Firefox'], grep: /@engine/ },
    { name: 'webkit', use: devices['Desktop Safari'], grep: /@engine/ },
  ],
})
