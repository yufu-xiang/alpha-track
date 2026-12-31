# 資料源實測記錄

> 本文件記錄實際呼叫結果,是 pipeline adapter 的欄位映射依據。
> 最後驗證日期:2026-08-26(ETF 淨值端點;其餘為 2026-08-21)
> 產生方式:`python scripts/survey_sources.py`(所有 `CANDIDATES` 內的端點皆可由此腳本重跑覆核;
> 唯一例外是 TWSE MIS 的 ETF 淨值揭露頁面,該項以瀏覽器載入頁面並追蹤 Network 請求驗證,
> 不是 httpx 呼叫、也不在 `CANDIDATES` 中,已在「不可用端點」表內明確標註),
> 原始回應存於 `pipeline/tests/fixtures/*.json`。

## 可用端點

### TWSE OpenAPI — 上市個股(含 ETF)每日收盤行情
- URL: `https://openapi.twse.com.tw/v1/exchangeReport/STOCK_DAY_ALL`
- 方法: GET,無需金鑰
- 回應結構: `list[dict]`(實測 1376 筆,涵蓋當日所有上市證券,含 ETF,例如 `00400A` 主動國泰動能高息)
- Fixture: `pipeline/tests/fixtures/twse_stock_day_all.json`
- 欄位:
  | 欄位名 | 型別 | 範例值 | 對應 |
  |---|---|---|---|
  | Date | str | `"1150820"` | 民國年 YYYMMDD,無分隔符(115+08+20 = 2026-08-20) |
  | Code | str | `"0050"` | 證券代號 |
  | Name | str | `"元大台灣50"` | 證券簡稱 |
  | TradeVolume | str | `"25835565"` | 成交股數,純數字字串,**無千分位逗號** |
  | TradeValue | str | `"376454269"` | 成交金額,純數字字串 |
  | OpeningPrice / HighestPrice / LowestPrice / ClosingPrice | str | `"14.66"` | 純數字字串,可直接 `float()` |
  | Change | str | `"0.1500"` / `"-0.4300"` | **有負號但無正號**(實測:00400A 收盤跌破開盤,Change 仍為正,因 Change 是相對「前一交易日收盤」而非當日開盤;另有 303 筆負值樣本確認負號存在,如 0055 `Change="-0.4300"`) |
  | Transaction | str | `"5278"` | 成交筆數 |
- 注意事項:
  - 此端點**只回傳當天(最新交易日)全市場快照**,不支援日期參數,無法用來一次性回補歷史 —— 只適合「每日增量」抓取,歷史回補需另尋來源(見下方 Yahoo / FinMind)。
  - 本次抽查的單日樣本中**沒有出現** `"--"` 或空字串這類無成交表示法,故本文件**不確認**這類端點是否有無成交的特殊標記,留待後續遇到實際案例時補充,不可假設一定是 `"--"`。
  - **2026-08-23 補充(Task 9 實作時發現):** 同一天的 TPEx `tpex_mainboard_quotes` fixture 中確實有無成交的列,標記是 **`"----"`(四個連字號)**,`Change` 欄則是 `"---"`(三個),1011 筆中有 21 筆。TWSE 這份 fixture 仍未出現任何無成交列,所以 TWSE 的標記形式**依然未經證實**。adapter 的 `to_float` 因此不逐一列舉標記,而是把「整串都是連字號」一律視為缺值(ledger R23)。
  - 沒有分頁參數;此端點在單一 payload 內回傳所有上市證券(1376 筆)。

### TWSE OpenAPI — 每日收盤行情大盤統計(含各類指數,不含報酬指數)
- URL: `https://openapi.twse.com.tw/v1/exchangeReport/MI_INDEX`
- 方法: GET,無需金鑰
- 回應結構: `list[dict]`(273 筆,當日快照,涵蓋「發行量加權股價指數」「寶島股價指數」等,**不含報酬指數**)
- Fixture: `pipeline/tests/fixtures/twse_mi_index.json`
- 欄位(中文鍵名):`日期`、`指數`、`收盤指數`、`漲跌`(`"+"`/`"-"` 符號欄,與數字分開)、`漲跌點數`、`漲跌百分比`、`特殊處理註記`
- 注意事項:此端點的用途是核對「發行量加權股價指數」(不含息),**不能誤用為加權報酬指數**;兩者名稱只差兩字,容易混淆。

### TWSE OpenAPI — 加權報酬指數(含息,近期滾動)
- URL: `https://openapi.twse.com.tw/v1/indicesReport/MFI94U`
- 方法: GET,無需金鑰,**無日期參數**
- 回應結構: `list[dict]`,實測固定回傳 14 筆(2026-08-03 ~ 2026-08-20,即當月至今的交易日)
- Fixture: `pipeline/tests/fixtures/twse_taiex_total_return.json`
- 欄位:
  | 欄位名 | 型別 | 範例值 | 說明 |
  |---|---|---|---|
  | Date | str | `"1150820"` | 民國年 YYYMMDD 無分隔符,與 STOCK_DAY_ALL 同格式 |
  | TAIEXTotalReturnIndex | str | `"103710.33"` | 純數字字串,無千分位逗號 |
- 注意事項:**此 openapi 版本只回傳「當月至今」的滾動資料,不支援任何回溯查詢**,不能滿足十年期報酬計算所需的歷史深度。歷史資料需改用下方的 TWSE 舊站端點。

### TWSE 舊站(rwd)— 加權報酬指數歷史查詢(逐月)
- URL 樣式: `https://www.twse.com.tw/rwd/zh/TAIEX/MFI94U?date=YYYYMMDD&response=json`
  (`date` 參數可為當月任一天,西元年月日;回傳「該月」整月資料)
- 方法: GET,無需金鑰;經瀏覽器實測與 `www.twse.com.tw/indicesReport/MFI94U?...` 完全同義(同一伺服器兩個路徑別名)
- 回應結構: `dict`,`data` 為 `list[list[str, str]]`(**不是 list[dict]**,是二維陣列,需搭配 `fields` 手動對應欄位)
- Fixtures:
  - `pipeline/tests/fixtures/twse_taiex_total_return_legacy_2020.json`(`date=20200102`)
  - `pipeline/tests/fixtures/twse_taiex_total_return_legacy_earliest.json`(`date=20030101`,驗證最早可得月份)
  - `pipeline/tests/fixtures/twse_taiex_total_return_legacy_out_of_range.json`(`date=20021201`,驗證超出範圍時的錯誤回應)
- 欄位(`fields` 陣列給出,中文欄名):
  | 位置 | 欄位名 | 型別 | 範例值 | 注意事項 |
  |---|---|---|---|---|
  | data[i][0] | 日　期(注意:兩字間有全形空格) | str | `" 92/01/02"`(注意開頭可能有空格) | 民國年,斜線分隔,**與 openapi 版本的無分隔格式不同** |
  | data[i][1] | 發行量加權股價報酬指數 | str | `"4,524.92"` | **含千分位逗號**,需先 `.replace(",", "")` 再轉 float |
