"""逐檔的資料品質檢查與 metadata(計劃書 DATA-01)。

## 原則

門檻觸發只代表「值得看一眼」,不是錯誤的證明。實測 00715L(布蘭特原油正2)
在 2026-03-09 單日 +62% 是真實行情,不是資料錯誤。所以每個旗標都帶等級:

- info:說明性質,例如資料來源、無成交日。不影響任何數字的使用。
- warning:可能影響判讀,例如歷史晚於掛牌日、資料多日未更新、單日大幅變動。
  數字照常發布,但畫面上要看得到這個提醒。
- critical:幾乎可以確定數字是錯的 —— 「跳空倍率貼合整數分割比、新水位留下來了」,
  而且**無法用官方分割紀錄排除**。這類標的不進排行名次,也不進回測,直到資料修正。

  官方紀錄是必要的第二道判準:00887 在 2024-10-14 溢價崩解單日 −51%,倍率 2.04、
  新價位持續,四項特徵全中,但證交所沒有任何分割紀錄 —— 那是真實行情。
  所以對已依官方紀錄還原的序列(finmind),只有跳空落在官方分割日附近(代表還原
  沒有生效)才是 critical;其餘一律降為 warning。舊的 Yahoo 序列沒有經過官方紀錄
  還原,無從排除,維持 critical。

檢查的是**實際用來計算指標的那條序列**(已還原),不是原始價 ——
原始價在分割與除息日本來就會跳,檢查它只會產生一堆假警報。

重複日期、亂序、非正價格在結構上不可能出現(prices 表的主鍵是 (code, date),
PriceRecord 拒絕非正價格),但這裡仍然檢查:資料來自外部,結構保證只在
寫入路徑上成立,讀出來再驗一次的成本幾乎是零。
"""
from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from statistics import median

from .models import PriceRecord

LARGE_MOVE = 0.35
"""還原後單日變動超過此幅度即列為候選。與 sources/yahoo.MAX_PLAUSIBLE_DAILY_MOVE
同一個數字、同一個理由:台股單日漲跌幅上限 10%(槓桿 20%),但追蹤海外商品
或指數的 ETF 不受限。"""

SPLIT_TOLERANCE = 0.03

SPLIT_DATE_WINDOW = 15
"""跳空日與官方分割恢復買賣日的容許差距(日曆天)。停止買賣期間約一到兩週。"""
"""跳空倍率與整數分割比的容許誤差。分割當天市場也在動,不能要求剛好。"""

PERSISTENCE_WINDOW = 5

STALE_DAYS = 7
"""最後一筆價格比全站基準日早超過此日曆天數即提醒。超過 cli.INACTIVE_AFTER_DAYS
的已視為下市、不發布,不會走到這裡。"""

HISTORY_GAP_DAYS = 30

MISSING_DAYS_WARNING = 0.10
"""近一年缺價的交易日比例超過此值即升為 warning。少量缺價多半是無成交日。"""


@dataclass
class Flag:
    type: str
    level: str
    message: str
    date: date | None = None
    review: dict | None = None
    """人工查核結論(config/quality_reviews.yaml)。有的話等級降為 info。"""

    def to_json(self) -> dict:
        out = {"type": self.type, "level": self.level, "message": self.message,
               "date": self.date.isoformat() if self.date else None}
        if self.review:
            out["review"] = self.review
        return out


@dataclass
class Quality:
    source: str
    adjustment: str
    first_date: date | None
    last_date: date | None
    flags: list[Flag] = field(default_factory=list)

    @property
    def status(self) -> str:
        levels = {f.level for f in self.flags}
        if "critical" in levels:
            return "excluded"
        if "warning" in levels:
            return "warning"
        return "ok"

    def to_json(self) -> dict:
        return {
            "status": self.status,
            "source": self.source,
            "adjustment": self.adjustment,
            "currency": "TWD",
            "return_basis": "total_return",
            "first_date": self.first_date.isoformat() if self.first_date else None,
            "last_date": self.last_date.isoformat() if self.last_date else None,
            "flags": [f.to_json() for f in self.flags],
        }


SOURCE_LABELS = {
    "finmind": ("finmind", "computed"),
    # 全球 ETF:FinMind 的美股價格附資料商還原價,本站不自行還原。
    "finmind_us": ("finmind_us", "vendor"),
}
"""prices 表的來源 → (來源, 還原方式)。不在表內的都是舊的 Yahoo 回補資料。"""


