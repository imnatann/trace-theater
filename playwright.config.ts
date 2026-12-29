import { defineConfig } from '@playwright/test'

export default defineConfig({
  testMatch: '**/*.spec.ts',
  use: {
    baseURL: process.env.TRACE_URL ?? 'http://127.0.0.1:4318',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: process.env.TRACE_URL
    ? undefined
    : {
        command: 'npm run preview -- --host 127.0.0.1 --port 4318 --strictPort',
        url: 'http://127.0.0.1:4318',
      },
})
