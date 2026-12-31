/**
 * 長期投資成本比較(計劃書 COST-01)。
 *
 * 用「假設的毛報酬」模擬兩組費率:每月資產先成長 (1+g)^(1/12),再依年費率
 * 扣除 1 − (1 − f)^(1/12) 的比例。費用每月從資產中扣除,與 ETF 內扣費用的實際運作一致。
 *
 * 這是假設情境,不是對真實 ETF 歷史的再扣費 —— 真實 ETF 的歷史報酬已經是扣完內扣費用的
 * 淨報酬,拿它再扣一次會重複計算。
 *
 * 投入時點:初始本金在第 0 個月初投入;每月追加在每個月初投入(第 1 個月起),
 * 投入時可另扣一次性的交易/換匯費率。
 */

export interface CostScenario {
  /** 年度總費用率(小數) */
  annualFee: number
  /** 每次投入的交易/換匯費率(小數),選填 */
  entryFee: number
}

export interface CostInput {
  initial: number
  monthly: number
  /** 假設的年化毛報酬(扣費前) */
  grossReturn: number
  years: number
}

export interface CostResult {
  invested: number
  finalValue: number
  /** 每月實際扣掉的年費金額加總(直接費用) */
  annualFeesPaid: number
  entryFeesPaid: number
  /** 每年底的資產 */
  path: number[]
}

export function simulateCost(input: CostInput, s: CostScenario): CostResult {
  const months = Math.round(input.years * 12)
  const growth = (1 + input.grossReturn) ** (1 / 12)
  const feeRate = 1 - (1 - s.annualFee) ** (1 / 12)
  let value = 0
  let invested = 0
  let annualFeesPaid = 0
  let entryFeesPaid = 0
  const path: number[] = [0]
  const deposit = (amount: number) => {
    if (amount <= 0) return
    invested += amount
    const fee = amount * s.entryFee
    entryFeesPaid += fee
    value += amount - fee
  }
  deposit(input.initial)
  path[0] = value
  for (let m = 1; m <= months; m += 1) {
    if (m > 1) deposit(input.monthly)
    value *= growth
    const fee = value * feeRate
    annualFeesPaid += fee
    value -= fee
    if (m % 12 === 0) path.push(value)
  }
  return { invested, finalValue: value, annualFeesPaid, entryFeesPaid, path }
}

export interface CostComparison {
  a: CostResult
  b: CostResult
  /** 期末資產差距(B − A):正值代表 B 較多 */
  finalGap: number
  /** 直接費用差距(A 付的 − B 付的) */
  directFeeGap: number
  /** 終值差距中,直接費用以外的部分 —— 被扣走的錢原本會繼續複利 */
  opportunityCost: number
}

export function compareCosts(input: CostInput, a: CostScenario, b: CostScenario): CostComparison {
  const ra = simulateCost(input, a)
  const rb = simulateCost(input, b)
  const directFeeGap = (ra.annualFeesPaid + ra.entryFeesPaid) - (rb.annualFeesPaid + rb.entryFeesPaid)
  const finalGap = rb.finalValue - ra.finalValue
  return { a: ra, b: rb, finalGap, directFeeGap, opportunityCost: finalGap - directFeeGap }
}

/** 不同費率下的期末資產,供敏感度表使用。 */
export function sensitivity(input: CostInput, fees: number[], entryFee = 0): { fee: number; finalValue: number }[] {
  return fees.map((fee) => ({ fee, finalValue: simulateCost(input, { annualFee: fee, entryFee }).finalValue }))
}