- 成功回應範例:`{"stat":"OK","title":"92年01月 發行量加權股價報酬指數","date":"20030101","fields":[...],"data":[[...]]}`
- 超出範圍回應範例(**已實測確認**):`{"stat":"查詢日期小於92年1月，請重新查詢!","total":0}`(HTTP 200,靠 `stat` 文字判斷失敗,不是靠 HTTP status code)
- 注意事項:**這是回補「加權報酬指數」十年期歷史唯一驗證可行的免費來源**,但一次呼叫只回傳一個月,回補十年需約 120 次呼叫(逐月),務必加入延遲與快取。

### TWSE 舊站(rwd)— ETF 靜態清單(上市日期、發行人、追蹤指數)
- URL: `https://www.twse.com.tw/rwd/zh/ETF/list`
- 方法: GET,無需金鑰
- 回應結構: `dict`,`data` 為 `list[list[str]]`,`fields` 給出欄名(共 232 筆,即目前所有上市 ETF)
- Fixture: `pipeline/tests/fixtures/twse_etf_list.json`
- 欄位(`fields`):`上市日期`(格式 `"2003.06.30"`,句點分隔**西元年**,與其他端點的民國年不同)、`證券代號`、`證券簡稱`、`發行人`、`標的指數`
- 注意事項:此端點**只有靜態基本資料,不含價格或淨值**,但對驗證「0050 上市日 = 2003-06-30」很關鍵(見下方歷史回溯深度判定)。

### TPEx OpenAPI — 上櫃股票(含 ETF)收盤行情 — 建議採用
- URL: `https://www.tpex.org.tw/openapi/v1/tpex_mainboard_quotes`
- 方法: GET,無需金鑰
- 回應結構: `list[dict]`,實測 1011 筆(當日全部上櫃證券,含 117 檔 ETF,如 `00679B` 元大美債20年)
- Fixture: `pipeline/tests/fixtures/tpex_mainboard_quotes.json`
- 欄位:
  | 欄位名 | 型別 | 範例值 | 說明 |
  |---|---|---|---|
  | Date | str | `"1150820"` | 民國年 YYYMMDD 無分隔符,同 TWSE openapi 格式 |
  | SecuritiesCompanyCode | str | `"00679B"` | 證券代號 |
  | CompanyName | str | `"元大美債20年"` | 證券簡稱 |
  | Close / Open / High / Low | str | `"26.36"` | 純數字字串 |
  | Change | str | `"+0.38"` | **有正負號**(與 TWSE STOCK_DAY_ALL 不同,TWSE 正值無符號、TPEx 正值有 `+`) |
  | TradingShares | str | `"24166000"` | 無千分位逗號 |
  | TransactionAmount / TransactionNumber | str | 見上 | |
  | LatestBidPrice | str | `"26.36"` | 最後買價(00679B 樣本) |
  | LatesAskPrice | str | `"26.37"` | 最後賣價;注意 `LatesAskPrice` 少一個 t,是官方原始拼字,非筆誤 |
  | Capitals | str | `"6251692000"` | 發行股數 |
  | NextLimitUp / NextLimitDown | str | `"9999.95"` / `"0.01"` | |
- 注意事項:
  - **TLS 陷阱(2026-08-23 實測)——`www.tpex.org.tw` 的憑證鏈不符 RFC 5280。**
    該站憑證缺少 Subject Key Identifier 擴充。Python 3.13+ / OpenSSL 3.5+ 的
    `ssl.create_default_context()` 預設開啟 `VERIFY_X509_STRICT`,會直接以
    `certificate verify failed: Missing Subject Key Identifier` 拒絕連線 ——
    **與 UA、限流、header 都無關**,換三種 User-Agent 結果相同。
    TWSE、Yahoo、FinMind 均無此問題。
    處置:`sources/base.py` 的 `ssl_context_for()` 只對這一個網域清掉
    `VERIFY_X509_STRICT`,**憑證鏈與主機名照常驗證**(`check_hostname=True`、
    `verify_mode=CERT_REQUIRED`)。放寬的是憑證「格式」要求,不是「真偽」驗證。
    網域清單逐一列舉、不做萬用比對;要放行新網域是改那份清單,不是改成
    `verify=False`。
  - 同樣是**當日快照**,無日期參數,無法回補歷史。
  - **無成交的列**以 `Close="----"`(四個連字號)、`Change="---"`(三個)表示,實測 1011 筆中有 21 筆(如 `2035` 唐榮、`2064` 晉椿)。adapter 必須略過而非寫入零價。
  - 實測本端點的 1011 筆中,代號以 `00` 開頭者共 **117 筆**,即上櫃 ETF;同日 TWSE `STOCK_DAY_ALL` 為 233 筆。兩者相加 350 檔,**少接上櫃這一路等於漏掉三分之一的標的**,且漏掉的幾乎全是債券型(規格 §3.2 的「結尾 B」分類)。

### TPEx — ETF 專區清單(上櫃 ETF 掛牌日的唯一來源)
- URL: `https://info.tpex.org.tw/api/etfFilter`(GET,無參數)
- 回應:`dict`,`data` 為 `list[dict]`;欄位 `stockNo`、`stockName`、`listingDate`(西元 `"20260826"`)、`issuer`、`indexName` 等。實測 2026-12-31 共 118 檔。
- 背景:TWSE 的 ETF 清單只有上市標的,兩邊的每日行情都不給掛牌日 —— 改用前 131 檔 ETF 掛牌日是空的,其中 118 檔由此補齊。
- 已下市的標的不在清單上(00793B、00847B)。
- Fixture: `pipeline/tests/fixtures/tpex_etf_filter.json`

### TPEx OpenAPI — 上櫃除權除息計算結果表(tpex_exright_daily)
- URL: `https://www.tpex.org.tw/openapi/v1/tpex_exright_daily`,**只有當日**,沒有日期參數。
- 欄位:`Date`(民國無分隔)、`SecuritiesCompanyCode`、`ClosePriceBeforeExRightsDiviend`、`CashDividend` 等。
- 用途:上櫃債券 ETF 多半月配或季配,證交所 TWT49U 查不到;FinMind 的配息一個月才輪到一次。每天抓一次,剛除息的當天就能還原。
- Fixture: `pipeline/tests/fixtures/tpex_exright_daily.json`

### TPEx OpenAPI — 上櫃股票行情(全量,含債券/權證,不建議作為 ETF 主要來源)
- URL: `https://www.tpex.org.tw/openapi/v1/tpex_mainboard_daily_close_quotes`
- 回應結構: `list[dict]`,實測 **10634 筆**(同一天,但涵蓋範圍遠大於 `tpex_mainboard_quotes`,額外含大量債券代碼),欄位與上者幾乎相同,多了 `Average`(均價)、`NextReferencePrice`(次日參考價)
- Fixture: `pipeline/tests/fixtures/tpex_mainboard_daily_close_quotes.json`(**已裁剪**:僅保留含已知 ETF 代碼 `006201`/`00679B`/`00687B` 的列 + 前 30 筆,原始回應 4.15MB / 10634 筆,完整結構已由裁剪樣本充分呈現)
- 注意事項:兩個上櫃端點回傳的 117 檔 ETF 代碼集合相同,**建議 adapter 直接用體積小 10 倍的 `tpex_mainboard_quotes`**,除非明確需要 `Average`/`NextReferencePrice` 欄位。

