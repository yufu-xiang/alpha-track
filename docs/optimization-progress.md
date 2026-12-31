# Alpha Track 網站優化進度

對應《Alpha Track 網站優化計劃書》(2026-12-31)。狀態:Done / Partial / Blocked / Not started。
每一階段獨立交付;測試與 build 指令的結果都是實際執行的輸出,未執行的不列為通過。

## 已檢查的架構

| 項目 | 實際情況 |
|---|---|
| 資料管線 | `pipeline/`(Python 3.12、SQLite)。每日 `daily.yml` 執行 `update` → 匯出 `web/public/data/*.json` → commit → 部署 |
| 價格來源 | FinMind 原始日價 + 配息 + 官方分割紀錄,於匯出時自行還原(`pipeline/src/alpha_track/adjust.py`);尚未遷移的代號沿用舊的 Yahoo 還原價(`price_sources` 表區分) |
| 前端 | `web/`(React 18 + Vite + TypeScript、recharts、TanStack Table)。hash 路由(`lib/route.ts`),GitHub Pages 靜態部署,base path `/alpha-track/` |
| 狀態與持久化 | localStorage:交易帳本 `alpha-track:portfolio`(`lib/portfolioStore.ts`,匯出格式 version 2/3)、自選、比較、偏好、篩選組合 |
| 既有計算 | `lib/xirr.ts`(XIRR,365 日)、`lib/portfolio.ts`(移動平均成本、再平衡)、`lib/invest.ts`、`lib/retirement.ts`、`lib/correlation.ts`、`lib/overlap.ts` 等 |
| 測試 | pipeline:`uv run --project pipeline pytest`(覆蓋率門檻 85%);web:`npm test`、`npm run typecheck`、`npm run build`、`npm run validate:data` |
| lint | 專案沒有設定 lint 工具(pipeline 與 web 皆無),以 typecheck 與測試為準 |

## 進度總表

| 任務 | 狀態 | 實作檔案 | 測試與驗收 | 限制/待確認 |
|---|---|---|---|---|
| DATA-01 | Done | `pipeline/.../quality.py`、`adjust.py`、`cli.py`(匯出)、`web/src/lib/quality.ts`、`lib/analytics.ts`、`components/DataQualityPanel.tsx`、`RankingTable.tsx` | 見下方 Phase 0 | 見下方 |
| BT-01 | Not started | — | — | — |
| ROLL-01 | Not started | — | — | — |
| IDX-01 | Not started | — | — | — |
| PERF-01 | Not started | — | — | — |
| EXP-01 | Not started | — | — | — |
| PLAN-01 | Not started | — | — | — |
| DISC-01 | Not started | — | — | — |
| GLOBAL-01 | Not started | — | — | — |
| STRESS-01 | Not started | — | — | — |
| COST-01 | Not started | — | — | — |

## Phase 0 — DATA-01 資料品質與正確性

### 盤點結果

| 資料 | 來源 | 已做的調整 |
|---|---|---|
| 原始收盤價(歷史) | FinMind `TaiwanStockPrice` | 無;略過無成交的零價列 |
| 原始收盤價(每日) | TWSE `STOCK_DAY_ALL`、TPEx `tpex_mainboard_quotes` | 無 |
| 還原價 | 本站計算 | 除息:前價 × (P − D)/P;分割:前價 × 官方倍率 |
| 配息 | FinMind `TaiwanStockDividend`、TWSE `TWT49U`、TPEx `tpex_exright_daily` | 只取現金股利 |
| 分割/反分割 | FinMind `TaiwanStockSplitPrice`(全市場) | 倍率貼近整數 2% 內取整數 |
| 淨值/折溢價 | TWSE MIS 收盤後快照(逐日累積,無歷史) | 無 |
| 大盤基準 | TWSE 加權報酬指數(2003 起) | 無 |
| 掛牌日 | TWSE ETF 清單、櫃買 ETF 專區 | 無 |

### 00662 異常候選的查核

排行榜曾顯示 00662 一年報酬 −77.03%。查核結果:**確認為資料錯誤**。證交所公告 00662
於 2026-11-17 以 117.8 → 23.56 進行 1:5 分割,舊資料未還原。已由 2026-12-31 的價格來源
遷移修正(線上現為 +14.86%,最大回撤 −30.3%)。同批確認並修正:0053(2026-12-08 分割)、
00685L(2026-07-07)、00631L(2026-03-31)、0052、00632R、00663L、00673R、00674R、
00676R、00706L、00715L。

