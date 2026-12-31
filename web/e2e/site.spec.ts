import { expect, test } from '@playwright/test'

/** 頁面不得出現整頁水平捲動(表格與圖表容器內的橫向捲動不算)。 */
async function expectNoPageOverflow(page: import('@playwright/test').Page) {
  const overflow = await page.evaluate(() =>
    document.documentElement.scrollWidth - document.documentElement.clientWidth)
  expect(overflow).toBeLessThanOrEqual(1)
}

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (err) => { throw err })
})

test('排行榜:載入、切換指數投資檢視、深連結重新整理', async ({ page }) => {
  await page.goto('#/')
  await expect(page.getByRole('heading', { name: 'ETF Rankings' })).toBeVisible()
  await page.getByRole('button', { name: '指數投資' }).click()
  // 資料快照若還沒有 benchmark_id(舊版),必須明說暫不可用,而不是一張空表。
  const ready = await page.evaluate(async () => {
    const r = await fetch('data/rankings.json').then((x) => x.json())
    return r.etfs.some((e: Record<string, unknown>) => 'benchmark_id' in e)
  })
  if (ready) {
    await expect(page.getByText(/這是篩選,不是推薦/)).toBeVisible()
    const table = page.getByRole('table')
    await expect(table.getByRole('link', { name: '0050', exact: true })).toBeVisible()
    await expect(table.getByRole('link', { name: '0056', exact: true })).toHaveCount(0)
    if (test.info().project.name === 'desktop') {
      await expect(table.getByRole('columnheader', { name: /年度總費用率/ })).toBeVisible()
    } else {
      // 手機版表格只顯示排序中的欄位;費用率在快速預覽裡。
      await table.getByRole('button', { name: /快速預覽 0050/ }).click()
      await expect(page.getByText('年度總費用率').first()).toBeVisible()
    }
  } else {
    await expect(page.getByText(/指數投資檢視暫不可用/)).toBeVisible()
  }
  await expectNoPageOverflow(page)

  await page.goto('#/tools/backtest')
  await page.reload()
  await expect(page.getByRole('heading', { name: '投資組合回測' })).toBeVisible()
})

test('個股頁:滾動報酬、同指數、資料品質', async ({ page }) => {
  await page.goto('#/etf/0050')
  await expect(page.getByRole('heading', { name: /0050/ }).first()).toBeVisible()
  await expect(page.getByRole('heading', { name: /滾動報酬/ })).toBeVisible()
  await expect(page.getByRole('link', { name: '006208' })).toBeVisible()
  await expect(page.getByRole('heading', { name: '資料來源與品質' })).toBeVisible()
  await expectNoPageOverflow(page)
})

test('投資組合回測:預設設定可跑出結果', async ({ page }) => {
  await page.goto('#/tools/backtest')
  await page.getByRole('button', { name: '開始回測' }).click()
  const results = page.getByRole('region', { name: '回測結果' })
  await expect(results.getByText('期末總資產')).toBeVisible()
  await expect(results.getByRole('columnheader', { name: '基準' })).toBeVisible()
  await expectNoPageOverflow(page)
})

test('我的組合:新增存入與買進後出現績效,重新整理後仍保留', async ({ page }) => {
  await page.goto('#/portfolio')
  const form = page.locator('#new-transaction')
  await form.getByLabel('類型').selectOption('deposit')
  await form.getByLabel('日期').fill('2024-01-02')
  await form.getByLabel('金額').fill('200000')
  await form.getByRole('button', { name: '新增' }).click()
  await form.getByLabel('類型').selectOption('buy')
  await form.getByLabel('代號').fill('0050')
  await form.getByLabel('日期').fill('2024-01-02')
  await form.getByLabel('股數').fill('1000')
  await form.getByLabel('價格').fill('33')
  await form.getByRole('button', { name: '新增' }).click()
  await expect(page.getByRole('heading', { name: '投資績效' })).toBeVisible()
  await expect(page.getByText(/現金帳模式/)).toBeVisible()
  await page.reload()
  await expect(page.getByText(/現金帳模式/)).toBeVisible()
  await expectNoPageOverflow(page)
})

test('理財工具:新工具都能開啟且不溢出', async ({ page }) => {
  for (const [id, title] of [['stress', '歷史壓力測試'], ['cost', '長期投資成本比較'],
    ['global', '全球 ETF(多幣別)'], ['same-index', '同指數 ETF 比較']]) {
    await page.goto(`#/tools/${id}`)
    await expect(page.getByRole('heading', { name: title })).toBeVisible()
    await expectNoPageOverflow(page)
  }
})

test('深色模式:背景跟隨系統設定', async ({ page }) => {
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.goto('#/tools/backtest')
  const bg = await page.evaluate(() => getComputedStyle(document.body).backgroundColor)
  const [r, g, b] = bg.match(/\d+/g)!.map(Number)
  expect((r! + g! + b!) / 3).toBeLessThan(60)
})

test('資產配置曝險:0050 50% + 現金 50% → 股票市場曝險 50%', async ({ page }) => {
  await page.goto('#/tools/exposure')
  const card = page.locator('.market-exposure__headline')
  await expect(card).toContainText('50.0%')
  await expectNoPageOverflow(page)
})
