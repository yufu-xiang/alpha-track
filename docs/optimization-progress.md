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
| BT-01 | Done | `web/src/lib/backtest.ts`、`backtestData.ts`、`backtestStore.ts`、`components/tools/Backtest.tsx`、`SeriesChart.tsx` | 見下方 Phase 1 | 月度回測;零股;現金不計息 |
| ROLL-01 | Done | `web/src/lib/rolling.ts`、`components/RollingReturns.tsx` | 見下方 Phase 1 | 基準僅台股大盤(適用標的) |
| IDX-01 | Partial | `pipeline/.../indexes.py`、`web/src/lib/tracking.ts`、`components/SameIndex.tsx`、`tools/SameIndexTool.tsx` | 見下方 Phase 1 | **Blocked:** 無合法可用的目標指數總報酬歷史,TD/TE 不提供 |
| PERF-01 | Done | `web/src/lib/performance.ts`、`portfolio.ts`(存入/提領類型)、`components/PerformancePanel.tsx`、`TransactionForm.tsx` | 見下方 Phase 2 | 舊帳本無存提款時為估算模式 |
| EXP-01 | Partial | `web/src/lib/exposure.ts`、`components/ExposurePanel.tsx` | 見下方 Phase 2 | 只有前十大;無成分股層級的國家/產業資料 |
| PLAN-01 | Done | `web/src/lib/plan.ts`、`csvImport.ts`、`components/PlanPanel.tsx`、`CsvImportPanel.tsx` | 見下方 Phase 2 | 券商檔以欄名對應,未逐家驗證 |
| DISC-01 | Done | `web/src/lib/discipline.ts`、`components/DisciplinePanel.tsx` | 見下方 Phase 2 | 僅站內提醒,無推播 |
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

### 上線後的查核(2026-12-31)

全部 377 檔遷移完成後,線上 `quality.json`:ok 366、warning 10、excluded 1。
唯一的 excluded 是 00887,查證後確認為**誤判**:2024-10 中國刺激政策行情期間
00887 溢價泡沫(10/7 收 38.83),10/14 溢價崩解單日 −51%,倍率 2.04 且新價位持續,
符合分割特徵,但證交所沒有任何分割紀錄、成交量為真實交易。已修正規則:
已依官方紀錄還原的序列,跳空附近沒有官方分割紀錄時只列為 warning
(`test_a_split_like_crash_without_an_official_split_is_only_a_warning`)。
其餘 warning 皆為冷門標的無成交日或 2020 年油價崩盤期間的真實行情。

## Phase 1 — 核心指數研究與投資回測

### BT-01 多 ETF 投資組合回測 — Done

入口:理財工具 →「投資組合回測」(`#/tools/backtest`)。

- 2–10 檔 ETF + 現金部位;配置合計必須 100%,不自動調整。
- 初始本金、每月投入(自第二個月起)、起訖月份、再平衡(不/每月/每季/每半年/每年)、
  投入規則(依目標配置/新資金優先補足低配)、配息(再投入/保留現金)、手續費率、
  最低手續費、賣出交易稅。
- A/B 兩組策略並排,強制使用相同的現金流與共同資料區間。
- 輸出:期末資產、累積投入、淨獲利、TWR 累積與年化、XIRR、最大回撤、年化波動、夏普值、
  手續費、交易稅、領取配息、期末現金;資產 vs 投入、標準化 TWR、回撤三張圖;
  每月配置與交易明細;每月資產與交易明細 CSV(防公式注入)。
- 設定以 `alpha-track:backtests`(version 1)保存,與交易帳本分開。
- 品質狀態 excluded 的 ETF 不可選用;保留現金模式下配息尺度不確定的筆數會揭露。

計算假設:月底收盤成交;每月順序為配息入帳 → 外部投入 → 交易;再平衡先賣後買;
再投入模式以還原價計價(持有「還原單位」);只計交易手續費與交易稅,不重複扣內扣費用;
允許零股;現金不計息;整月缺價拒絕回測;不以指數回填未成立的 ETF。