### TPEx OpenAPI — 櫃買指數與報酬指數(近期滾動)
- URL: `https://www.tpex.org.tw/openapi/v1/tpex_reward_index`
- 方法: GET,無需金鑰,無日期參數
- 回應結構: `list[dict]`,實測固定回傳 14 筆(近期滾動,同 TWSE 的 MFI94U 行為模式)
- Fixture: `pipeline/tests/fixtures/tpex_reward_index.json`
- 欄位: `Date`(民國年 YYYMMDD 無分隔符)、`TPExIndex`(櫃買指數,不含息)、`TPExTotalReturnIndex`(櫃買報酬指數,含息)
- 注意事項:與 TWSE 加權報酬指數同樣的限制 —— 只有近期滾動資料;**本次勘查未找到、也未測試 TPEx 對應的逐月歷史查詢端點**(TWSE 有 `rwd/zh/TAIEX/MFI94U`,TPEx 目前找不到對應的舊站別名),列為待確認項,見「對規格的影響」。

### Yahoo Finance Chart API — 收盤價與還原股價(adjclose)
- URL 樣式: `https://query1.finance.yahoo.com/v8/finance/chart/{代號}.{TW|TWO}?period1={unix}&period2={unix}&interval=1d&events=div`
  - 上市證券代號後綴 `.TW`(實測 `0050.TW` 成功,`exchangeName: "TAI"`)
  - 上櫃證券代號後綴 `.TWO`(實測 `00679B.TWO` 成功,`exchangeName: "TWO"`;反之用 `00679B.TW` 呼叫回 **HTTP 404**,`{"code":"Not Found","description":"No data found, symbol may be delisted"}` —— 後綴用錯會乾淨地 404,不會混雜到別檔資料,便於偵錯)
- 方法: GET,無需金鑰,無 header 也可用(但建議帶 User-Agent)
- Fixtures:
  - `pipeline/tests/fixtures/yahoo_0050_range_max_interval_1d.json`(brief 建議的呼叫方式,**有陷阱,見下**)
  - `pipeline/tests/fixtures/yahoo_0050_full_daily_period1_period2.json`(正確的全歷史逐日呼叫方式)
  - `pipeline/tests/fixtures/yahoo_00679B_two_suffix_check.json`(驗證 `.TWO` 後綴)
- 回應結構: `dict`,`chart.result[0]` 下含 `meta`、`timestamp`(unix 秒陣列)、`indicators.quote[0]`(`open`/`high`/`low`/`close`/`volume`,皆為 **float/int 陣列,非字串**)、`indicators.adjclose[0].adjclose`(float 陣列)、`events.dividends`(以 unix timestamp 字串為 key 的 dict,每筆含 `amount` 與 `date`)
- 欄位:
  | 欄位路徑 | 型別 | 範例值 | 說明 |
  |---|---|---|---|
  | timestamp[i] | int | `1230739200` | UTC unix 秒,需轉時區(`meta.gmtoffset`/`meta.timezone` 為 `Asia/Taipei`,+8) |
  | indicators.quote[0].close[i] | float | `104.5` | 原始收盤價,**非字串**,可能為 `null`(遇非交易日或資料缺失) |
  | indicators.adjclose[0].adjclose[i] | float | `20.34...` | 還原收盤價,對舊日期會**低於** close(符合股利回溯調整邏輯);對最新一筆會等於 close |
  | events.dividends.{ts}.amount | float | `1.35` | 每股配息金額 |
  | meta.firstTradeDate | int (unix) | `1230771600` | 該代號在 Yahoo 資料庫中的**實際最早資料日期**,務必先讀這個欄位再決定回補起點 |