def assess(
    prices: Sequence[PriceRecord],
    *,
    base_date: date,
    listing_date: date | None,
    source: str | None,
    market_days: Sequence[date] = (),
    split_dates: Sequence[date] = (),
    reviews: Sequence[Mapping] = (),
) -> Quality:
    """檢查一檔 ETF 已還原的價格序列。

    `market_days` 是全市場的交易日曆(多數 ETF 都有價格的日子),
    用來找出這檔缺價的交易日。`split_dates` 是這檔的官方分割恢復買賣日。
    """
    src, adjustment = SOURCE_LABELS.get(source or "", ("yahoo", "vendor"))
    q = Quality(source=src, adjustment=adjustment,
                first_date=prices[0].date if prices else None,
                last_date=prices[-1].date if prices else None)
    if not prices:
        q.flags.append(Flag("no_data", "critical", "沒有任何價格資料"))
        return q

    if src == "yahoo":
        q.flags.append(Flag(
            "legacy_source", "info",
            "價格歷史來自舊的 Yahoo 回補,尚未改用自行還原的序列;"
            "回補之後的除息可能未還原,報酬可能偏低"))

    _check_structure(prices, q)
    _check_coverage(prices, q, base_date, listing_date)
    _check_moves(prices, q, verified=src == "finmind", split_dates=split_dates)
    _check_missing_days(prices, q, market_days)
    apply_reviews(q, reviews)
    return q


VERDICT_LABELS = {
    "real_move": "已確認為真實行情",
    "no_trade": "已確認為當日無成交",
    "cumulative": "已確認為相隔多日的累積變動",
}


def apply_reviews(q: Quality, reviews: Sequence[Mapping]) -> None:
    """套用人工查核:同代號、同旗標類型(有指定日期時日期也要相同)的旗標降為 info。

    只降級,不刪除 —— 查核過的事情仍然看得到,只是不再被當成待處理。
    critical 不在可降級之列:幾乎確定錯誤的數字要修資料,不是寫一段說明。
    """
    for flag in q.flags:
        if flag.level == "critical":
            continue
        for r in reviews:
            if r.get("type") != flag.type:
                continue
            rdate = r.get("date")
            if rdate is not None and (flag.date is None or str(rdate) != flag.date.isoformat()):
                continue
            flag.level = "info"
            flag.review = {"verdict": r.get("verdict"), "note": r.get("note"),
                           "reviewed_at": str(r.get("reviewed_at"))}
            flag.message = f"{flag.message}({VERDICT_LABELS.get(r.get('verdict'), '已人工確認')}:{r.get('note')})"
            break


def load_reviews(path) -> dict[str, list[dict]]:
    """依代號分組的查核紀錄。檔案不存在時回傳空。"""
    import yaml
    from pathlib import Path
    p = Path(path)
    if not p.exists():
        return {}
    out: dict[str, list[dict]] = {}
    for item in yaml.safe_load(p.read_text(encoding="utf-8")) or []:
        out.setdefault(str(item["code"]), []).append(item)
    return out


def _check_structure(prices: Sequence[PriceRecord], q: Quality) -> None:
    dates = [p.date for p in prices]
    if any(b <= a for a, b in zip(dates, dates[1:])):
        q.flags.append(Flag("unordered", "critical", "價格日期重複或未依序排列"))
    if any(p.close <= 0 or p.adj_close <= 0 for p in prices):
        q.flags.append(Flag("non_positive", "critical", "含有非正數的價格"))


def _check_coverage(prices: Sequence[PriceRecord], q: Quality,
                    base_date: date, listing_date: date | None) -> None:
    first, last = prices[0].date, prices[-1].date
    if listing_date and (first - listing_date).days > HISTORY_GAP_DAYS:
        q.flags.append(Flag(
            "history_gap", "warning",
            f"價格歷史自 {first} 起,晚於掛牌日 {listing_date};"
            "此日之前的期間報酬不提供", first))
    lag = (base_date - last).days
    if lag > STALE_DAYS:
        q.flags.append(Flag(
            "stale", "warning",
            f"最後一筆價格是 {last},比全站資料日期 {base_date} 早 {lag} 天", last))


