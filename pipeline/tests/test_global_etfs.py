import json
from datetime import date
from pathlib import Path

from alpha_track.global_etfs import (
    build_global, convert, load_global_config, parse_fx, parse_us_prices, period_returns, run_global,
)

FIXTURES = Path(__file__).parent / "fixtures"
ROOT = Path(__file__).resolve().parents[2]


def load(name):
    return json.loads((FIXTURES / name).read_text(encoding="utf-8"))


def test_shipped_config_uses_market_qualified_ids():
    etfs = load_global_config(ROOT / "config" / "global_etfs.yaml")
    assert {e.id for e in etfs} >= {"US:VT", "US:VOO", "US:BND"}
    assert all(e.currency == "USD" for e in etfs)


def test_parse_real_fixtures():
    prices = parse_us_prices(load("finmind_us_price_bnd.json"), "BND")
    assert prices and prices[0][1] > 0 and prices[0][2] > 0
    fx = parse_fx(load("finmind_fx_usd.json"))
    assert fx and 25 < fx[0][1] < 40


def test_zero_spot_rates_are_skipped_not_replaced():
    fx = parse_fx({"status": 200, "data": [
        {"date": "2006-01-02", "spot_buy": 0.0, "spot_sell": 0.0, "cash_buy": 32.4, "cash_sell": 33.0},
        {"date": "2006-01-03", "spot_buy": 32.0, "spot_sell": 32.2}]})
    assert fx == [(date(2006, 1, 3), 32.1)]


def test_conversion_uses_rate_on_or_before_the_date_never_later():
    """美元標的原幣價格不變、美元兌台幣升值 10%:台幣報酬為 10%;沒有匯率的日子待估值。"""
    prices = [(date(2026, 1, 1), 100.0), (date(2026, 1, 2), 100.0), (date(2027, 1, 4), 100.0)]
    fx = [(date(2026, 1, 2), 30.0), (date(2027, 1, 1), 33.0)]
    twd = convert(prices, fx)
    assert twd == [(date(2026, 1, 2), 3000.0), (date(2027, 1, 4), 3300.0)]
    assert abs(twd[-1][1] / twd[0][1] - 1.1) < 1e-12
    r = period_returns(twd, date(2027, 1, 4))
    assert abs(r["Y1"] - 0.1) < 1e-12


def test_build_and_run_keep_previous_files_on_failure(tmp_path):
    written = {}

    def write(path, data):
        written[str(path.relative_to(tmp_path))] = data

    def fetch(url):
        if "TaiwanExchangeRate" in url:
            return load("finmind_fx_usd.json")
        if "data_id=BND" in url:
            return load("finmind_us_price_bnd.json")
        raise RuntimeError("down")

    cfg = tmp_path / "g.yaml"
    cfg.write_text("BND: { market: US, currency: USD, name: Bond, category: 債券型, region: 美國 }\n",
                   encoding="utf-8")
    run_global(cfg, tmp_path, date(2026, 12, 31), fetch, write)
    summary = written["global.json"]
    row = summary["etfs"][0]
    assert row["id"] == "US:BND"
    assert row["quality"]["adjustment"] == "vendor" and row["quality"]["currency"] == "USD"
    assert "global/US_BND.json" in written
    detail = written["global/US_BND.json"]
    assert len(detail["series"]["fx"]) == len(detail["series"]["adj"])

    written.clear()
    cfg.write_text("VT: { market: US, currency: USD, name: VT }\n", encoding="utf-8")
    run_global(cfg, tmp_path, date(2026, 12, 31), fetch, write)
    assert written == {}, "價格取得失敗時不覆寫上一版"


def test_build_skips_etfs_without_data():
    from alpha_track.global_etfs import GlobalEtf
    etf = GlobalEtf("VT", "US", "USD", "VT", None, None)
    summary, details = build_global([etf], {}, {"USD": [(date(2026, 1, 1), 30.0)]}, date(2026, 12, 31))
    assert summary["etfs"] == [] and details == {}
