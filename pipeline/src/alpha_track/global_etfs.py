"""全球 ETF 與多幣別(計劃書 GLOBAL-01)。

## 資料

- 價格:FinMind `USStockPrice`(免費、不需 token)。含資料商的 `Adj_Close`(已調整配息與
  分割的總報酬序列),本站**不自行還原** —— 品質欄位的 adjustment 標為 vendor。
- 匯率:FinMind `TaiwanExchangeRate`(臺灣銀行牌告),取即期買賣中價。即期為 0 的列
  (實測 2006-01-02)略過,不改用現金匯率頂替。

## 換算規則

台幣價值 = 原幣價格 × **當天或之前最近一筆**匯率。不用之後的匯率,也不用最新匯率回填歷史;
價格日期早於第一筆匯率時,該日沒有台幣價值(待估值),而不是 0。

時差:美股收盤是台北時間隔天清晨,而臺銀牌告以台北日期記錄。同一個日期的價格與匯率
相差約半天,這是換算上的近似,於前端揭露。

## 股息預扣

資料商的還原價假設配息全額再投入。非美國稅務居民的美股配息通常被預扣,實際到手的
含息報酬會低於這條序列;本站不假設任何個人稅率,只在前端提示。
"""
from __future__ import annotations

import logging
from bisect import bisect_right
from collections.abc import Callable, Mapping, Sequence
from dataclasses import dataclass
from datetime import date
from pathlib import Path

import yaml

from .metrics.returns import cagr, total_return, years_between
from .models import Period, PriceRecord
from .periods import period_start
from .quality import assess

logger = logging.getLogger(__name__)

US_PRICE_URL = ("https://api.finmindtrade.com/api/v4/data"
                "?dataset=USStockPrice&data_id={code}&start_date=2000-01-01")
FX_URL = ("https://api.finmindtrade.com/api/v4/data"
          "?dataset=TaiwanExchangeRate&data_id={currency}&start_date=2000-01-01")

PERIODS = (Period.M1, Period.M3, Period.YTD, Period.Y1, Period.Y3, Period.Y5, Period.Y10)


@dataclass(frozen=True)
class GlobalEtf:
    code: str
    market: str
    currency: str
    name: str
    category: str | None
    region: str | None

    @property
    def id(self) -> str:
        return f"{self.market}:{self.code}"


def load_global_config(path: Path) -> list[GlobalEtf]:
    raw = yaml.safe_load(path.read_text(encoding="utf-8")) or {}
    return [GlobalEtf(code=str(code), market=str(v["market"]), currency=str(v["currency"]),
                      name=str(v["name"]), category=v.get("category"), region=v.get("region"))
            for code, v in raw.items()]


def _check(payload: dict) -> list[dict]:
    if payload.get("status") not in (None, 200):
        raise ValueError(f"FinMind 查詢未成功:{payload.get('msg')}")
    return payload.get("data") or []


def parse_us_prices(payload: dict, code: str) -> list[tuple[date, float, float]]:
    """(日期, 收盤, 資料商還原價)。非正值略過。"""
    out = []
    for item in _check(payload):
        if str(item.get("stock_id", "")).strip() != code:
            continue
        close, adj = item.get("Close"), item.get("Adj_Close")
        if not isinstance(close, (int, float)) or not isinstance(adj, (int, float)):
            continue
        if close <= 0 or adj <= 0:
            continue
        out.append((date.fromisoformat(item["date"]), float(close), float(adj)))
    return sorted(out)


def parse_fx(payload: dict) -> list[tuple[date, float]]:
    """(日期, 即期買賣中價)。即期為 0 的列略過。"""
    out = []
    for item in _check(payload):
        buy, sell = item.get("spot_buy"), item.get("spot_sell")
        if not isinstance(buy, (int, float)) or not isinstance(sell, (int, float)) or buy <= 0 or sell <= 0:
            continue
        out.append((date.fromisoformat(item["date"]), (buy + sell) / 2))
    return sorted(out)


def convert(prices: Sequence[tuple[date, float]], fx: Sequence[tuple[date, float]]
            ) -> list[tuple[date, float]]:
    """原幣 → 台幣,用當天或之前最近一筆匯率;之前沒有匯率的日期不輸出。"""
    fx_dates = [d for d, _ in fx]
    out = []
    for d, v in prices:
        i = bisect_right(fx_dates, d)
        if i == 0:
            continue
        out.append((d, v * fx[i - 1][1]))
    return out


