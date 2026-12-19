import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: './tests',
  testMatch: '**/*.spec.ts',
  use: {
    ...devices['Desktop Chrome'],
    channel: process.env.PLAYWRIGHT_CHANNEL || undefined,
    baseURL: 'http://127.0.0.1:3015',
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'npm run dev -- --hostname 127.0.0.1 --port 3015',
    url: 'http://127.0.0.1:3015',
    env: {
      SCHOOLLANE_BROWSER_TEST: '1',
      NEXT_PUBLIC_SUPABASE_URL: process.env.SCHOOLLANE_AUTH_TEST === '1' ? 'https://auth-test.invalid' : '',
      NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: process.env.SCHOOLLANE_AUTH_TEST === '1' ? 'local-browser-test-key' : '',
    },
    timeout: 120000,
    reuseExistingServer: false,
  },
});
