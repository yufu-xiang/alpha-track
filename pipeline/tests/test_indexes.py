from datetime import date

from alpha_track.compute import EtfMetrics
from alpha_track.indexes import benchmark_id, build_index_groups, normalize_index_name
from alpha_track.models import EtfProfile


def prof(code, index, lev=False, inv=False):
    return EtfProfile(code=code, name=code, listing_date=None, exchange="TWSE",
                      tracking_index=index, is_leveraged=lev, is_inverse=inv)


def test_normalization_is_conservative():
    assert normalize_index_name("臺灣50指數") == normalize_index_name("台灣 50指數")
    assert normalize_index_name("ＮＹＳＥ　ＦａｃｔＳｅｔ") == "NYSEFactSet"
    assert normalize_index_name("富時臺灣證券交易所臺灣50指數") != normalize_index_name("臺灣50指數")
    assert normalize_index_name("") is None


def test_active_etfs_and_different_leverage_are_never_peers():
    """00994A 列的是績效參考指數;00631L 與 00632R 寫同一個字串卻是不同目標。"""
    assert benchmark_id(prof("00994A", "臺灣50指數")) is None
    assert benchmark_id(prof("00631L", "臺灣50指數", lev=True)) \
        != benchmark_id(prof("00632R", "臺灣50指數", inv=True))


def test_groups_need_at_least_two_members():
    rows = [(prof("0050", "富時臺灣證券交易所臺灣50指數"), EtfMetrics(code="0050"), 1.0),
            (prof("006208", "富時臺灣證券交易所臺灣50指數"), EtfMetrics(code="006208"), 1.0),
            (prof("00994A", "富時臺灣證券交易所臺灣50指數"), EtfMetrics(code="00994A"), 1.0),
            (prof("0056", "臺灣高股息指數"), EtfMetrics(code="0056"), 1.0)]
    for _, m, _ in rows:
        m.returns = {"Y1": 0.1}
    out = build_index_groups(date(2026, 12, 30), rows, {"0050": {"status": "ok"}})
    assert out["tracking_metrics_available"] is False
    assert len(out["groups"]) == 1
    g = out["groups"][0]
    assert [m["code"] for m in g["members"]] == ["0050", "006208"]
    assert g["members"][0]["quality_status"] == "ok"
    assert g["members"][1]["quality_status"] is None
    assert g["members"][0]["returns"]["Y1"] == 0.1