def period_returns(series: Sequence[tuple[date, float]], base: date) -> dict[str, float | None]:
    days = [d for d, _ in series]
    by_date = dict(series)
    out: dict[str, float | None] = {}
    for p in PERIODS:
        start = period_start(base, p, days) if days else None
        end = max((d for d in days if d <= base), default=None)
        if start is None or end is None or start == end:
            out[p.value] = None
            continue
        ret = total_return(by_date[start], by_date[end])
        if p in (Period.Y3, Period.Y5, Period.Y10):
            ann = cagr(ret, years_between(start, end))
            out[f"{p.value}_annualized"] = ann
        out[p.value] = ret
    return out


def build_global(
    etfs: Sequence[GlobalEtf],
    prices: Mapping[str, list[tuple[date, float, float]]],
    fx: Mapping[str, list[tuple[date, float]]],
    data_date: date,
) -> tuple[dict, dict[str, dict]]:
    """回傳 (global.json, {檔名: 明細})。只輸出有價格的標的。"""
    rows, details = [], {}
    for etf in etfs:
        series = prices.get(etf.id)
        rates = fx.get(etf.currency)
        if not series or not rates:
            continue
        local = [(d, adj) for d, _close, adj in series]
        twd = convert(local, rates)
        records = [PriceRecord(code=etf.id, date=d, open=c, high=c, low=c, close=c, volume=0,
                               adj_close=a) for d, c, a in series]
        quality = assess(records, base_date=max(data_date, series[-1][0]), listing_date=None,
                         source="finmind_us").to_json()
        quality["currency"] = etf.currency
        base = series[-1][0]
        rows.append({
            "id": etf.id, "code": etf.code, "market": etf.market, "currency": etf.currency,
            "name": etf.name, "category": etf.category, "region": etf.region,
            "close": series[-1][1], "last_date": base.isoformat(),
            "data_start": series[0][0].isoformat(),
            "twd_start": twd[0][0].isoformat() if twd else None,
            "returns_local": period_returns(local, base),
            "returns_twd": period_returns(twd, base),
            "quality": quality,
        })
        rate_by_date = dict(convert([(d, 1.0) for d, _ in local], rates))
        kept = [(d, c, a) for d, c, a in series if d in rate_by_date]
        start = kept[0][0] if kept else None
        details[etf.id.replace(":", "_")] = {
            "id": etf.id, "name": etf.name, "currency": etf.currency,
            "series": {
                "start": start.isoformat() if start else None,
                "days": [(d - start).days for d, _, _ in kept] if start else [],
                "close": [round(c, 4) for _, c, _ in kept],
                "adj": [round(a, 4) for _, _, a in kept],
                "fx": [round(rate_by_date[d], 4) for d, _, _ in kept],
            },
        }
    last_fx = {c: {"date": r[-1][0].isoformat(), "rate": round(r[-1][1], 4)}
               for c, r in fx.items() if r}
    return ({
        "data_date": data_date.isoformat(),
        "base_currency": "TWD",
        "fx_source": "臺灣銀行牌告即期買賣中價(經 FinMind TaiwanExchangeRate)",
        "fx_last": last_fx,
        "etfs": rows,
    }, details)


def run_global(
    config_path: Path, out_dir: Path, data_date: date,
    fetch: Callable[[str], dict], write: Callable[[Path, object], None],
) -> None:
    """抓取並輸出。任一步失敗就保留上一版檔案,不覆寫成空資料。"""
    etfs = load_global_config(config_path)
    if not etfs:
        return
    fx: dict[str, list[tuple[date, float]]] = {}
    for currency in sorted({e.currency for e in etfs}):
        try:
            fx[currency] = parse_fx(fetch(FX_URL.format(currency=currency)))
        except Exception as exc:
            logger.warning("%s 匯率取得失敗,保留上一版全球 ETF 資料:%s", currency, exc)
            return
    prices: dict[str, list[tuple[date, float, float]]] = {}
    for etf in etfs:
        try:
            prices[etf.id] = parse_us_prices(fetch(US_PRICE_URL.format(code=etf.code)), etf.code)
        except Exception as exc:
            logger.warning("%s 價格取得失敗,保留上一版全球 ETF 資料:%s", etf.id, exc)
            return
    summary, details = build_global(etfs, prices, fx, data_date)
    if not summary["etfs"]:
        logger.warning("全球 ETF 沒有任何可用資料,保留上一版")
        return
    for name, detail in details.items():
        write(out_dir / "global" / f"{name}.json", detail)
    write(out_dir / "global.json", summary)
