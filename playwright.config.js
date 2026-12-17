// Click-through ("smoke") tests: open each main screen in a real browser
// and fail if it crashes or comes up blank. See docs/SMOKE_TESTS.md.
//
// The app is built pointing at a fake Supabase address, and every request
// to it is answered from e2e/support/fakeData.js, so these tests never
// touch the live database and need no real login.
import { defineConfig, devices } from '@playwright/test';

const PORT = 4173;

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.e2e.js',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }]] : 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    // Let page.route() see every request (the push service worker would
    // otherwise hide some of them).
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `npm run build && npm run preview -- --port ${PORT} --strictPort`,
    url: `http://localhost:${PORT}`,
    reuseExistingServer: false,
    timeout: 180_000,
    env: {
      VITE_SUPABASE_URL: 'https://fake.supabase.test',
      VITE_SUPABASE_ANON_KEY: 'fake-anon-key-for-tests',
    },
  },
});
