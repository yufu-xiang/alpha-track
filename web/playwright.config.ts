/**
 * 端到端測試:在真實瀏覽器裡跑正式建置(npm run build)的產出,
 * 透過 vite preview 以 GitHub Pages 相同的 base path(/alpha-track/)提供。
 * 資料是版控中的 web/public/data 快照,不連外部網路。
 */
import { defineConfig, devices } from '@playwright/test'

export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: 'http://localhost:4174/alpha-track/',
    trace: 'retain-on-failure',
  },
  projects: [
    { name: 'desktop', use: { ...devices['Desktop Chrome'] } },
    { name: 'mobile', use: { ...devices['Pixel 7'] } },
  ],
  webServer: {
    command: 'npx vite preview --port 4174 --strictPort',
    url: 'http://localhost:4174/alpha-track/',
    reuseExistingServer: !process.env.CI,
  },
})
