import { defineConfig, devices } from '@playwright/test'

// TEST_DATABASE_URL: ローカルDBの管理者接続（状態の初期化用）
// DATABASE_URL: アプリが使う piste_app の接続
const port = 3100

export default defineConfig({
  testDir: './e2e',
  workers: 1, // 1つの表を共有するため並列にしない
  use: { ...devices['Pixel 7'], baseURL: `http://127.0.0.1:${port}`, trace: 'retain-on-failure' },
  webServer: { command: `npm run start -- -p ${port}`, url: `http://127.0.0.1:${port}`, reuseExistingServer: false },
})
