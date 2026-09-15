import { defineConfig } from '@playwright/test';
const port=Number(process.env.LOOKWECHAT_E2E_PORT)||1421;
export default defineConfig({
  testDir: './tests/e2e', timeout: 30000, workers: 1,
  use: { baseURL: `http://127.0.0.1:${port}`, viewport: { width: 1440, height: 960 }, headless: true },
  webServer: { command: `npm run dev -- --port ${port}`, url: `http://127.0.0.1:${port}`, reuseExistingServer: true, timeout: 60000 },
});
