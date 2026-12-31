from datetime import date, timedelta

import pytest

from alpha_track.adjust import adjust_prices
from alpha_track.metrics.returns import total_return
from alpha_track.metrics.risk import max_drawdown
from alpha_track.models import DividendRecord, PriceRecord, SplitRecord
from alpha_track.quality import assess, summarize

BASE = date(2026, 12, 30)


def series(closes, start=date(2026, 1, 5), code="X"):
    return [PriceRecord(code=code, date=start + timedelta(days=i), open=c, high=c,
                        low=c, close=c, volume=1, adj_close=c)
            for i, c in enumerate(closes)]


def types(q):
    return [f.type for f in q.flags]


def test_clean_series_is_ok():
    q = assess(series([10, 10.1, 10.2]), base_date=date(2026, 1, 8),
               listing_date=date(2026, 1, 5), source="finmind")
    assert q.status == "ok" and q.flags == []
    j = q.to_json()
    assert j["source"] == "finmind" and j["adjustment"] == "computed"
    assert j["currency"] == "TWD" and j["return_basis"] == "total_return"
    assert j["first_date"] == "2026-01-05" and j["last_date"] == "2026-01-07"


def test_legacy_source_is_informational_only():
    q = assess(series([10, 10.1]), base_date=date(2026, 1, 6),
               listing_date=None, source=None)
    assert types(q) == ["legacy_source"]
    assert q.status == "ok"
    assert q.to_json()["adjustment"] == "vendor"


def test_history_gap_and_stale_are_warnings():
    q = assess(series([10, 10.1]), base_date=BASE,
               listing_date=date(2020, 1, 1), source="finmind")
    assert set(types(q)) == {"history_gap", "stale"}
    assert q.status == "warning"


def test_unadjusted_split_is_critical_and_excludes_the_etf():
    """4:1 分割沒有還原:價格一天變成四分之一,而且留在新水位。
    舊的 Yahoo 序列沒有經過官方紀錄還原,無從排除。"""
    q = assess(series([100] * 6 + [25.2] * 6), base_date=date(2026, 1, 16),
               listing_date=None, source=None)
    assert "suspected_split" in types(q)
    assert q.status == "excluded"


def test_a_jump_near_an_official_split_means_adjustment_failed():
    prices = series([100] * 6 + [25.2] * 6)
    q = assess(prices, base_date=date(2026, 1, 16), listing_date=None,
               source="finmind", split_dates=[prices[6].date])
    assert q.status == "excluded"


def test_a_split_like_crash_without_an_official_split_is_only_a_warning():
    """00887 2024-10-14 溢價崩解 −51%:倍率 2.04、新價位持續,但官方沒有分割紀錄。"""
    q = assess(series([22.15] * 6 + [10.86, 9.13, 8.53, 8.21, 8.37, 8.4]),
               base_date=date(2026, 1, 16), listing_date=None, source="finmind")
    assert "suspected_split" not in types(q)
    assert q.status == "warning"
    assert "官方無分割紀錄" in q.flags[0].message


def test_a_real_large_move_that_reverts_is_only_a_candidate():
    """00715L 2026-03-09 單日 +62% 是真實行情 —— 門檻觸發不是錯誤的證明。"""
    q = assess(series([10, 10, 10, 10, 16.2, 11, 10.5, 10.2]),
               base_date=date(2026, 1, 12), listing_date=None, source="finmind")
    assert "suspected_split" not in types(q)
    assert "large_move" in types(q)
    assert q.status == "warning"


def test_missing_days_against_the_market_calendar():
    prices = series([10] * 10)
    market = [p.date for p in prices] + [date(2026, 1, 16)]
    one = [p for p in prices if p.date != date(2026, 1, 9)]
    q = assess(one, base_date=date(2026, 1, 14), listing_date=None,
               source="finmind", market_days=market)
    flag = next(f for f in q.flags if f.type == "missing_days")
    assert flag.level == "info", "剛好 10% 不超過門檻;少量缺價多半是無成交日"
    assert "1 天" in flag.message
    two = [p for p in one if p.date != date(2026, 1, 10)]
    q = assess(two, base_date=date(2026, 1, 14), listing_date=None,
               source="finmind", market_days=market)
    assert next(f for f in q.flags if f.type == "missing_days").level == "warning"


