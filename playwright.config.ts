import { randomBytes } from 'node:crypto'
import { defineConfig, devices } from '@playwright/test'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('.', import.meta.url))
const staging = process.env.UNIVERSE_TEST_STAGING === '1'

export default defineConfig({
  testDir: './tests/browser',
  outputDir: './ignored/playwright-results',
  fullyParallel: false,
  forbidOnly: staging || Boolean(process.env.CI),
  workers: 1,
  retries: 0,
  timeout: 45_000,
  reporter: [
    ['list'],
    ['html', { outputFolder: 'ignored/playwright-report', open: 'never' }]
  ],
  use: {
    baseURL: 'https://localhost:14321',
    ignoreHTTPSErrors: true,
    browserName: 'chromium',
    channel: 'chromium',
    userAgent: devices['Pixel 7'].userAgent,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    colorScheme: 'dark',
    reducedMotion: 'reduce',
    locale: 'ru-RU',
    timezoneId: 'Europe/Moscow',
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure'
  },
  webServer: [
    {
      command: 'bash scripts/visual-api.sh',
      env: { UNIVERSE_CHATGPT_CLIENT_SECRET: randomBytes(32).toString('hex') },
      cwd: root,
      url: 'http://127.0.0.1:18090/api/health',
      reuseExistingServer: false,
      timeout: 120_000
    },
    {
      command: staging
        ? 'bash tests/staging/edge.sh'
        : 'npm run dev:web -- --host 127.0.0.1 --port 14321',
      cwd: root,
      env: {
        UNIVERSE_API_URL: 'http://127.0.0.1:18090',
        UNIVERSE_WEB_TLS: root + 'ignored/playwright-api/dev'
      },
      ignoreHTTPSErrors: true,
      url: 'https://localhost:14321',
      reuseExistingServer: false,
      timeout: 120_000
    }
  ]
})
