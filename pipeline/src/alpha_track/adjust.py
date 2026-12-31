"""由原始收盤價自行計算還原股價。

## 為什麼不用 Yahoo 的 adjclose

實測三種安靜的錯誤,全都會讓長期報酬變成 null 或錯的數字:

1. **分割不一定有還原。** 00715L 在 2025-12 反分割(1:2),Yahoo 的 adjclose
   沒有調整,價格一天翻倍。舊做法只能把分割前的歷史整段丟掉,
   於是 8 檔 ETF 沒有三年、五年報酬。
2. **歷史本身會不見。** 00972 在 2025-01 掛牌,Yahoo 只剩最近 21 筆。
3. **回補之後的除息沒有還原。** 每日增量來自證交所的原始收盤價,
   而 Yahoo 的還原只做到回補那天;之後的每一次除息都被當成下跌
   (0056 在 2026-10-22 除息 1.72 元,一年報酬因此少算約 4%)。

改成「原始價 + 配息 + 分割」自己算,三個問題一起消失,而且之後再有
除息或分割,只要那筆紀錄進了資料庫,下一次匯出就自動正確。

## 方法

由新到舊回推累積倍率,最新一天的還原價等於原始價(與 Yahoo 的慣例相同):

- 除息日 t、配息 D:t 之前的價格乘上 (P − D) / P,P 是 t 前一個交易日的
  原始收盤。這正是證交所的除息參考價公式。
- 分割恢復買賣日 t:t 之前的價格乘上分割倍率(見 SplitRecord.factor)。

回傳兩種尺度:
- `close`:只做分割還原。與配息金額、證交所除權息前收盤價可以直接相除,
  股息再投入試算與走勢圖用它(見 export._dividend_rows)。
- `adj_close`:分割與配息都還原。所有報酬與風險指標用它。
"""
from __future__ import annotations

from bisect import bisect_left
from collections.abc import Sequence
from dataclasses import replace

from .models import DividendRecord, PriceRecord, SplitRecord


def adjust_prices(
    prices: Sequence[PriceRecord],
    dividends: Sequence[DividendRecord],
    splits: Sequence[SplitRecord],
) -> list[PriceRecord]:
    """`prices` 必須是**原始**價格(close 與 adj_close 相同),依日期排序。"""
    rows = sorted(prices, key=lambda p: p.date)
    if not rows:
        return []

    # 事件日不一定是交易日(資料缺一天、或來源晚一天才有那筆價格)。
    # 把事件掛到「當天或之後的第一個交易日」,倍率才會套到正確的區段。
    days = [p.date for p in rows]

    split_at: dict[int, float] = {}
    for s in splits:
        i = bisect_left(days, s.date)
        # 落在序列第一天(或之前)的事件,沒有更早的價格需要調整。
        if 0 < i < len(rows):
            split_at[i] = split_at.get(i, 1.0) * s.factor
    paid_at: dict[int, float] = {}
    for d in dividends:
        i = bisect_left(days, d.ex_date)
        if d.amount > 0 and 0 < i < len(rows):
            paid_at[i] = paid_at.get(i, 0.0) + d.amount

    out: list[PriceRecord] = []
    split_mult = 1.0
    total_mult = 1.0
    for i in range(len(rows) - 1, -1, -1):
        r = rows[i]
        out.append(replace(
            r,
            open=r.open * split_mult, high=r.high * split_mult,
            low=r.low * split_mult, close=r.close * split_mult,
            adj_close=r.close * total_mult,
        ))
        if i == 0:
            break
        # 事件發生在第 i 天:第 i-1 天(含)以前的價格都要換算。
        if i in paid_at:
            prev = rows[i - 1].close
            amount = paid_at[i]
            # 配息大於等於前一日收盤只可能是資料錯誤(單位、代號錯置)。
            # 套用的話倍率變成零或負數,整段歷史全毀;略過比較安全。
            if 0 < amount < prev:
                total_mult *= (prev - amount) / prev
        if i in split_at:
            split_mult *= split_at[i]
            total_mult *= split_at[i]
    out.reverse()
    return out