- **收盤價與官方不一定一致(2026-08-26,建立 Golden test 時發現)**:Yahoo 對 `0050.TW` 在 **2026-08-21** 回報收盤價 **104.35**,而證交所 `STOCK_DAY` 與元大投信官網皆為 **104.65**(相差 0.29%)。fixture 於 2026-08-24 取得,當時該日早已收盤結算,不是「尚未更新」。這使規格 §3.1「Yahoo 僅用於歷史回補,每日增量以官方 TWSE/TPEx 為主」不只是可用性考量,也是**正確性**考量 —— 若當初以 Yahoo 做每日增量,0050 近一年報酬會少 0.58 個百分點。另一方面,Yahoo 的**還原係數**經查證完全正確(見 `pipeline/tests/test_golden.py`):2025-08-26 的 `adjclose/close = 0.980118`,恰等於證交所公告的 `(1−0.600/99.20)×(1−1.000/71.85)`,分毫不差。
- **關鍵陷阱(務必寫入 adapter 實作說明)**:brief 範例的呼叫方式 `range=max&interval=1d` 對 `0050.TW` 這類長歷史標的,Yahoo 會**靜默降頻**為月線 —— 回應 `meta.dataGranularity` 變成 `"1mo"`,`timestamp` 只有 213 筆(每月一筆),而不是逐日資料。HTTP 狀態碼仍是 200,不會報錯,非常容易被忽略。**正確作法是用 `period1=0&period2=9999999999&interval=1d` 明確指定區間**,才能拿到真正逐日資料(實測 0050.TW 得到 4322 筆逐日資料,`dataGranularity="1d"`)。
- 注意事項:
  - `close` 與 `adjclose` **確認是兩個不同欄位**,數值也确实不同(見判定 A)。
  - **關鍵陷阱二 —— adjclose 不含分割調整,且回應中沒有 `splits` 可供偵測(2026-08-23 於 Task 10 驗算時發現):**
    `0050.TW` 在 **2014-01-02** 有一次 **1:4 分割**,Yahoo **沒有**回溯調整,`close` 與 `adjclose` 兩條序列都在該日直接掉到四分之一。判定依據(皆可用現有 fixture 重現):
    | 檢驗 | 數值 | 意義 |
    |---|---|---|
    | 單日價格比 | `0.2494`(倍率 4.0102) | 乾淨的 1:4,而台股單日漲跌幅上限是 10%(槓桿型 20%) |
    | 成交股數(前後各 10 日均) | 7,764,793 → 38,528,377,**×4.96** | 股數變約 4 倍 |
    | 成交金額(同上) | 4.52 億 → 5.58 億,**×1.24** | 金額連續,市值沒有蒸發 |
    | `close/adjclose` 比值 | 兩側同為 **1.5785** | adjclose 只做了配息調整,分割原封不動穿透 |
    | `events` 的鍵 | 只有 `dividends` | **回應中沒有任何欄位提及這次分割** |
    整條 4322 筆序列中,單日變動絕對值超過 35% 的只有這一天。
    未處理的話,跨越該日的指標全是安靜的錯誤數字:MDD 算出 **−77.3%**(實際上就是分割本身)、全歷史年化波動度 28.4%(實為 19.4%)、成立以來報酬低估約四倍。
    adapter 的處置是**捨棄斷裂之前的區段、只保留最近的連續歷史**(不回推倍率去修正舊資料 —— 那是拿猜測填進資料庫),於是 `data_start` 自然變成 2014-01-02,「成立以來」由掛牌日閘門正確地標成 null。門檻 35% 的取法見 `sources/yahoo.py` 的 `MAX_PLAUSIBLE_DAILY_MOVE`。
  - 承上:**其他曾分割或反分割的 ETF 會有同樣問題**,本次只逐日檢查過 0050。回補後若某檔的 `data_start` 明顯晚於掛牌日,優先懷疑這個原因。
  - **2026-08-24 全市場回補(347 檔)的實測結果:**
    17 檔出現超過 35% 的單日跳空。其中 **13 檔是乾淨的整數比**,確認為未調整的分割:
    1:2(00643K、00887)、1:3(00636K、00657K、00668K)、1:4(0050)、1:7(0052),
    以及反分割 ×4(00673R、00706L)、×5(00674R)、×6(00676R)、×7(00632R、00663L)。
    槓桿與反向型 ETF 因淨值衰減而做反分割是常態,不是特例。
    另 4 檔(00631L 21.74 倍、00637L 2.19 倍、00715L 1.62 倍、00633L 1.44 倍)
    對不上任何分割比,adapter 保留其完整歷史並發出另一種警告。
  - **對不上分割比的跳空:2026-08-27 找到可靠的判別法。** 先前實測過三種都不夠:
    | 判別法 | 為何不夠 |
    |---|---|
    | 單一幅度門檻 | 00715L(布蘭特原油正2)不受漲跌幅限制,全序列有五天超過 35%,會被誤判 |
    | 成交金額連續性 | 對流動性同時劇變的標的失效(00715L 2025-12-01 量與額同時腰斬) |
    | 價位持續性(**30 日**中位數) | 持續的多頭行情看起來與尺度改變相同(00715L 30 日中位價 24.53 → 51.95) |

    **可行的版本是把窗口縮到 5 個交易日,並且前後都取中位數。** 30 天之所以
    失敗,是因為那段長度足以讓一段真實的多頭行情把價位帶到另一個水位;
    5 天不夠讓行情走那麼遠,卻足以看出「跳完之後有沒有回來」。
    判準是「跳空後的水位距**新**水位比距**舊**水位近 5 倍以上」,實測分離度極大:

    | 代號 | 日期 | 倍率 | 距舊/距新 | 判定 |
    |---|---|---|---|---|
    | 00631L | 2015-01-05 | 21.92 | **455** | 尺度改變 → 截斷 |
    | 00715L | 2026-03-09 | 1.62 | 1.45 | 真實行情 → 保留 |
    | 00633L | 2015-02-06 | 1.44 | 0.87 | 壞跳點 → 保留 |

    **前後都取中位數這一點是實測逼出來的**:00633L 在 2015-02-05 有一個孤立的
    壞點(36.77 → **24.50** → 35.16),只拿跳空前一天當基準的話,
    2015-02-06 從 24.50 跳回 35.16 會被判成「新水位持續」,於是砍掉三個月歷史。
    取中位數之後「跳空前的水位」是 35.33 而非 24.50,結論就反過來了。

    成果:00631L 的 MDD 自 −96.9% 修正為 **−55.1%**(2 倍槓桿在 2022 年空頭的合理值),
    `data_start` 變成 2015-01-05、晚於掛牌日,因此「成立以來」正確地為 null。
    全站重新掃描確認沒有其他標的受影響。
    仍有六檔 MDD < −85%,但它們**沒有斷點** —— 反向與槓桿型在多頭十年裡
    確實會因波動耗損跌掉九成,那是正確資訊而非壞資料。
    若要根治,建議做一份人工維護的「已知壞資料起點」對照表,比照
    `config/etf_categories.yaml` 的模式 —— 模稜兩可的個案交給人判斷,程式只處理明確的。
  - `volume` 陣列的第一筆有時是 `0`(實測 0050.TW 第一筆 `volume=0`),為資料邊界的正常現象,非錯誤。

### FinMind — 股利資料(TaiwanStockDividend)
- URL: `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockDividend&data_id=0050&start_date=2015-01-01`
- 方法: GET,**免費層可用,無需 token**
- 回應結構: `dict`,`{"msg":"success","status":200,"data":[...]}`,`data` 為 `list[dict]`
- Fixture: `pipeline/tests/fixtures/finmind_dividend.json`
- 欄位(節錄):`date`(str,西元 `"2015-11-01"`)、`stock_id`、`year`(str,民國年如 `"104"`)、`CashEarningsDistribution`(float,現金股利)、`CashExDividendTradingDate`(str,除息交易日)、`CashDividendPaymentDate`(str,發放日)等,實測 fixture 單筆記錄共 22 個欄位,數值型欄位皆為 **float(非字串)**。
- 注意事項:回應層級 `status`/`msg` 與 HTTP status 分離,需同時檢查兩者。

### FinMind — 原始收盤價(TaiwanStockPrice)— 免費層可回溯至上市日
- URL: `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPrice&data_id=0050&start_date=2003-01-01&end_date=2003-12-31`
- 方法: GET,免費層可用
- 回應結構: 同上,`data` 為 `list[dict]`
- Fixture: `pipeline/tests/fixtures/finmind_price_0050_2003.json`
- 欄位:`date`(西元 `"2003-06-30"`)、`stock_id`、`Trading_Volume`(int)、`Trading_money`(int)、`open`/`max`/`min`/`close`(float)、`spread`(float,漲跌)、`Trading_turnover`(int,成交筆數)
- 注意事項:**實測 0050 最早一筆資料就是 2003-06-30**(其上市首日),與 Yahoo 只能到 2009-01-02 形成明顯落差(見判定 B)。此資料集只有原始收盤價,**沒有還原價欄位**。
- **2026-12-31 起為價格歷史的主要來源**(取代 Yahoo),還原價由 `pipeline/src/alpha_track/adjust.py` 依配息與分割自行計算。改用的原因(實測):
  - Yahoo 的 adjclose 沒有還原 8 檔 ETF 的分割/反分割(0052、00632R、00663L、00673R、00674R、00676R、00706L、00715L),回應中也沒有 `splits` 事件;舊做法只能丟掉分割前的歷史,三年以上報酬全部是 null。
  - Yahoo 的 00972 歷史只剩最近 21 筆(掛牌日 2025-01-09)。
  - Yahoo 在停止買賣期間塞了成交量為 0 的假資料,而且跳價日比實際恢復買賣日早(00715L:Yahoo 在 12-01 跳價,實際 12-10 恢復買賣);FinMind 在停止買賣期間沒有資料,恢復買賣日即為新尺度第一天。
  - 每日增量是證交所原始價,而 Yahoo 的還原只做到回補當天,之後的除息全被當成下跌(0056 一年報酬因此少算約 4%)。
