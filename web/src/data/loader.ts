/**
 * 資料載入。
 *
 * 規格 §8.2:載入失敗時顯示明確錯誤,絕不呈現空白表格 ——
 * 空表格會被誤讀為「今天沒有任何 ETF」。
 */
import type { BenchmarkSeries, EtfDetail, MetaData, RankingsData } from '../types'
import { validateBenchmark, validateDetail, validateMeta, validateRankings } from './contract'

const BASE = import.meta.env.BASE_URL ?? '/'

export type LoadResult =
  | { ok: true; rankings: RankingsData; meta: MetaData }
  | { ok: false; error: string }

async function fetchJson<T>(path: string): Promise<T> {
  const resp = await fetch(`${BASE}data/${path}`)
  if (!resp.ok) throw new Error(`HTTP ${resp.status}`)
  return (await resp.json()) as T
}

export async function loadData(): Promise<LoadResult> {
  try {
    // 兩份都要成功才算成功:只有 meta 而沒有 rankings 會渲染成一張空表,
    // 而空表會被讀成「今天沒有任何 ETF」。
    const [rankings, meta] = await Promise.all([
      fetchJson<unknown>('rankings.json'),
      fetchJson<unknown>('meta.json'),
    ])
    const checkedRankings = validateRankings(rankings)
    const checkedMeta = validateMeta(meta)
    if (checkedRankings.data_date !== checkedMeta.data_date) {
      throw new Error(
        `資料版本不一致:rankings=${checkedRankings.data_date},meta=${checkedMeta.data_date}`,
      )
    }
    if (checkedRankings.etfs.length !== checkedMeta.etf_count) {
      throw new Error(
        `ETF 數量不一致:rankings=${checkedRankings.etfs.length},meta=${checkedMeta.etf_count}`,
      )
    }
    return { ok: true, rankings: checkedRankings, meta: checkedMeta }
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `資料載入失敗:${detail}` }
  }
}

export type DetailResult =
  | { ok: true; detail: EtfDetail; benchmark: BenchmarkSeries | null }
  | { ok: false; error: string }

export async function loadMeta(): Promise<MetaData | null> {
  try {
    return validateMeta(await fetchJson<unknown>('meta.json'))
  } catch {
    return null
  }
}

/**
 * 個股頁資料。基準線失敗不影響主體 —— 少一條疊加線,不是少一頁。
 */
export async function loadDetail(code: string): Promise<DetailResult> {
  let detail: EtfDetail
  try {
    detail = validateDetail(
      await fetchJson<unknown>(`etf/${encodeURIComponent(code)}.json`),
    )
  } catch (err) {
    const detailMsg = err instanceof Error ? err.message : String(err)
    return { ok: false, error: `找不到 ${code} 的資料:${detailMsg}` }
  }
  let benchmark: BenchmarkSeries | null = null
  try {
    benchmark = validateBenchmark(await fetchJson<unknown>('benchmark.json'))
  } catch {
    // 基準線是加分項,拿不到就不疊加,不要因此讓整頁失敗。
  }
  return { ok: true, detail, benchmark }
}

export function daysSince(iso: string, now: Date = new Date()): number {
  const then = new Date(`${iso}T00:00:00+08:00`)
  const diff = now.getTime() - then.getTime()
  return Math.floor(diff / 86_400_000)
}

const detailCache = new Map<string, Promise<DetailResult>>()

/**
 * 同一次瀏覽內重複使用個股資料。回測與穿透分析會一次要好幾檔,
 * 反覆切換參數時不該重新下載同一份檔案。失敗的不快取,下次再試。
 */
export function loadDetailCached(code: string): Promise<DetailResult> {
  const key = code.toUpperCase()
  const hit = detailCache.get(key)
  if (hit) return hit
  const pending = loadDetail(key).then((result) => {
    if (!result.ok) detailCache.delete(key)
    return result
  })
  detailCache.set(key, pending)
  return pending
}