def _check_moves(prices: Sequence[PriceRecord], q: Quality, *, verified: bool,
                 split_dates: Sequence[date]) -> None:
    for i in range(1, len(prices)):
        prev, cur = prices[i - 1].adj_close, prices[i].adj_close
        change = cur / prev - 1.0
        if abs(change) <= LARGE_MOVE:
            continue
        ratio = cur / prev if cur > prev else prev / cur
        snapped = _snap(ratio)
        near_split = any(abs((prices[i].date - d).days) <= SPLIT_DATE_WINDOW
                         for d in split_dates)
        if snapped is not None and _persisted(prices, i) and (not verified or near_split):
            q.flags.append(Flag(
                "suspected_split", "critical",
                f"{prices[i].date} 單日 {change:+.1%},倍率 {ratio:.2f} 接近 {snapped}:1 "
                "且新價位持續 —— 疑似未還原的分割,相關報酬不可信",
                prices[i].date))
        elif snapped is not None and _persisted(prices, i):
            q.flags.append(Flag(
                "large_move", "warning",
                f"{prices[i].date} 單日 {change:+.1%},倍率 {ratio:.2f} 接近 {snapped}:1 且新價位持續,"
                "但官方無分割紀錄 —— 可能是真實行情(例如溢價崩解),尚未確認",
                prices[i].date))
        else:
            gap = (prices[i].date - prices[i - 1].date).days
            # 冷門標的可能好幾個月沒成交;那時的「單日」變動其實是整段期間的累積。
            span = (f"距前一筆價格({prices[i - 1].date}){gap} 天,可能是期間累積變動"
                    if gap > 10 else "可能是真實行情")
            q.flags.append(Flag(
                "large_move", "warning",
                f"{prices[i].date} 變動 {change:+.1%},超過 {LARGE_MOVE:.0%} 的檢查門檻;"
                f"{span},尚未確認", prices[i].date))


def _snap(ratio: float) -> int | None:
    for n in range(2, 21):
        if abs(ratio / n - 1) <= SPLIT_TOLERANCE:
            return n
    return None


def _persisted(prices: Sequence[PriceRecord], i: int) -> bool:
    """跳空之後的價位是留在新水位,還是回到舊水位?(同 sources/yahoo 的判準)"""
    after = [p.adj_close for p in prices[i + 1: i + 1 + PERSISTENCE_WINDOW]]
    before = [p.adj_close for p in prices[max(0, i - PERSISTENCE_WINDOW): i]]
    if len(after) < 3 or len(before) < 3:
        return False
    level, new, old = median(after), prices[i].adj_close, median(before)
    return abs(level / new - 1) < abs(level / old - 1)


def _check_missing_days(prices: Sequence[PriceRecord], q: Quality,
                        market_days: Sequence[date]) -> None:
    if not market_days:
        return
    have = {p.date for p in prices}
    last = prices[-1].date
    since = max(prices[0].date, last - timedelta(days=365))
    expected = [d for d in market_days if since <= d <= last]
    if not expected:
        return
    missing = [d for d in expected if d not in have]
    if not missing:
        return
    share = len(missing) / len(expected)
    q.flags.append(Flag(
        "missing_days", "warning" if share > MISSING_DAYS_WARNING else "info",
        f"近一年 {len(expected)} 個交易日中有 {len(missing)} 天沒有價格"
        f"({share:.0%}),多半是當日無成交", missing[-1]))


def summarize(qualities: Mapping[str, Quality], data_date: date) -> dict:
    """全站的品質報告(data/quality.json)。列出確認的問題與未確認的候選。"""
    by_status: dict[str, int] = {"ok": 0, "warning": 0, "excluded": 0}
    by_type: dict[str, int] = {}
    issues = []
    reviewed = []
    for code in sorted(qualities):
        q = qualities[code]
        by_status[q.status] = by_status.get(q.status, 0) + 1
        for f in q.flags:
            by_type[f.type] = by_type.get(f.type, 0) + 1
        if q.status != "ok":
            issues.append({"code": code, "status": q.status,
                           "flags": [f.to_json() for f in q.flags if f.level != "info"]})
        done = [f.to_json() for f in q.flags if f.review]
        if done:
            reviewed.append({"code": code, "flags": done})
    return {
        "data_date": data_date.isoformat(),
        "etf_count": len(qualities),
        "by_status": by_status,
        "by_flag": dict(sorted(by_type.items())),
        # issues 是待確認的候選;reviewed 是已人工查核的(見 config/quality_reviews.yaml)。
        "issues": issues,
        "reviewed": reviewed,
    }