### 已完成

- [x] 資料品質檢查:重複/亂序、非正價格、歷史晚於掛牌日、資料延遲、單日大幅變動、
  疑似未還原分割、近一年缺價交易日(`quality.py`)。
- [x] 異常分級:info / warning / critical。只有「跳空倍率貼合整數分割比且新價位持續」
  才是 critical;其餘一律標為待確認候選,不視為錯誤。
- [x] critical(`status: excluded`)的標的:排行榜不給名次、排序視同資料不足;個股頁明示
  數字不可信並說明原因。
- [x] metadata:來源、還原方式、幣別、報酬口徑、首筆/最新價格日、掛牌日、品質狀態
  (`rankings.json` 與 `etf/*.json` 的 `quality`)。
- [x] 全站報告 `data/quality.json`(狀態與旗標計數、非 ok 清單),每日 pipeline 產出;
  critical 與歷史缺口同時進入健康狀態列。
- [x] 共用計算基準 `web/src/lib/analytics.ts`,定義與 `pipeline/metrics` 一致。
- [x] 「近 N 日」文案核對:折溢價圖原標「近 60 個交易日」,實際畫的是自 2026-08-26
  起的全部累積 → 改為顯示實際起訖與筆數;統計卡改為「近 {實際樣本數} 個交易日」;
  流動性「近月」改為「近 20 個交易日」(與 pipeline `LIQUIDITY_WINDOW_DAYS` 一致)。
- [x] 指標詞典新增「資料品質狀態」,「含息總報酬」改寫為本站實際的還原算法。

### 計算基準(全站共用)

| 指標 | 定義 | 實作 |
|---|---|---|
| 含息總報酬 | 期末還原價 ÷ 期初還原價 − 1 | `metrics/returns.py`、`analytics.totalReturn` |
| CAGR | (1+R)^(365.25/日曆日數) − 1;僅一年以上期間顯示 | `metrics/returns.py`、`analytics.cagr` |
| 最大回撤 | 與此前最高點相比的最深跌幅(≤ 0) | `metrics/risk.py`、`analytics.drawdown` |
| 年化波動 | 日報酬樣本標準差 × √252(月資料 × √12) | `metrics/risk.py`、`analytics.annualizedVolatility` |
| 期間起點 | 日曆日回推,取當天或之前最近的交易日 | `periods.py` |
| 對齊 | 多序列只取共同日期,不補值、不把缺值當 0% | `analytics.alignByDate` |
| XIRR | 年數以 365 日計(Excel 慣例) | `lib/xirr.ts` |
| 外匯 | 目前全站皆為新台幣標的,無匯率換算(見 GLOBAL-01) | — |

### 驗收證據

- 人工 fixture:4:1 分割、經濟價值不變 → 總報酬 0%、最大回撤 0%、品質 ok
  (`pipeline/tests/test_quality.py::test_a_4_to_1_split_with_unchanged_value_is_not_a_75_percent_loss`)。
- 人工 fixture:除息後總報酬不重複加計股息
  (`test_dividends_are_not_counted_twice_in_total_return`)。
- 未還原分割 → critical、excluded;真實大漲後回落 → 只是 warning
  (`test_unadjusted_split_is_critical_and_excludes_the_etf`、`test_a_real_large_move_that_reverts_is_only_a_candidate`)。
- 前端:excluded 標的顯示數字但不給名次、不因 +999% 排第一
  (`RankingTable.test.tsx` 「資料品質」)。
- 真實資料(12 檔端到端):00715L 的 2020-03-09 −41.4%、2020-03-20 +52.0%、
  2020-04-22 −35.9%、2026-03-09 +62.3% 皆標為 warning 候選(油價崩盤期間的真實行情),
  無任何 critical。

### 已知限制

- 「單日大幅變動」只是候選,沒有自動比對發行商公告;需要人工確認時以 `quality.json` 為清單。
- 10 檔上市 ETF(006205、00625K、00636(K)、00643(K)、00657(K)、00668(K))
  不在 TWSE ETF 清單上,掛牌日仍為空白,因此無法檢查歷史缺口。
- 淨值只有逐日累積的預估淨值,沒有正式結算淨值歷史。
