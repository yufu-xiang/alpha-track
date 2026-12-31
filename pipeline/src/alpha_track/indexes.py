"""同指數 ETF 分組(計劃書 IDX-01)。

## 判定規則(寧可漏判,不要誤判)

1. 追蹤指數名稱**正規化後完全相同**。正規化只做無歧義的處理:去空白與 HTML 換行、
   全形轉半形、「臺」統一為「台」。不做模糊比對 —— 「臺灣50指數」與
   「富時臺灣證券交易所臺灣50指數」實際上是同一個指數的不同寫法,但也可能
   不是,無法從字串判斷時就不歸為同一組。
2. **排除主動式 ETF**(代號結尾 A 或 D)。它們在官方清單上列的是績效參考指數,
   不是追蹤目標:00994A 與 0050 列的是同一個字串,但一個在追蹤、一個在打敗它。
3. **槓桿/反向屬性必須相同**。00631L(正 2)與 00632R(反 1)在 TWSE 清單上
   都寫「臺灣50指數」,但追蹤目標是兩個不同的日報酬倍數指數。
"""
from __future__ import annotations

import re
import unicodedata
from collections.abc import Mapping, Sequence
from datetime import date

from .compute import EtfMetrics
from .models import EtfProfile

ACTIVE = re.compile(r"[AD]$")


def normalize_index_name(name: str | None) -> str | None:
    if not name:
        return None
    text = re.sub(r"<br\s*/?>", "", name, flags=re.IGNORECASE)
    text = unicodedata.normalize("NFKC", text).replace("臺", "台")
    text = re.sub(r"\s+", "", text)
    return text or None


def benchmark_id(profile: EtfProfile) -> str | None:
    """標準化的目標指數識別碼;主動式或沒有追蹤指數者為 None。"""
    if ACTIVE.search(profile.code):
        return None
    name = normalize_index_name(profile.tracking_index)
    if name is None:
        return None
    kind = "L" if profile.is_leveraged else "R" if profile.is_inverse else "1"
    return f"{kind}:{name}"


def build_index_groups(
    data_date: date,
    rows: Sequence[tuple[EtfProfile, EtfMetrics, float]],
    qualities: Mapping[str, dict] | None = None,
) -> dict:
    """indexes.json:兩檔以上追蹤同一指數的分組,附上比較所需的欄位。"""
    groups: dict[str, list[tuple[EtfProfile, EtfMetrics]]] = {}
    for profile, metrics, _close in rows:
        bid = benchmark_id(profile)
        if bid is not None:
            groups.setdefault(bid, []).append((profile, metrics))

    out = []
    for bid, members in sorted(groups.items()):
        if len(members) < 2:
            continue
        first = members[0][0]
        out.append({
            "id": bid,
            "name": first.tracking_index,
            "leveraged": first.is_leveraged,
            "inverse": first.is_inverse,
            "members": [_member(p, m, (qualities or {}).get(p.code))
                        for p, m in sorted(members, key=lambda x: x[0].code)],
        })
    return {
        "data_date": data_date.isoformat(),
        # 目標指數的歷史報酬沒有免費、可合法再散布的來源,追蹤差異與追蹤誤差
        # 因此不提供(見 docs/optimization-progress.md 的 IDX-01)。
        "tracking_metrics_available": False,
        "groups": out,
    }


def _member(p: EtfProfile, m: EtfMetrics, quality: dict | None) -> dict:
    return {
        "code": p.code,
        "name": p.name,
        "issuer": p.issuer,
        "listing_date": p.listing_date.isoformat() if p.listing_date else None,
        "data_start": m.data_start.isoformat() if m.data_start else None,
        "expense_ratio": p.expense_ratio,
        "expense_year": p.expense_year,
        "fund_size": m.fund_size,
        "avg_turnover": m.avg_turnover,
        "premium_discount": m.premium_discount,
        "premium_sample": m.premium_sample,
        "dividend_yield": m.dividend_yield,
        "returns": {k: m.returns.get(k) for k in ("Y1", "Y3", "Y5", "Y10")},
        "quality_status": quality["status"] if quality else None,
    }