def test_summary_lists_non_ok_issues():
    ok = assess(series([10, 10.1]), base_date=date(2026, 1, 6),
                listing_date=None, source="finmind")
    bad = assess(series([100] * 6 + [25] * 6), base_date=date(2026, 1, 16),
                 listing_date=None, source=None)
    report = summarize({"A": ok, "B": bad}, BASE)
    assert report["by_status"] == {"ok": 1, "warning": 0, "excluded": 1}
    assert [i["code"] for i in report["issues"]] == ["B"]


# --- 計劃書 DATA-01 的人工 fixture ------------------------------------------


def test_a_4_to_1_split_with_unchanged_value_is_not_a_75_percent_loss():
    raw = series([100, 100, 25, 25])
    split = [SplitRecord("X", raw[2].date, 100, 25)]
    adj = adjust_prices(raw, [], split)
    assert total_return(adj[0].adj_close, adj[-1].adj_close) == pytest.approx(0.0)
    assert max_drawdown([p.adj_close for p in adj]) == pytest.approx(0.0)
    q = assess(adj, base_date=raw[-1].date, listing_date=None, source="finmind")
    assert q.status == "ok"


def test_dividends_are_not_counted_twice_in_total_return():
    """前一日 50、配 2 元、除息日開在 48:經濟價值沒變,總報酬應為 0 ——
    若在還原價之外再加一次配息,會變成 +4%。"""
    raw = series([50, 48])
    adj = adjust_prices(raw, [DividendRecord("X", raw[1].date, None, 2.0)], [])
    assert total_return(adj[0].adj_close, adj[-1].adj_close) == pytest.approx(0.0)


def test_reviews_downgrade_matching_flags_to_info_with_the_reason():
    prices = series([10, 10, 10, 10, 16.2, 11, 10.5, 10.2])
    reviews = [{"code": "X", "type": "large_move", "date": prices[4].date.isoformat(),
                "verdict": "real_move", "note": "原始收盤與成交量確認", "reviewed_at": "2026-12-31"}]
    q = assess(prices, base_date=date(2026, 1, 12), listing_date=None, source="finmind", reviews=reviews)
    assert q.status == "ok"
    flag = next(f for f in q.flags if f.type == "large_move")
    assert flag.level == "info" and flag.review["verdict"] == "real_move"
    assert "已確認為真實行情" in flag.message
    report = summarize({"X": q}, BASE)
    assert report["issues"] == [] and report["reviewed"][0]["code"] == "X"


def test_reviews_with_another_date_do_not_apply_and_critical_is_never_downgraded():
    prices = series([10, 10, 10, 10, 16.2, 11, 10.5, 10.2])
    other = [{"type": "large_move", "date": "2000-01-01", "verdict": "real_move", "note": "x"}]
    assert assess(prices, base_date=date(2026, 1, 12), listing_date=None, source="finmind",
                  reviews=other).status == "warning"
    split = series([100] * 6 + [25.2] * 6)
    any_review = [{"type": "suspected_split", "verdict": "real_move", "note": "x"}]
    assert assess(split, base_date=date(2026, 1, 16), listing_date=None, source=None,
                  reviews=any_review).status == "excluded"


def test_large_move_after_a_long_gap_says_so():
    from datetime import timedelta
    a = series([4.49] * 6)
    b = [PriceRecord(code="X", date=a[-1].date + timedelta(days=1000 + i), open=2.32, high=2.32,
                     low=2.32, close=2.32, volume=1, adj_close=2.32) for i in range(6)]
    q = assess(a + b, base_date=b[-1].date, listing_date=None, source="finmind")
    msg = next(f.message for f in q.flags if f.type in ("large_move",))
    assert "1000 天" in msg and "累積" in msg


def test_shipped_review_file_loads():
    from pathlib import Path
    from alpha_track.quality import load_reviews
    reviews = load_reviews(Path(__file__).resolve().parents[2] / "config" / "quality_reviews.yaml")
    assert "00715L" in reviews and all("note" in r for rs in reviews.values() for r in rs)