export interface IndexMember {
  code: string
  name: string
  issuer: string | null
  listing_date: string | null
  data_start: string | null
  expense_ratio: number | null
  expense_year: number | null
  fund_size: number | null
  avg_turnover: number | null
  premium_discount: number | null
  premium_sample: number
  dividend_yield: number | null
  returns: { Y1: number | null; Y3: number | null; Y5: number | null; Y10: number | null }
  quality_status: string | null
}

export interface IndexGroup {
  id: string
  name: string
  leveraged: boolean
  inverse: boolean
  members: IndexMember[]
}

export interface IndexesData {
  data_date: string
  tracking_metrics_available: boolean
  groups: IndexGroup[]
}

let indexesCache: Promise<IndexesData | null> | null = null

/** 同指數分組。舊版部署沒有這份檔案時回傳 null,呼叫端顯示「暫不提供」。 */
export function loadIndexes(): Promise<IndexesData | null> {
  if (!indexesCache) {
    indexesCache = fetchJson<unknown>('indexes.json').then((raw) => {
      const value = raw as Partial<IndexesData>
      if (!value || typeof value.data_date !== 'string' || !Array.isArray(value.groups)) {
        throw new Error('indexes.json 格式錯誤')
      }
      return value as IndexesData
    }).catch(() => {
      indexesCache = null
      return null
    })
  }
  return indexesCache
}

export interface GlobalReturns {
  M1: number | null; M3: number | null; YTD: number | null; Y1: number | null
  Y3: number | null; Y5: number | null; Y10: number | null
  Y3_annualized?: number | null; Y5_annualized?: number | null; Y10_annualized?: number | null
}

export interface GlobalEtfRow {
  /** 市場:代號,例如 US:VT。不與台股代號混用。 */
  id: string
  code: string
  market: string
  currency: string
  name: string
  category: string | null
  region: string | null
  close: number
  last_date: string
  data_start: string
  /** 第一個有匯率可換算台幣的日期 */
  twd_start: string | null
  returns_local: GlobalReturns
  returns_twd: GlobalReturns
  quality: import('../types').DataQuality | null
}

export interface GlobalData {
  data_date: string
  base_currency: string
  fx_source: string
  fx_last: Record<string, { date: string; rate: number }>
  etfs: GlobalEtfRow[]
}

export interface GlobalDetail {
  id: string
  name: string
  currency: string
  /** adj 為原幣的資料商還原價;fx 為同日(或之前最近一筆)的匯率 */
  series: { start: string | null; days: number[]; close: number[]; adj: number[]; fx: number[] }
}

let globalCache: Promise<GlobalData | null> | null = null

/** 全球 ETF 清單。舊版部署沒有這份檔案時回傳 null。 */
export function loadGlobal(): Promise<GlobalData | null> {
  if (!globalCache) {
    globalCache = fetchJson<unknown>('global.json').then((raw) => {
      const v = raw as Partial<GlobalData>
      if (!v || typeof v.data_date !== 'string' || !Array.isArray(v.etfs)
        || typeof v.fx_last !== 'object' || v.fx_last === null
        || !v.etfs.every((e) => typeof e?.id === 'string' && typeof e.close === 'number'
          && typeof e.currency === 'string' && typeof e.returns_twd === 'object')) {
        throw new Error('global.json 格式錯誤')
      }
      return v as GlobalData
    }).catch(() => { globalCache = null; return null })
  }
  return globalCache
}

export async function loadGlobalDetail(id: string): Promise<GlobalDetail | null> {
  try {
    const raw = await fetchJson<unknown>(`global/${encodeURIComponent(id.replace(':', '_'))}.json`)
    const v = raw as GlobalDetail
    const s = v?.series
    if (!s || !Array.isArray(s.days) || s.adj.length !== s.days.length || s.fx.length !== s.days.length) {
      throw new Error('格式錯誤')
    }
    return v
  } catch {
    return null
  }
}