- 無成交日回整列零價(實測 00715L 2018-02-07),解析時略過。
- 速率:未帶 token 時官方上限約每小時 300 次。逐檔端點,每次執行最多重抓 `HISTORY_FETCH_LIMIT` 檔;連續失敗 `HISTORY_MAX_CONSECUTIVE_FAILURES` 次即停手。
- Fixture: `pipeline/tests/fixtures/finmind_price_00715L_split.json`(反分割前後)

### FinMind — 分割/反分割(TaiwanStockSplitPrice)— 免費層可全市場查詢
- URL: `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockSplitPrice&start_date=2000-01-01`(不帶 `data_id` 即為全市場,一次請求)
- 欄位:`date`(恢復買賣日)、`stock_id`、`type`(`分割`/`反分割`/`面額變更`)、`before_price`(停止買賣前收盤)、`after_price`(恢復買賣參考價)
- 倍率 = `after_price / before_price`;參考價經過升降單位進位,不一定剛好是整數(00676R:2.04 → 12.23),偏差 2% 以內取整數。
- Fixture: `pipeline/tests/fixtures/finmind_split_price.json`

### FinMind — 除權息結果(TaiwanStockDividendResult)— 免費層僅逐檔
- 有 `before_price`/`after_price`(官方除息參考價),可作交叉驗證;全市場查詢需付費層級。目前未使用 —— 還原公式 (P − D) / P 與官方參考價相同,只需要配息金額。

### FinMind — 還原股價(TaiwanStockPriceAdj)— 需付費層級
- URL: `https://api.finmindtrade.com/api/v4/data?dataset=TaiwanStockPriceAdj&data_id=0050&start_date=2003-01-01`
- 方法: GET
- **回應: HTTP 400**,`{"msg":"Your level is free. Please update your user level. ...","status":400,"token_tail":""}`
- Fixture: `pipeline/tests/fixtures/finmind_price_adj_free_tier_check.json`
- 注意事項:免費層**無法取得** FinMind 的還原股價資料集,只能用 `TaiwanStockPrice`(原始價)+ `TaiwanStockDividend`(股利)自行計算還原價,或改用 Yahoo(但 Yahoo 對 0050 只回溯到 2009)。

### FinMind — 美股價格(USStockPrice)與臺銀匯率(TaiwanExchangeRate)— 全球 ETF(GLOBAL-01)
- URL:`dataset=USStockPrice&data_id=VT&start_date=2000-01-01`、`dataset=TaiwanExchangeRate&data_id=USD&start_date=2000-01-01`(免費層、不需 token)
- USStockPrice 欄位:`date`、`stock_id`、`Close`、`Adj_Close`(資料商已調整配息與分割)、`Open/High/Low`、`Volume`。本站直接使用 `Adj_Close`,品質欄位標示 `adjustment: vendor`。實測 VT 自 2008-06-26、VTI 自 2001-06-15。
- TaiwanExchangeRate 欄位:`cash_buy/cash_sell/spot_buy/spot_sell`。取即期買賣中價;實測自 2006-01-02 起,當日即期為 0 的列(2006-01-02)略過,不以現金匯率頂替。
- 換算:台幣價值 = 原幣價格 × 當天或之前最近一筆匯率;價格早於第一筆匯率的日期不輸出。
- 輸出 `global.json` 與 `global/{市場}_{代號}.json`;任一來源失敗時保留上一版,不覆寫成空資料。
- Fixture:`pipeline/tests/fixtures/finmind_us_price_bnd.json`、`finmind_fx_usd.json`

### TWSE MIS — ETF 淨值揭露快照(折溢價的唯一來源)
- URL: `https://mis.twse.com.tw/stock/data/all_etf.txt`
- 方法: GET,無需金鑰(實測 httpx 可直接取得,HTTP 200,61 KB)
- 回應結構: `dict`,`a1` 為 list of block,每個 block 可能有 `msgArray`(**並非每個 block 都有,解析時必須用 `.get`**);實測 357 檔
- Fixture: `pipeline/tests/fixtures/twse_mis_all_etf.json`(2026-08-26 收盤後取得)
- 欄位(**代號是實測解出來的,不是猜的**):
  | 鍵 | 內容 | 判定依據 |
  |---|---|---|
  | `a` | 證券代號 | 與我方 codes 相符 |
  | `b` | 基金全名 | |
  | `c` | 已發行受益權單位數 | |
  | `d` | 單位數當日增減 | |
  | `e` | **市價** | 見下 |
  | `f` | **淨值(預估)** | 見下 |
  | `g` | **折溢價%** | `(e−f)/f×100` 與 `g` 在 357 筆中 99.7% 落在 0.06 個百分點內,中位偏差 0.0029 —— 這是 e/f 認對欄位的實證,認錯的話兩者不可能對得上 |
  | `h` | 前一日淨值 | 與 `f` 的差異在槓桿型上最大(00715L 5.18%),與 2 倍槓桿的單日淨值變動相符 |
  | `i` / `j` | 日期 `YYYYMMDD`(**西元年**,與 openapi 的民國年不同)/ 時間 | |
  | `k` | 發行人分組 1–4 | |
- 注意事項:
  - **此端點在 2026-08-21 的初次勘查中被列為「不可用」,理由是「盤中即時報價,非 EOD 封存」。** 2026-08-26 重新檢視後,那個判斷只對了一半:它確實**沒有歷史**(無日期參數),但實測每一列的時間戳都在收盤(13:30)之後,357 筆中 313 筆在 16:30 之後。排程跑在台北時間 18:00,抓到的是當日最終值。沒有歷史對本專案不構成阻礙 —— SQLite 本來就是累積式的真相來源。
  - **這是預估淨值,不是各投信盤後公告的正式結算淨值。** 兩者通常極接近,但不是同一個數字。前端已明示。
  - **市價為 0 代表當日無成交**(實測 357 筆中有 1 筆,00409A)。此時端點的 `g` 欄回報 `0` —— 照收會讓一檔沒人交易的 ETF 在折溢價榜上顯示得比誰都健康。我方不採用 `g`,而是自 `e`/`f` 重算,並整列略過無成交者。
  - **漏抓一天就是永久少一天。** 端點沒有日期參數,補不回來。因此淨值的驗證閘門沒有「整批拒絕」這個動作(規格 §8.1 的整批拒絕只適用於價格)。

## 不可用端點 / 已排除

