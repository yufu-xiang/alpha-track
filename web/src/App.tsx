/**
 * 排行榜頁面組裝。規格 §5.2。
 *
 * 連帶規則:排序中的期間必須看得見。兩個方向都要顧到 ——
 * 點選未顯示的期間會自動加入該欄位;隱藏正在排序的欄位則把排序
 * 移到仍看得見的欄位。任一方向漏掉,使用者都會看到榜單莫名亂掉
 * (TanStack 會把對應欄位不存在的排序狀態直接濾掉)。
 */
import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { ColumnPicker } from './components/ColumnPicker'
import { Filters } from './components/Filters'
import { FilterPresets } from './components/FilterPresets'
import { HealthBar } from './components/HealthBar'
import { PeriodTabs } from './components/PeriodTabs'
import { RankingTable } from './components/RankingTable'
import { JourneyGuide } from './components/JourneyGuide'
import { PageLoading } from './components/LoadingSkeleton'
import { ThemeToggle } from './components/ThemeToggle'
import { WatchlistChanges } from './components/WatchlistChanges'
import { loadData, type LoadResult } from './data/loader'
import {
  applyFilters, collectCategories, collectRegions, INDEX_INVESTING_RULE,
} from './lib/filtering'
import {
  loadFilterPresets, saveFilterPresets, upsertFilterPreset, type FilterPreset,
} from './lib/filterPresets'
import { formatPercent } from './lib/format'
import { loadPrefs, savePrefs } from './lib/prefs'
import { MAX_COMPARE, toggleCompare } from './lib/compare'
import {
  loadCompareBasket, loadWatchlist, saveCompareBasket, toggleWatchlist,
} from './lib/personalLists'
import { hashFor, useRoute } from './lib/route'
import {
  getJourneyProgress, loadJourneyGuideDismissed, saveJourneyGuideDismissed,
} from './lib/journey'
import { loadPortfolio } from './lib/portfolioStore'
import {
  advanceWatchHistory, buildWatchSnapshot, getWatchChanges, loadWatchHistory,
  saveWatchHistory,
} from './lib/watchChanges'
import { PERIODS, PERIOD_LABELS, type PeriodCode } from './types'

// 排行榜是首屏；個股、比較、組合與工具頁依路由載入，避免使用者只看排行
// 時也下載十一個試算工具和所有圖表程式。
const EtfDetail = lazy(() => import('./components/EtfDetail')
  .then((m) => ({ default: m.EtfDetail })))
const Compare = lazy(() => import('./components/Compare')
  .then((m) => ({ default: m.Compare })))
const Portfolio = lazy(() => import('./components/Portfolio')
  .then((m) => ({ default: m.Portfolio })))
const Glossary = lazy(() => import('./components/Glossary')
  .then((m) => ({ default: m.Glossary })))
const Tools = lazy(() => import('./components/tools')
  .then((m) => ({ default: m.Tools })))

export function App() {
  const route = useRoute()
  if (route.name !== 'rankings') {
    const page = route.name === 'detail' ? <EtfDetail code={route.code} />
      : route.name === 'compare' ? <Compare codes={route.codes} />
      : route.name === 'portfolio' ? <Portfolio initialCode={route.code} />
      : route.name === 'glossary' ? <Glossary />
      : <Tools tool={route.tool} />
    return <Suspense fallback={<PageLoading />}>{page}</Suspense>
  }
  return <Rankings />
}