驗收(`web/src/lib/backtest.test.ts`,皆通過):
- 單一 ETF、零投入、零費用 → 等於同口徑還原價總報酬。
- 50/50、一檔 +10%、一檔持平、不再平衡 → 總報酬 5%、權重 55/105 與 50/105。
- 再平衡後權重回到目標;有費用時誤差 < 0.2 個百分點;費用與稅等於交易明細加總。
- 價格不動、每月投入 → TWR 0%、淨獲利 0、最大回撤 0(投入不算獲利)。
- 一年平穩上漲 10% → XIRR 與 TWR 年化皆約 10%。
- 頁面測試(`components/phase1.test.tsx`):兩策略並排、合計非 100% 拒算、
  excluded 拒用、設定可存可載。

### ROLL-01 滾動報酬 — Done

個股頁新增「滾動報酬」:1/3/5/10/15 年切換;月底取樣、每月一個起點;
最佳/最差(附起點)、中位數、第 10–90 百分位、歷史正報酬比例、窗口數;
滾動年化報酬曲線(適用者疊加臺灣加權報酬指數同窗口)與分布直方圖;
揭露重疊窗口不獨立、正報酬比例非未來機率、資料起點晚於掛牌日的情況。

驗收(`web/src/lib/rolling.test.ts`):恆定報酬各窗口一致;不足一個窗口時樣本數 0
(不是 0%);起訖日期可人工核對;基準窗口以相同起訖月份對齊。

### IDX-01 指數追蹤品質與同指數比較 — Partial

- pipeline 輸出 `indexes.json`:標準化 benchmark id(正規化指數名稱 + 槓桿/反向屬性)、
  兩檔以上的同指數分組,附費用率(年度)、規模、近 20 日日均成交額、折溢價、
  一/三/五/十年報酬、殖利率、掛牌日、資料起點、品質狀態。
- 判定規則:名稱正規化後完全相同(只處理空白、全半形、臺/台);排除主動式(A/D 結尾,
  清單上是績效參考指數);槓桿/反向屬性必須相同。實測 0050 與 006208 同組,
  00994A(主動)不納入;00631L(正 2)與 00632R(反 1)不同組。
- 個股頁「同指數 ETF 與追蹤品質」;理財工具「同指數 ETF 比較」列出全部分組。
- 台股大盤比較維持原樣,標示為「相對台股大盤」,不當成追蹤差異。
- `web/src/lib/tracking.ts`:TD/TE 計算,口徑不同時不計算;驗收:完全一致 → 0/0;
  每期固定落後 → TE 0、TD 非 0。

**Blocked:** 目標指數的總報酬歷史沒有免費且可合法再散布的來源(指數公司授權),
正式結算淨值也沒有歷史。TD/TE 因此在網站上顯示「不提供」並說明原因,
不以台股大盤或價格指數替代。可選方案:取得指數公司資料授權、或自行逐日累積
投信公告的淨值後改以 NAV 計算(需數月累積)。

## Phase 2 — 個人組合管理與投資紀律

所有新功能都在「我的組合」頁。資料一律留在本機 localStorage,與模擬回測的鍵分開:
帳本 `alpha-track:portfolio`(不變)、計畫 `alpha-track:plans`、紀律 `alpha-track:discipline`、
回測 `alpha-track:backtests`,皆帶 `version: 1`。完整備份(version 3)新增選填的
`plans`、`discipline`、`backtests`,舊備份照常匯入;沒有清除或改寫任何既有資料。

### PERF-01 個人投資績效 — Done

- 交易類型新增「存入現金/提領現金」(外部現金流)。code 固定為 CASH、price 存金額;
  既有的買進、賣出、配息、分割語意與持股計算都沒有改變(`portfolio.test.ts` 新增回歸測試)。
