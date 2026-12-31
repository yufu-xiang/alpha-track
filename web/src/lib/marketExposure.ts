/**
 * 資產配置的市場曝險。
 *
 * 曝險 = Σ(比重 × 曝險倍數)。例如 0050 50% + 現金 50% → 股票市場曝險 50%;
 * 00631L(正 2)50% + 現金 50% → 100%;0050 70% + 00632R(反 1)30% → 40%。
 *
 * 分類只用可靠的 metadata:分類表(category)、槓桿/反向旗標、地區,
 * 以及名稱中的倍數(「正2」「反1/反一」)與標的關鍵字(債、期貨商品)。
 * 判斷不了的(多資產/平衡型、特別股)單獨列出,不硬算進股票或債券。
 *
 * 槓桿/反向 ETF 追蹤的是「單日」倍數,持有超過一天,實際累積曝險會偏離名目倍數;
 * 這裡算的是當下的名目曝險。
 */

export type ExposureClass = 'equity' | 'bond' | 'commodity' | 'preferred' | 'mixed' | 'cash'

export const CLASS_LABELS: Record<ExposureClass, string> = {
  equity: '股票', bond: '債券', commodity: '商品/外匯', preferred: '特別股',
  mixed: '多資產(未拆解)', cash: '現金',
}

export interface ExposureAsset {
  code: string
  name: string
  category: string | null
  region: string | null
  isLeveraged: boolean
  isInverse: boolean
}

export interface AssetExposure {
  assetClass: ExposureClass
  /** 曝險倍數:一般 1、正 2 為 2、反 1 為 −1、現金 0 */
  multiplier: number
  /** 股票的市場:台股、海外或兩者皆有 */
  market: 'taiwan' | 'overseas' | 'mixed' | null
}

export const CASH_CODES = new Set(['CASH', '現金'])

const COMMODITY = /原油|石油|黃金|白銀|黃豆|銅|美元|日圓|布蘭特/

export function classify(asset: ExposureAsset): AssetExposure {
  if (CASH_CODES.has(asset.code)) return { assetClass: 'cash', multiplier: 0, market: null }
  const name = asset.name
  let multiplier = 1
  if (asset.isLeveraged || asset.isInverse) {
    const m = /(正|反)\s*([0-9一二三])/.exec(name)
    const n = m ? ({ 一: 1, 二: 2, 三: 3 } as Record<string, number>)[m[2]!] ?? Number(m[2]) : null
    multiplier = asset.isInverse ? -(n ?? 1) : (n ?? 2)
  }
  let assetClass: ExposureClass
  if (asset.category === '債券型' || /債/.test(name) && (asset.isLeveraged || asset.isInverse)) assetClass = 'bond'
  else if (asset.category === '期貨信託' || ((asset.isLeveraged || asset.isInverse) && (name.startsWith('期') || COMMODITY.test(name)))) assetClass = 'commodity'
  else if (asset.category === '特別股') assetClass = 'preferred'
  else if (asset.category === '多資產') assetClass = 'mixed'
  // 主動式:代號結尾 D 是主動債券型,A 是主動股票型(T 為平衡型,分類表已歸多資產)。
  else if (asset.category === '主動型') assetClass = /D$/.test(asset.code) ? 'bond' : 'equity'
  else assetClass = 'equity'
  const regions = (asset.region ?? '').split('、').map((r) => r.trim()).filter(Boolean)
  const market = assetClass !== 'equity' ? null
    : regions.length === 0 ? null
    : regions.every((r) => r === '台灣') ? 'taiwan'
    : regions.includes('台灣') ? 'mixed' : 'overseas'
  return { assetClass, multiplier, market }
}

export interface ExposureRow extends AssetExposure {
  code: string
  name: string
  weight: number
  /** 比重 × 倍數 */
  exposure: number
}

export interface ExposureSummary {
  rows: ExposureRow[]
  /** 各資產類別的淨曝險(Σ 比重 × 倍數) */
  net: Record<ExposureClass, number>
  /** 股票總曝險(多空都算正值):有反向 ETF 時與淨曝險不同 */
  equityGross: number
  /** 股票淨曝險依市場拆分 */
  equityByMarket: { taiwan: number; overseas: number; mixed: number; unknown: number }
  /** 比重合計(應為 1) */
  totalWeight: number
}

export function marketExposure(items: (ExposureAsset & { weight: number })[]): ExposureSummary {
  const total = items.reduce((s, i) => s + i.weight, 0)
  const norm = total > 0 ? total : 1
  const net: Record<ExposureClass, number> = { equity: 0, bond: 0, commodity: 0, preferred: 0, mixed: 0, cash: 0 }
  const byMarket = { taiwan: 0, overseas: 0, mixed: 0, unknown: 0 }
  let equityGross = 0
  const rows = items.map((item) => {
    const c = classify(item)
    const weight = item.weight / norm
    // 現金的倍數是 0,但「現金占多少」本身就是要看的數字,所以以比重記。
    const exposure = c.assetClass === 'cash' ? weight : weight * c.multiplier
    net[c.assetClass] += exposure
    if (c.assetClass === 'equity') {
      equityGross += Math.abs(exposure)
      byMarket[c.market ?? 'unknown'] += exposure
    }
    return { ...c, code: item.code, name: item.name, weight, exposure }
  })
  return { rows, net, equityGross, equityByMarket: byMarket, totalWeight: total }
}
