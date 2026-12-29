import { expect, test, type Browser, type Page } from '@playwright/test'
import postgres from 'postgres'

const adminUrl = process.env.TEST_DATABASE_URL
if (!adminUrl || !['localhost', '127.0.0.1'].includes(new URL(adminUrl).hostname)) {
  throw new Error('TEST_DATABASE_URL にはローカルDBだけを指定する（テストは状態を初期化する）')
}
const db = postgres(adminUrl, { max: 1 })
const API = '/api/pistes'

const piste = (page: Page, label: string) => page.getByRole('button', { name: new RegExp(`^${label}番、`) })
const expectCounts = async (page: Page, free: number, busy: number) => {
  await expect(page.getByTestId('count-free')).toHaveText(String(free))
  await expect(page.getByTestId('count-busy')).toHaveText(String(busy))
}
const openTwo = async (browser: Browser) => {
  const pages = await Promise.all([browser.newContext(), browser.newContext()].map(async (c) => (await c).newPage()))
  await Promise.all(pages.map((page) => page.goto('/')))
  await Promise.all(pages.map((page) => expectCounts(page, 22, 0)))
  return pages as [Page, Page]
}

test.beforeEach(async () => {
  await db`UPDATE pistes SET busy = false, revision = 0, updated = now()`
})
test.afterAll(() => db.end())

test('1 起動時は確認中、取得後は空き22。横スクロールなし。再読み込みで状態を保つ', async ({ page }) => {
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(`**${API}`, async (route) => {
    await gate
    await route.continue()
  })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.goto('/')
  await expect(page.getByText('確認中')).toHaveCount(22)
  await expect(page.getByTestId('count-free')).toHaveText('--')
  release()
  await expectCounts(page, 22, 0)
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBe(0)

  await piste(page, '07').click()
  await expectCounts(page, 21, 1)
  await page.reload()
  await expectCounts(page, 21, 1)
})

test('2・3 使用開始と解放が他の端末に反映される', async ({ browser }) => {
  const [a, b] = await openTwo(browser)
  await piste(a, '07').click()
  await expect(a.getByRole('status')).toHaveText('07を使用中にしました')
  await expect(piste(a, '07')).toHaveAccessibleName(/^07番、使用中、\d\d:\d\d開始、押すと空きにします$/)
  await expectCounts(b, 21, 1)
  await expect(a.getByRole('status')).toBeEmpty()

  await b.getByRole('button', { name: '使用中', exact: true }).click()
  await piste(b, '07').click()
  await expect(b.getByText('使用中のピストはありません')).toBeVisible()
  await expectCounts(a, 22, 0)
  await expect(piste(a, '07')).toHaveAccessibleName('07番、空き、押すと使用中にします')
})

test('空きのみ表示中に使用中にすると一覧から消える', async ({ page }) => {
  await page.goto('/')
  await page.getByRole('button', { name: '空き', exact: true }).click()
  await piste(page, '07').click()
  await expect(piste(page, '07')).toHaveCount(0)
  await expectCounts(page, 21, 1)
})

test('4 同じ更新番号の同時送信は200と409が1件ずつ', async ({ request }) => {
  for (let revision = 0; revision < 10; revision++) {
    const data = { id: 7, busy: revision % 2 === 0, revision }
    const responses = await Promise.all([request.patch(API, { data }), request.patch(API, { data })])
    expect(responses.map((r) => r.status()).sort()).toEqual([200, 409])
    for (const response of responses) {
      expect((await response.json()).pistes[6]).toMatchObject({ busy: data.busy, revision: revision + 1 })
    }
  }
})

test('4 競合した端末に理由と最新状態が出る', async ({ browser }) => {
  const [a, b] = await openTwo(browser)
  await b.route(`**${API}`, (route) => (route.request().method() === 'GET' ? undefined : route.continue()))
  await piste(a, '07').click()
  await expectCounts(a, 21, 1)
  await piste(b, '07').click()
  await expect(b.getByRole('status')).toHaveText('07：他の人が変更しました。現在の状態を確認してください')
  await expectCounts(b, 21, 1)
})