- 現金帳模式(有存提款):外部現金流只有存提款;總資產 = 持股市值 + 現金。
  估算模式(舊帳本):買進視為投入、賣出與配息視為提領,畫面明示。
- 以各檔分割還原收盤價 × 使用者記錄的分割倍率重建歷史市值;TWR 在每個外部現金流日
  以當日收盤切段鏈結;XIRR 用存提款日期與期末總資產求解,無解時顯示「無法求解」。
- 輸出:總資產、累積淨投入、投資損益、現金、TWR 累積/年化、XIRR、最大回撤、已實現損益、
  累積配息、交易成本、年度 TWR;資產 vs 淨投入與標準化績效圖;同現金流投入所選基準 ETF
  的期末資產/XIRR/TWR 比較。現金曾為負數時提示可能漏記存入。

驗收(`lib/performance.test.ts`):投入 100、一年後 110 → XIRR 與 TWR ≈ 10%;
無報酬期間存入 50 → 資產增加、TWR 不變;賣出未提領與配息進現金不是外部現金流;
分割不改變價值;手續費與交易稅降低資產;舊備份與新類型皆可匯入匯出。

### EXP-01 投資組合穿透式分析 — Partial

- 依目前持倉或目標配置,合併各 ETF 公會月報前十大:有效比重 = Σ(ETF 比重 × 成分股比重),
  只以證券代號合併;已知/未知比重(合計 100%)、無成分股資料的 ETF 清單、各檔資料月份。
- 合併後前十大持股與來源、使用者自訂門檻的單一持股提示、ETF 之間前十大重疊
  (共同成分股較小權重合計)、地區與分類分布(標示為 ETF 層級)。

驗收(`lib/exposure.test.ts`):50/50、某股在 A/B 占 40%/20% → 30%;已知 + 未知 = 100%;
缺成分股時不產生假持股;權重不明的成分股不當 0。

**限制:** 只有前十大;成分股資料沒有國家、產業與 ISIN 欄位,因此國家/產業只能用 ETF 層級
呈現;債券、期貨型無法穿透;幣別曝險不做結論。補足需要完整持股與證券主檔來源。

### PLAN-01 定期投資計畫 — Done

- 計畫:名稱、每月投入、起始月份、每月投入日、選填目標金額/日期、各 ETF 目標比重;可多個。
- 每月計畫 vs 實際淨投入(現金帳模式 = 存入 − 提領;估算模式 = 買進 − 賣出,並標示)、
  完成率、未完成額、今年合計、最近 24 個月紀錄。
- 本月投入試算(依計畫配置或優先補足低配;整股或零股;含手續費),確認後才以今日寫入買進。
- CSV 匯入:中英文欄名、民國年、千分位、BOM;逐列驗證並說明錯誤;與帳本或檔案內相同的列
  標為疑似重複並預設不匯入;可下載範本。

驗收:計畫 20,000、實際存入 15,000 → 75%;修改計畫不改動交易;CSV 重複列不靜默重複計入。

### DISC-01 投資紀律與再平衡提醒 — Done

- 設定:絕對偏離門檻(百分點)與相對偏離門檻(%)分開、單一 ETF 上限、定期檢視週期。
- 站內提醒:配置偏離、單一 ETF 過度集中、計畫投入不足(過了投入日才提醒)、定期檢視到期;
  以「種類 + 標的 + 月份」去重,可標記已讀/完成或 7 天後再提醒。日期以 Asia/Taipei 判斷。
- 再平衡預覽:只用新資金與現金補足低配(不賣出)或完整再平衡;整股、手續費與交易稅估算、
  操作前後權重;不下單。

驗收:目標 60%、實際 67%、絕對門檻 5 個百分點 → 顯示 +7.0 個百分點;提醒文案不含交易指令;
UTC 12/31 18:00 判定為台北 1/1。

「ETF 費用/目標指數變更」提醒需要可靠的歷史變更紀錄,目前只有最新年度費用率,未實作。

