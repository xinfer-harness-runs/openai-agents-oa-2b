import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60000,
  workers: 2,
  use: {
    launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] },
    baseURL: 'http://127.0.0.1:3197',
    viewport: { width: 1280, height: 720 },
  },
  webServer: {
    command: 'pnpm start:cluster',
    url: 'http://127.0.0.1:3197/health',
    env: { TEST_MODE: '1', PORT: '3197', BUILD_LABEL: 'OA-2' },
  },
})