| 端點 | 失敗原因 / 排除理由 | 驗證日期 |
|---|---|---|
| ETF 每日淨值與折溢價(遍尋 TWSE openapi、TPEx openapi) | 兩份 swagger 索引(143 / 225 條路徑)逐條檢查,**沒有任何路徑同時具備「ETF」與「淨值」語意**;TPEx `tpex_opfund_latest`(開放式基金當日行情)雖有 `PreNAV`/`EstimatedNAV` 欄位,但實測只回傳 3 筆「上櫃受益憑證」(如 `T1001Y` 富邦FB),屬於興櫃受益憑證,非一般 ETF,且 `EstimatedNAV` 欄位實測回傳一個 URL 字串(`https://www.fubon.com/asset-management/Home/EmergingStockAdvert`)而非數字,資料品質不可靠,判定不適用。已加入 `scripts/survey_sources.py` 的 `CANDIDATES`(名稱 `tpex_opfund_latest`),原始回應存於 `pipeline/tests/fixtures/tpex_opfund_latest.json`,可重跑覆核 | 2026-08-21 |
| ~~ETF 淨值揭露頁面(TWSE MIS)~~ **已於 2026-08-26 改判為可用,見上方「可用端點」** —— 原判斷「非 EOD 封存」只對了一半:確實沒有歷史,但時間戳都在收盤後,收盤後抓即為當日最終值 `mis.twse.com.tw/stock/various-areas/etf-price/indicator-disclosure-etf`、`.../value-disclosure-etf` | 以瀏覽器實際載入頁面並追蹤 Network 請求,兩頁背後實際呼叫的是同一份即時報價快照 `mis.twse.com.tw/stock/data/all_etf.txt`(依發行人分組,`refURL` 指向各投信自家的「預估淨值」頁面,如 `https://www.jkoam.com/etf/predict`);此為**盤中即時報價**,非官方 EOD 淨值封存資料,且沒有統一欄位格式(淨值揭露實際委由各投信自行網站呈現)。**此列以瀏覽器 Network 追蹤驗證,非 httpx 呼叫,不在 `CANDIDATES` 清單中,也沒有 fixture 檔**——只能靠重新用瀏覽器載入頁面重現,已在此明確標註 | 2026-08-21 |
| `https://www.sitca.org.tw/ROC/Industry/IN2328.aspx`(投信投顧公會,猜測路徑) | HTTP 200 但回傳「網頁不存在」的自訂 404 頁面;僅為初步嘗試,**未進一步找出投信投顧公會正確的 ETF 淨值查詢路徑**,列為待確認項而非確認不可得。已加入 `CANDIDATES`(名稱 `sitca_in2328_probe`),原始 HTML 回應存於 `pipeline/tests/fixtures/sitca_in2328_probe.json`(內容其實是 HTML,非 JSON;`probe()` 對非 200 以外的 JSON parse 失敗會在存檔後才拋例外,所以檔案仍完整保留原始 bytes) | 2026-08-21 |
| TPEx 報酬指數逐月歷史查詢端點 | 未找到 TWSE `rwd/zh/TAIEX/MFI94U` 對應的 TPEx 舊站別名;僅測試了 TPEx openapi 版本(`tpex_reward_index`,只有 14 天滾動),**未窮盡搜尋**,列為待確認項 | 2026-08-21 |
| `twse_etf_report`(`ETFReport/ETFRank`) | 端點本身可用(HTTP 200,20 筆),但內容是「定期定額交易戶數統計排行月報表」(ETF 與其成分股的定期定額開戶數排行),與收盤價/淨值/報酬指數皆無關,判定對本專案四類需求皆不適用 | 2026-08-21 |

### TWSE 舊站 — 除權除息計算結果表(TWT49U)
- URL: `https://www.twse.com.tw/rwd/zh/exRight/TWT49U?startDate=YYYYMMDD&endDate=YYYYMMDD&response=json`
- 方法: GET,無需金鑰
- 回應結構: `{stat, fields, data}`,`data` 為 `list[list[str]]`。一次請求可取**整段區間的全市場**紀錄(實測 2024 全年 1184 筆,其中 232 筆是 ETF),因此回補 2015 年起的十二年只要十二次請求
- Fixture: `pipeline/tests/fixtures/twse_ex_rights_2024.json`
- 欄位:`資料日期`、`股票代號`、`股票名稱`、**`除權息前收盤價`**、`除權息參考價`、**`權值+息值`**、`權/息`、…
- 注意事項:
  - **日期格式是第四種**:`"113年01月17日"`(民國年中文分隔),與 openapi 的緊湊格式、舊站的斜線格式、ETF 清單的西元年句點格式都不同。已加 `parse_roc_cjk`,不可共用其他解析器。
  - **只取「息」**:`權/息` 欄為「權」時是股票股利,改變的是股數而非現金,當成配息金額算進去會憑空多出一筆錢。
  - **採用此來源的理由不是配息金額**(FinMind 已經有),而是 `除權息前收盤價` —— 那是**當時的真實價格,未經分割還原**。我方的價格序列來自 Yahoo、已被還原,兩者相除就是那個時點的累積分割倍率。沒有它,分割過的標的在股息再投入試算裡會離譜地錯(實測 0050 高估 155.6%)。
  - 實測涵蓋率:10651 筆配息中有 10138 筆取得 `prev_close`(缺的多為上櫃標的,此表只涵蓋上市)。

### SITCA 投信投顧公會 — 基金投資明細(ETF 成分股的來源)
- URL: `https://www.sitca.org.tw/ROC/Industry/IN2629.aspx?pid=IN22601_04`
- 方法: **POST**(ASP.NET WebForms postback),先 GET 取 `__VIEWSTATE` / `__VIEWSTATEGENERATOR` / `__EVENTVALIDATION`
- 回應: HTML 表格。一次請求回傳**一家投信某一類型的全部基金**,各取前十大持股。實測元大 + AH11(國內指數股票型_股票型)得 10 檔基金、100 筆持股
- Fixture: `pipeline/tests/fixtures/sitca_holdings_A0005_AH11_202607.html`
- 欄位:`基金名稱`、`名次`、`標的種類`、`標的代號`、`標的名稱`、`金額`、`占基金淨資產價值之比例(%)`
- **兩個坑**:
  1. **必須帶 `ctl00$ContentPlaceHolder1$rdo1=rbComCL`。** 頁面有三種查詢模式,radio 決定哪一組下拉生效,而沒被選中的那組在瀏覽器裡是 `disabled`、根本不會送出。只送下拉值的話伺服器回**原本的表單頁**,HTTP 200、沒有錯誤訊息,只是查詢沒發生 —— 實測是靠「前後兩次回應的位元組數完全相同」才發現的。
  2. **憑證缺 Subject Key Identifier**,與 `www.tpex.org.tw` 同一個問題(ledger R29),需放寬 `VERIFY_X509_STRICT`。
- 其他注意事項:
  - 同一檔基金的十筆持股,**只有第一列帶基金名稱**,其餘列少一格、整列左移。用固定欄位索引會讓每一檔的第一筆(權重最大的那一筆)被讀成別的欄位。
  - 基金名稱尾端帶著法定公開說明(「(本基金之配息來源可能為收益平準金…)」),必須剝掉才對應得到 ETF 代號;但幣別與級別註記是名稱的一部分,不可一併剝除。
  - 這份資料是**月頻、前十大**,不是每日全持股。對重疊度分析足夠(0050 前五大即佔七成以上權重),但不能宣稱是完整成分股。
  - 同一頁系統下還有「各項費用比率(月、季、年)」`IN2211.aspx?pid=IN2222_01`；本站已另行接上**全年合計費用率**，見下節。