test('5 遅れて届いた古い一覧で巻き戻らない', async ({ browser }) => {
  const [a, b] = await openTwo(browser)
  const old = await (await a.request.get(API)).text()
  let served = 0
  await a.route(`**${API}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    served++
    await route.fulfill({ contentType: 'application/json', body: old })
  })
  await Promise.all([piste(a, '07').click(), piste(b, '08').click()])
  await expect(piste(a, '07')).toHaveAccessibleName(/使用中/)
  const before = served
  await expect.poll(() => served, { timeout: 10_000 }).toBeGreaterThan(before + 1)
  await expect(piste(a, '07')).toHaveAccessibleName(/使用中/)
  await a.unroute(`**${API}`)
  await expectCounts(a, 20, 2)
  await expectCounts(b, 20, 2)
})

test('6 保存中の連打は1回だけ送信し、他の面は操作できる', async ({ page }) => {
  await page.goto('/')
  await expectCounts(page, 22, 0)
  const sent: number[] = []
  let release = () => {}
  const gate = new Promise<void>((resolve) => (release = resolve))
  await page.route(`**${API}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    const { id } = route.request().postDataJSON()
    sent.push(id)
    if (id === 7) await gate
    await route.continue()
  })
  await piste(page, '07').evaluate((button: HTMLElement) => {
    for (let i = 0; i < 5; i++) button.click()
  })
  await expect(piste(page, '07')).toContainText('更新中')
  await piste(page, '08').click()
  await expectCounts(page, 21, 1)
  release()
  await expectCounts(page, 20, 2)
  expect(sent).toEqual([7, 8])
})

test('7 通信遮断で警告と操作禁止、復旧で最新状態に戻る', async ({ browser }) => {
  const [a, b] = await openTwo(browser)
  await a.context().setOffline(true)
  await expect(a.getByText('古い情報です')).toBeVisible()
  await expectCounts(a, 22, 0)
  let sent = 0
  a.on('request', (request) => (sent += request.method() === 'PATCH' ? 1 : 0))
  await piste(a, '07').evaluate((button: HTMLElement) => button.click())
  await piste(b, '09').click()
  await expectCounts(b, 21, 1)
  await a.context().setOffline(false)
  await expectCounts(a, 21, 1)
  await expect(a.getByText('古い情報です')).toHaveCount(0)
  expect(sent).toBe(0)
})

test('7 保存されたのに応答が届かない場合、再送せず再取得する', async ({ page }) => {
  await page.goto('/')
  await expectCounts(page, 22, 0)
  let sent = 0
  await page.route(`**${API}`, async (route) => {
    if (route.request().method() !== 'PATCH') return route.continue()
    sent++
    await route.fetch() // サーバーには保存し、応答だけ失わせる
    await route.abort()
  })
  await piste(page, '07').click()
  await expect(page.getByRole('status')).toContainText('保存できたか確認できません')
  await expectCounts(page, 21, 1)
  await expect(page.getByText('古い情報です')).toHaveCount(0)
  expect(sent).toBe(1)
  expect((await db`SELECT revision FROM pistes WHERE id = 7`)[0]?.revision).toBe(1)
})

test('7 取得は8秒でタイムアウトする', async ({ page }) => {
  await page.goto('/')
  await expectCounts(page, 22, 0)
  await page.route(`**${API}`, () => {})
  await expect(page.getByText('古い情報です')).toBeVisible({ timeout: 13_000 })
})

test('8 非表示の間は取得せず、再表示で即時取得する', async ({ page }) => {
  await page.goto('/')
  await expectCounts(page, 22, 0)
  let gets = 0
  page.on('request', (request) => (gets += request.url().endsWith(API) ? 1 : 0))
  const setVisibility = (state: string) =>
    page.evaluate((value) => {
      Object.defineProperty(document, 'visibilityState', { value, configurable: true })
      document.dispatchEvent(new Event('visibilitychange'))
    }, state)
  await setVisibility('hidden')
  gets = 0
  await page.waitForTimeout(4_000)
  expect(gets).toBe(0)
  await setVisibility('visible')
  await expect.poll(() => gets, { timeout: 1_000 }).toBe(1)
})

test('9 不正な送信は400で、データは変わらない', async ({ request }) => {
  const before = await (await request.get(API)).text()
  for (const data of [
    { id: 0, busy: true, revision: 0 },
    { id: 23, busy: true, revision: 0 },
    { id: 7, busy: 'true', revision: 0 },
    { id: 7, busy: true, revision: 'x' },
    { id: 7, busy: true },
  ]) {
    expect((await request.patch(API, { data })).status()).toBe(400)
  }
  const broken = await request.patch(API, { data: Buffer.from('{'), headers: { 'Content-Type': 'application/json' } })
  expect(broken.status()).toBe(400)
  const response = await request.get(API)
  expect(response.headers()['cache-control']).toBe('no-store')
  expect(await response.text()).toBe(before)
})