function Rankings() {
  const [result, setResult] = useState<LoadResult | null>(null)
  const [prefs, setPrefs] = useState(() => loadPrefs())
  const [sortBy, setSortBy] = useState<PeriodCode>('Y1')
  const [categories, setCategories] = useState<string[]>([])
  const [regions, setRegions] = useState<string[]>([])
  const [compare, setCompare] = useState<string[]>(() => loadCompareBasket())
  const [watchlist, setWatchlist] = useState<string[]>(() => loadWatchlist())
  const [onlyWatchlist, setOnlyWatchlist] = useState(false)
  const [query, setQuery] = useState('')
  const [minListingYears, setMinListingYears] = useState(0)
  const [minTurnoverMillions, setMinTurnoverMillions] = useState<number | null>(null)
  const [maxDrawdownPercent, setMaxDrawdownPercent] = useState<number | null>(null)
  const [indexInvesting, setIndexInvesting] = useState(false)
  // 進入指數投資檢視前的欄位與排序;離開時還原,不改動使用者原本的偏好。
  const [beforeIndexView, setBeforeIndexView] = useState<
    { columns: PeriodCode[]; risk: typeof prefs.visibleRisk; sortBy: PeriodCode } | null>(null)
  const [filterPresets, setFilterPresets] = useState(() => loadFilterPresets())
  const [watchHistory, setWatchHistory] = useState(() => loadWatchHistory())
  const [guideOpen, setGuideOpen] = useState(() => !loadJourneyGuideDismissed())
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false)
  const [actionStatus, setActionStatus] = useState('')
  const [portfolioSnapshot] = useState(() => loadPortfolio())

  useEffect(() => {
    void loadData().then(setResult)
  }, [])

  useEffect(() => {
    savePrefs(prefs)
  }, [prefs])

  useEffect(() => {
    saveCompareBasket(compare)
  }, [compare])

  useEffect(() => {
    if (!result?.ok || watchlist.length === 0) return
    const snapshot = buildWatchSnapshot(
      result.meta.data_date, result.rankings.etfs, watchlist, result.meta.anomalies,
    )
    const next = advanceWatchHistory(loadWatchHistory(), snapshot)
    saveWatchHistory(next)
    setWatchHistory(next)
  }, [result, watchlist])

  useEffect(() => {
    if (!actionStatus) return
    const timer = window.setTimeout(() => setActionStatus(''), 2600)
    return () => window.clearTimeout(timer)
  }, [actionStatus])

  function handlePeriodSelect(period: PeriodCode) {
    setSortBy(period)
    // 連帶規則(方向一):排序看不見的欄位會造成困惑,故自動加入顯示
    if (!prefs.visibleColumns.includes(period)) {
      setPrefs((p) => ({
        ...p,
        visibleColumns: PERIODS.filter(
          (x) => p.visibleColumns.includes(x) || x === period,
        ),
      }))
    }
  }

  function handleColumnsChange(next: PeriodCode[]) {
    setPrefs((p) => ({ ...p, visibleColumns: next }))
    // 連帶規則(方向二):使用者明確要隱藏這一欄就照做,但排序不能因此
    // 靜默停擺 —— 那會讓榜單看起來莫名回到未排序的順序。改排第一個
    // 仍看得見的欄位。ColumnPicker 保證至少留一欄,故 next[0] 必定存在。
    if (!next.includes(sortBy) && next[0]) setSortBy(next[0])
  }

  function clearAllFilters() {
    setCategories([])
    setRegions([])
    setQuery('')
    setOnlyWatchlist(false)
    setMinListingYears(0)
    setMinTurnoverMillions(null)
    setMaxDrawdownPercent(null)
    if (indexInvesting) exitIndexView()
    setMobileFiltersOpen(false)
  }

  /**
   * 指數投資檢視(計劃書 §8):只留廣泛市場的被動指數 ETF,改看長期報酬、
   * 費用率與規模。只是一組可還原的篩選與欄位,不產生任何推薦分數。
   */
  function enterIndexView() {
    if (!indexInvesting) {
      setBeforeIndexView({ columns: prefs.visibleColumns, risk: prefs.visibleRisk, sortBy })
    }
    setIndexInvesting(true)
    setPrefs((p) => ({ ...p, visibleColumns: ['Y1', 'Y3', 'Y5', 'Y10'],
      visibleRisk: ['expense_ratio', 'fund_size', 'volatility', 'mdd'] }))
    setSortBy('Y5')
  }

  function exitIndexView() {
    setIndexInvesting(false)
    if (beforeIndexView) {
      setPrefs((p) => ({ ...p, visibleColumns: beforeIndexView.columns,
        visibleRisk: beforeIndexView.risk }))
      setSortBy(beforeIndexView.sortBy)
      setBeforeIndexView(null)
    }
  }

  function saveCurrentFilterPreset(name: string) {
    const next = upsertFilterPreset(filterPresets, { name, filters: {
      categories, regions, query, showLevered: prefs.showLevered,
      onlyWatchlist, minListingYears, minTurnoverMillions, maxDrawdownPercent, sortBy,
      indexInvesting,
    } })
    setFilterPresets(next)
    setActionStatus(`已儲存篩選組合「${name}」`)
  }

  function applyFilterPreset(preset: FilterPreset) {
    const f = preset.filters
    const currentCategories = new Set(collectCategories(allRows))
    const currentRegions = new Set(collectRegions(allRows))
    setCategories(f.categories.filter((item) => currentCategories.has(item)))
    setRegions(f.regions.filter((item) => currentRegions.has(item)))
    setQuery(f.query)
    setOnlyWatchlist(f.onlyWatchlist && watchlist.length > 0)
    setMinListingYears(f.minListingYears)
    setMinTurnoverMillions(f.minTurnoverMillions)
    setMaxDrawdownPercent(f.maxDrawdownPercent)
    setPrefs((current) => ({ ...current, showLevered: f.showLevered }))
    if (f.indexInvesting) enterIndexView()
    else if (indexInvesting) exitIndexView()
    handlePeriodSelect(f.sortBy)
    setActionStatus(`已套用篩選組合「${preset.name}」`)
  }

  const allRows = result?.ok ? result.rankings.etfs : []
  // 舊版資料沒有 benchmark_id 欄位;那時指數投資檢視無從判斷,明說暫不可用,不顯示一張空表。
  const indexDataReady = allRows.some((r) => r.benchmark_id !== undefined)

  // 分類清單只從「當前開關下看得到的列」推導。否則開關關著時仍會出現
  // 槓桿型/反向型的按鈕,而按下去必然是空表 —— 那是個死路,
  // 使用者只會以為壞了。
  const visibleRows = useMemo(
    () => applyFilters(allRows, {
      categories: [], regions: [], query: '', showLevered: prefs.showLevered,
    }),
    [allRows, prefs.showLevered],
  )
  const availableCategories = useMemo(
    () => collectCategories(visibleRows), [visibleRows],
  )
  const availableRegions = useMemo(
    () => collectRegions(visibleRows), [visibleRows],
  )
  const filteredRows = useMemo(
    () => applyFilters(allRows, {
      categories, regions, query, showLevered: prefs.showLevered,
      asOfDate: result?.ok ? result.meta.data_date : undefined,
      minListingYears, minTurnoverMillions, maxDrawdownPercent, indexInvesting,
    }),
    [allRows, categories, regions, query, prefs.showLevered,
      result, minListingYears, minTurnoverMillions, maxDrawdownPercent, indexInvesting],
  )
  const rows = useMemo(
    () => onlyWatchlist
      ? filteredRows.filter((row) => watchlist.includes(row.code))
      : filteredRows,
    [filteredRows, onlyWatchlist, watchlist],
  )
  const activeFilters = categories.length + regions.length + (query.trim() ? 1 : 0)
    + (onlyWatchlist ? 1 : 0) + (minListingYears > 0 ? 1 : 0)
    + (minTurnoverMillions !== null ? 1 : 0) + (maxDrawdownPercent !== null ? 1 : 0)
    + (indexInvesting ? 1 : 0)
  const watchChanges = result?.ok ? getWatchChanges(
    watchHistory, result.meta.data_date, result.rankings.etfs,
    watchlist, result.meta.anomalies,
  ) : []
  const journeyProgress = getJourneyProgress({
    watchlistCount: watchlist.length,
    compareCount: compare.length,
    transactionCount: portfolioSnapshot.transactions.length,
    targets: portfolioSnapshot.targets,
  })

  function scrollToRanking() {
    document.getElementById('ranking-list')?.scrollIntoView?.({
      behavior: 'smooth', block: 'start',
    })
  }

  function handleWatchlistToggle(code: string) {
    const adding = !watchlist.includes(code)
    setWatchlist((current) => toggleWatchlist(current, code))
    setActionStatus(`${code} ${adding ? '已加入' : '已移出'}自選清單`)
  }

  if (result === null) {
    return <PageLoading variant="rankings" />
  }

  if (!result.ok) {
    return (
      <main className="app">
        <p role="alert" className="error">
          {result.error}
          <br />
          請確認 pipeline 已執行過,且 <code>public/data/</code> 下有 JSON 檔。
        </p>
      </main>
    )
  }

  return (
    <main className="app">
      <header className="app__header">
        <div className="app__hero">
          <img
            className="brand-mark"
            src={`${import.meta.env.BASE_URL}icon.png`}
            alt=""
            aria-hidden="true"
            draggable="false"
          />
          <div className="app__intro">
            <p className="eyebrow">ALPHA TRACK · TAIWAN ETF</p>
            <h1>ETF Rankings</h1>
            <p className="app__subtitle">把全市場報酬、風險與相對強弱，整理成一張可比較的表。</p>
          </div>
          <nav className="app__nav" aria-label="主要功能">
            <a href={hashFor({ name: 'portfolio' })}>
              <span aria-hidden="true">◎</span> 我的組合
            </a>
            <a href={hashFor({ name: 'tools', tool: null })}>
              <span aria-hidden="true">◇</span> 理財工具
            </a>
            <a href={hashFor({ name: 'glossary' })}>
              <span aria-hidden="true">?</span> 指標詞典
            </a>
            <ThemeToggle />
          </nav>
        </div>

        <div className="market-summary" aria-label="市場摘要">
          <div className="market-summary__item">
            <span>市場標的</span>
            <strong>{result.meta.etf_count}</strong>
            <small>檔 ETF</small>
          </div>
          <div className="market-summary__item market-summary__item--results">
            <span>目前顯示</span>
            <strong>{rows.length}</strong>
            <small>檔結果</small>
          </div>
          <div className="market-summary__item market-summary__item--accent market-summary__item--sorting">
            <span>排序依據</span>
            <strong>{PERIOD_LABELS[sortBy]}</strong>
            <small>含息總報酬</small>
          </div>
          <div className="market-summary__item market-summary__item--personal">
            <span>我的研究</span>
            <strong>{watchlist.length} 檔收藏</strong>
            <small>{compare.length} / {MAX_COMPARE} 檔待比較</small>
          </div>
        </div>

        <HealthBar meta={result.meta} />
      </header>

      {guideOpen ? (
        <JourneyGuide
          progress={journeyProgress}
          compareCodes={compare}
          onExplore={scrollToRanking}
          onDismiss={() => {
            saveJourneyGuideDismissed(true)
            setGuideOpen(false)
          }}
        />
      ) : (
        <button type="button" className="journey-reopen" onClick={() => {
          saveJourneyGuideDismissed(false)
          setGuideOpen(true)
        }}>
          使用導覽 <span>{journeyProgress.completed} / 4</span>
        </button>
      )}

      {watchlist.length > 0 && result.ok && (
        <WatchlistChanges changes={watchChanges}
                          previousDate={watchHistory?.previous?.date ?? null}
                          currentDate={result.meta.data_date} />
      )}

      <section className="index-view" aria-label="檢視模式">
        <div className="chart__ranges" role="toolbar" aria-label="切換檢視">
          <button type="button" aria-pressed={!indexInvesting} onClick={exitIndexView}>全部市場</button>
          <button type="button" aria-pressed={indexInvesting} onClick={enterIndexView}>指數投資</button>
        </div>
        {indexInvesting && !indexDataReady && (
          <p className="index-view__note" role="alert">
            目前的資料尚未包含追蹤指數資訊,指數投資檢視暫不可用;下一次每日更新後就會提供。
          </p>
        )}
        {indexInvesting && indexDataReady && (
          <p className="index-view__note" role="note">
            <strong>指數投資檢視</strong>:{INDEX_INVESTING_RULE}
            欄位改為長期報酬、年度總費用率、規模與風險,預設依五年報酬排序;
            點表頭可改依費用率或規模排序。這是篩選,不是推薦。
          </p>
        )}
      </section>

      <section className="dashboard-controls" aria-label="排行榜控制">
        <div className="dashboard-controls__section dashboard-controls__section--period">
          <div className="section-heading">
            <div>
              <p className="eyebrow">PERFORMANCE WINDOW</p>
              <h2>選擇排序期間</h2>
            </div>
            <span className="section-heading__hint">點擊表頭可切換升冪／降冪</span>
          </div>
          <PeriodTabs active={sortBy} onSelect={handlePeriodSelect} />
        </div>

        <div className={`dashboard-controls__section dashboard-controls__section--filters ${
          mobileFiltersOpen ? 'is-expanded' : 'is-collapsed'
        }`}>
          <div className="section-heading">
            <div>
              <p className="eyebrow">REFINE RESULTS</p>
              <h2>篩選市場</h2>
            </div>
            <div className="controls__actions">
              {activeFilters > 0 && (
                <button
                  type="button"
                  className="clear-filters"
                  onClick={clearAllFilters}
                >
                  清除 {activeFilters} 項篩選
                </button>
              )}
              <button
                type="button"
                className="mobile-filter-toggle"
                aria-expanded={mobileFiltersOpen}
                aria-controls="market-filter-options"
                aria-label={mobileFiltersOpen ? '收合進階篩選' : '展開進階篩選'}
                onClick={() => setMobileFiltersOpen((open) => !open)}
              >
                篩選{activeFilters > 0 && <span>{activeFilters}</span>}
              </button>
              <ColumnPicker
                selected={prefs.visibleColumns}
                onChange={handleColumnsChange}
                selectedRisk={prefs.visibleRisk}
                onRiskChange={(next) => setPrefs((p) => ({ ...p, visibleRisk: next }))}
              />
            </div>
          </div>
          <div id="market-filter-options" className="dashboard-controls__filter-body">
          <Filters
            categories={availableCategories}
            selected={categories}
            regions={availableRegions}
            selectedRegions={regions}
            onRegionsChange={setRegions}
            query={query}
            showLevered={prefs.showLevered}
            onCategoriesChange={setCategories}
            onQueryChange={setQuery}
            onShowLeveredChange={(v) => setPrefs((p) => ({ ...p, showLevered: v }))}
            watchlistCount={watchlist.length}
            onlyWatchlist={onlyWatchlist}
            onOnlyWatchlistChange={setOnlyWatchlist}
            minListingYears={minListingYears}
            minTurnoverMillions={minTurnoverMillions}
            maxDrawdownPercent={maxDrawdownPercent}
            onMinListingYearsChange={setMinListingYears}
            onMinTurnoverMillionsChange={setMinTurnoverMillions}
            onMaxDrawdownPercentChange={setMaxDrawdownPercent}
          />
          <FilterPresets presets={filterPresets}
            onSave={saveCurrentFilterPreset}
            onApply={applyFilterPreset}
            onDelete={(name) => {
              setFilterPresets(saveFilterPresets(filterPresets.filter((item) => item.name !== name)))
              setActionStatus(`已刪除篩選組合「${name}」`)
            }} />
          </div>
        </div>
      </section>

      <div className="ranking-heading" id="ranking-list">
        <div>
          <p className="eyebrow">MARKET RANKING</p>
          <h2>{PERIOD_LABELS[sortBy]}績效排行榜</h2>
        </div>
        <p><strong>{rows.length}</strong> / {allRows.length} 檔</p>
      </div>

      <RankingTable
        rows={rows}
        visibleColumns={prefs.visibleColumns}
        sortBy={sortBy}
        onSortChange={setSortBy}
        visibleRisk={prefs.visibleRisk}
        compareSelected={compare}
        onCompareToggle={(code) => setCompare((s) => toggleCompare(s, code))}
        watchlist={watchlist}
        onWatchlistToggle={handleWatchlistToggle}
        onClearFilters={clearAllFilters}
      />

      {actionStatus && (
        <div className="action-toast" role="status" aria-live="polite">
          <span aria-hidden="true">✓</span>
          <p>{actionStatus}</p>
          <button type="button" aria-label="關閉通知" onClick={() => setActionStatus('')}>×</button>
        </div>
      )}

      {compare.length > 0 && (
        <div className="compare-bar">
          <span className="compare-bar__codes compare-bar__summary">
            已選 {compare.length} / {MAX_COMPARE}:{compare.join('、')}
            {compare.length >= MAX_COMPARE && '(已達上限)'}
          </span>
          {compare.length >= 2 ? (
            <a href={hashFor({ name: 'compare', codes: compare })}>比較這 {compare.length} 檔</a>
          ) : (
            <span className="compare-bar__codes compare-bar__hint">再選一檔即可比較</span>
          )}
          <button type="button" className="is-ghost" onClick={() => setCompare([])}>
            清除
          </button>
        </div>
      )}

      <footer>
        {/* 組成單一字串:拆成多個 JSX 節點會讓 getByText 的正則比對不到,
            而且螢幕閱讀器也會把它讀成斷開的片段。 */}
        <p>
          {`報酬皆為含息總報酬 · 夏普值使用無風險利率 ${
            formatPercent(result.meta.risk_free_rate).replace('+', '')
          } · 「—」代表該期間資料不足`}
        </p>
      </footer>
    </main>
  )
}