### SITCA 投信投顧公會 — 年度總費用率
- URL:`https://www.sitca.org.tw/ROC/Industry/IN2211.aspx?pid=IN2222_01`
- 實測日期:2026-09-17。查 2025 年「全年」取得 1065 檔基金，其中類型 `AH*`／`AL*` 的 ETF 有 298 檔。
- 表格包含基金統編、基金名稱、交易直接成本、會計帳列費用與「合計」；0050 的 2025 年全年合計為 **0.22%**，存為小數 `0.0022`。
- WebForms 改變年份會重設期間選單，必須先送年份 postback，再選 `Year` 查詢。單月資料如 0050 的 2025 年 12 月 **0.02%** 絕不能誤當全年費率。
- 優先以基金統編對應 TWSE 基金基本資料的證券代號，名稱只作保守備援。實測 298 筆中 196 筆可對上現有代號；其餘保留空值，不用名稱猜測。上櫃債券 ETF 是主要缺口，後續可再尋找官方統編對照來源。
- 只在上一年度資料尚未存入時重查；頁面顯示資料年份。新掛牌基金或全年資料尚未公布時不填 0。

## ETF 成分股:2026-08-26 的勘查結論已被推翻(保留紀錄)

> **2026-08-27 更新:當時判定「沒有任何統一來源」是錯的 —— 漏查了投信投顧
> 公會的「境內基金各項資料」。正確的來源見上方一節。**
> 以下保留原始紀錄,因為那些排除結論本身仍然成立(TWSE、TPEx、FinMind、
> 臺灣指數公司確實都沒有),錯的是「因此不存在」這個推論。



規格 §7.2 的「ETF 成分股重疊度分析」標註為「此階段的唯一新資料需求」。
本次勘查的結論是:**沒有任何統一來源**,只能逐一發行商抓取,而且各家的
取得難度差異很大。以下是實測結果,供日後接續。

### 已排除的統一來源(皆為實測,非推測)

| 來源 | 結果 | 驗證日期 |
|---|---|---|
| TWSE openapi(143 條路徑逐條檢查) | 無任何 ETF 成分股端點。最接近的 `/opendata/t187ap47_L`(基金基本資料彙總表,268 檔上市基金)只有基本資料與標的指數名稱,無持股 | 2026-08-26 |
| TPEx openapi(225 條路徑) | 只有**指數**成分股(`tpex50_constituents`、`tpex_index_consti` 等),沒有 ETF 持股 | 2026-08-26 |
| FinMind(104 個資料集) | `TaiwanStockActiveETFHolding` 需付費層級(免費層回 HTTP 400);且由 `TaiwanStockActiveETFInfo` 實測得知其涵蓋範圍僅 **37 檔主動式 ETF**,不含 0050／0056 | 2026-08-26 |
| SITCA 投信投顧公會 ETF 專區 | 只做各投信網站的連結彙整,不聚合持股 | 2026-08-26 |
| 臺灣指數公司 | 首頁與 `/indexes/TW50` 皆可取得(HTTP 200),但頁面不含成分股代號,需進一步找查詢路徑 | 2026-08-26 |

申購買回清單(PCF)依規定由**各投信自行公告**,這是為什麼沒有統一來源。

### 各發行商的實測難度

依我方資料庫的檔數排序(前三家合計 114 檔,涵蓋絕大多數會被拿來互相比較的標的):

| 發行商 | 檔數 | 端點 | 實測結果 |
|---|---|---|---|
| 富邦 | 41 | `websys.fsit.com.tw/FubonETF/Trade/Pcf.aspx?stkId=006208` | HTTP 200(168 KB)但**持股不在初始 HTML**;ASP.NET,推測需 postback |
| 元大 | 41 | `www.yuantaetfs.com/product/detail/{code}/ratio` | HTTP 200(1.1 MB),持股**部分** server-render:`.tbody .tr` 只有前 5–6 筆,其餘在最小化的 `__NUXT__` payload 內。內部 API 的 FuncId 為 `ETFPCF/PCFRatio`(自 `/_nuxt/*.js` 取得),但 `ectranslation/api/bridge` 缺少必要參數時回 `{"Message":"發生錯誤。"}`,參數組合尚未試出 |
| 國泰 | 32 | `www.cathaysite.com.tw/funds/etf/pcf.aspx?fundid=00878` | HTTP 301 |

元大的 HTML 表格有一個可靠的判別方式:同一頁有兩個 `.tbody` 區塊,
股票區塊的欄位是「商品代碼／商品名稱／商品數量／商品權重」,
期貨區塊是「商品代碼／商品數量／商品權重／**商品年月**」——
以有無「商品名稱」欄即可區分,不必依賴順序。

### 選項 3(改以指數成分股為基礎)也已排除

2026-08-27 追查結果:**臺灣指數公司(TIP)不公開成分股清單**,那是付費商品
(站上有「指數資訊銷售」專區)。

| 探查對象 | 結果 |
|---|---|
| `backend.taiwanindex.com.tw/api/indexes/{code}` | HTTP 200,回傳指數 metadata(編製方式、定審期程、`component_stocks` 只有**檔數**),**無成分股清單** |
| `.../constituents`、`.../components` | HTTP 302 |
| `backend.taiwanindex.com.tw/api/indexes` | HTTP 200,112 KB,全指數清單(仍無成分股) |
| 5 秒資訊檔 `api/downloadFile/SecondInfoFiles/{id}` | HTTP 200,387 KB CSV,欄位為 `生效日,指數代號,指數統計時間hhMMss,指數值` —— 只有**指數值時序**,不含成分股 |
| SITCA「境內基金各項資料」 | ASP.NET 表單頁,無可探查的連結結構 |

這一點很關鍵:我方 235 檔有 `tracking_index`,其中絕大多數是
**臺灣指數公司特選XXX指數**(每檔 ETF 幾乎對應一個專屬指數)。
若 TIP 公開成分股,一個來源就能覆蓋大半;既然不公開,這條路的價值歸零。

### 尚未決定的取捨

1. **逐家爬取**:可行但脆弱。這些都是未公開的私有端點,改版不會有通知。
2. **以 Node 評估 `__NUXT__` payload**:資料完整,但等於在 CI 裡執行遠端
   JavaScript,而且目前的排程 workflow **只裝 Python、沒有 Node**。
3. **改以指數成分股為基礎**:我方已有 235 檔的 `tracking_index`,
   若取得各指數的成分股,重疊度可在指數層級計算,不必碰任何投信網站。
   需要先找到指數成分股的可用來源。

## 歷史回溯深度

| 來源 | 最早可得日期(以 0050 為例) | 驗證方式 |
|---|---|---|
| TWSE 靜態 ETF 清單(`rwd/zh/ETF/list`) | 0050 上市日 = 2003-06-30 | 直接讀取 `上市日期` 欄位 |
| FinMind `TaiwanStockPrice`(免費層,原始收盤價) | 2003-06-30(與上市日一致) | 呼叫 `start_date=2003-01-01&end_date=2003-12-31`,第一筆即為 `2003-06-30` |
| TWSE 舊站報酬指數(`rwd/zh/TAIEX/MFI94U`) | 92 年 1 月(西元 2003 年 1 月) | `date=20030101` 成功回傳;`date=20021201` 回傳 `"查詢日期小於92年1月，請重新查詢!"` |
| **Yahoo `0050.TW` 逐日資料(close/adjclose)** | **2009-01-02**(**非** 規格預期的 2003 年) | `meta.firstTradeDate=1230771600`(UTC 2009-01-01 17:00,對應台北時區 2009-01-02);以 `period1=0&period2=9999999999&interval=1d` 實測得 4322 筆逐日資料,第一筆時間戳對應 2009-01-02 |
| FinMind `TaiwanStockPriceAdj`(還原價) | 無法驗證(免費層 HTTP 400,不可用) | 見上方「不可用端點」 |

**重點結論(判定 B)**:0050 實際上市於 2003-06-30,但 Yahoo Finance 對 `0050.TW` 的資料庫**只回溯到 2009-01-02**,中間缺了約 5 年半。這與規格「預期約 2003 年」的假設**不符**,詳見下方「對規格的影響」。

## 限流政策

| 來源 | 實測限制 | 因應方式 |
|---|---|---|
| openapi.twse.com.tw / www.tpex.org.tw(openapi 與舊站 rwd) | 本次勘查約 20 次請求,間隔 1.5 秒,**全程未遇 429 或明顯限流**;未壓測真正上限 | 維持逐一請求 + 間隔,回補大量歷史(如逐月報酬指數)時建議間隔 ≥1 秒並對失敗做重試退避 |
| Yahoo Finance chart API | 未使用金鑰;未刻意壓測速率上限;唯一觀察到的「異常」是 `range=max` 對長歷史標的的自動降頻(屬於功能特性,非限流) | 建議帶 User-Agent header;大量標的批次回補時仍應加入間隔,避免被暫時封鎖(本次未觸發但未驗證安全上限) |
| FinMind api v4 | 免費層無需 token 即可用部分 dataset(`TaiwanStockDividend`、`TaiwanStockPrice`);**dataset 層級限制**是實測到的唯一限制:`TaiwanStockPriceAdj` 免費層直接 HTTP 400,訊息明確要求升級付費層級;未見速率限制回應標頭 | 若需要還原價且不接受 Yahoo 的深度限制,需評估付費升級 FinMind,或改用「FinMind 原始價 + TaiwanStockDividend 自算還原價」的替代方案(此為設計決策,留給後續任務) |

## 對規格的影響

以下項目與規格 §3 的假設有落差,建議規格作者在 Task 8 之前先行決定,而非留給 adapter 實作者臨場處理:

1. **(判定 A)Yahoo 提供 adjclose,含息報酬計算鏈不需重新設計。** 實測確認 `close` 與 `adjclose` 是不同陣列,且數值符合「舊日期還原價 < 原始收盤價」的股利回溯調整邏輯。§4.1 的做法可以照原規劃進行。

2. **(判定 B)Yahoo 歷史深度不如規格預期,「十年期報酬」沒問題,但「自成立日起」的報酬無法只靠 Yahoo 算。** `0050.TW` 在 Yahoo 只回溯到 2009-01-02,而非上市日 2003-06-30。十年期報酬(2016 年至今)可正常計算;若規格有任何「自成立日」或涵蓋 2003–2009 的報酬需求,Yahoo 無法覆蓋這段,需要額外決策(例如接受此缺口、改用 FinMind 原始價自算還原價、或限縮報酬指標的最長回溯年限為 2009 年起)。**建議規格明確寫下「Yahoo 還原價歷史深度需先讀 `firstTradeDate` 動態判斷,不可假設等於上市日」。**

3. **Yahoo 的 `range=max&interval=1d` 呼叫方式有陷阱,brief 原始範例會拿到錯誤粒度的資料。** 對長歷史標的,Yahoo 會靜默把 `interval=1d` 降頻為月線(HTTP 200,不報錯,只有 `meta.dataGranularity` 變成 `"1mo"`)。Task 8 的 adapter **必須改用 `period1`/`period2`(unix timestamp)搭配 `interval=1d`**,否則會在生產環境不知不覺地把逐日資料存成月資料。

4. **(2026-08-26 改判)TWSE MIS 快照可用於當日折溢價。** 它沒有歷史查詢參數，也是預估淨值而非正式結算淨值；但收盤後實測的時間戳與市價/淨值一致性足以支撐當日最終快照。本專案以 SQLite 逐日累積，並以版控內的 `recovery.json` 避免 Actions cache 遺失時永久丟失淨值歷史。

5. **加權報酬指數的 openapi 版本只有近期滾動資料,回補歷史需改用舊站逐月端點。** 若規格或 Task 8 的設計假設 `indicesReport/MFI94U`(openapi 版)可以做歷史回補,這個假設不成立;必須改用 `rwd/zh/TAIEX/MFI94U?date=YYYYMMDD`,且要逐月呼叫(回補十年約需 120 次呼叫)。TPEx 對應的櫃買報酬指數目前**只驗證了 openapi 版本(同樣只有 14 天滾動)**,未找到、也未測試對應的逐月歷史端點,是本次勘查未窮盡的部分。

6. **日期格式在不同端點間不一致,parser 需要分別處理三種格式:**
   - openapi(TWSE 與 TPEx 皆同):民國年 `YYYMMDD`,無分隔符,如 `"1150820"`。
   - TWSE 舊站(`rwd/zh/TAIEX/...`):民國年 `YYY/MM/DD`,斜線分隔,可能含前導空格,如 `" 92/01/02"`。
   - TWSE 舊站 ETF 清單:**西元年** `YYYY.MM.DD`,句點分隔,如 `"2003.06.30"`(與其他 TWSE 端點都不同,容易誤判)。
   - FinMind、Yahoo(轉換後):西元年 `YYYY-MM-DD` 或 unix timestamp。

7. **數字字串的千分位逗號規則因端點而異:** openapi(TWSE、TPEx)一律不含千分位逗號;TWSE 舊站(`rwd`)**含**千分位逗號,需要先去除逗號才能轉數值。混用不同端點時容易漏掉這個轉換。

8. **上市/上櫃在 Yahoo 的代號後綴規則已驗證:** 上市 `.TW`,上櫃 `.TWO`(注意不是 `.TWO` 常見誤寫的 `.TPE` 或 `.OTC`);用錯後綴會乾淨地回 HTTP 404,便於在 adapter 中偵測設定錯誤。
