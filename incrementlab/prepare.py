"""Convert Criteo Uplift v2.1 gzip into chunked Parquet with a stratified 70/15/15 split."""
from __future__ import annotations

import json
import math
import time
from pathlib import Path

import numpy as np
import pandas as pd

from .config import RAW, PROCESSED, load_config

FEATURES = [f"f{i}" for i in range(12)]


def build():
    cfg = load_config()
    raw = RAW / cfg["source"]["file"]
    out = RAW.parent / "interim" / "criteo_split"
    out.mkdir(parents=True, exist_ok=True)
    for old in out.glob("*.parquet"):
        old.unlink()
    dtypes = {c: "float32" for c in FEATURES}
    dtypes.update({"treatment": "int8", "conversion": "int8", "visit": "int8", "exposure": "int8"})
    stats = {}
    sum_feat = {0: np.zeros(12), 1: np.zeros(12)}
    sumsq_feat = {0: np.zeros(12), 1: np.zeros(12)}
    n_feat = {0: 0, 1: 0}
    n_total = 0
    t0 = time.time()
    reader = pd.read_csv(raw, dtype=dtypes, chunksize=1_500_000)
    for i, ch in enumerate(reader):
        rng = np.random.default_rng(42 + i)
        u = rng.random(len(ch))
        ch["split"] = np.where(u < 0.70, "train", np.where(u < 0.85, "valid", "test"))
        ch.to_parquet(out / f"part_{i:02d}.parquet", index=False)
        for sp in ("train", "valid", "test"):
            for tr in (0, 1):
                g = ch[(ch["split"] == sp) & (ch["treatment"] == tr)]
                d = stats.setdefault(f"{sp}:{tr}", {"n": 0, "visits": 0, "conversions": 0, "exposures": 0})
                d["n"] += int(len(g))
                d["visits"] += int(g["visit"].sum())
                d["conversions"] += int(g["conversion"].sum())
                d["exposures"] += int(g["exposure"].sum())
        for tr in (0, 1):
            g = ch[ch["treatment"] == tr]
            if len(g):
                arr = g[FEATURES].to_numpy(dtype=np.float64)
                sum_feat[tr] += arr.sum(axis=0)
                sumsq_feat[tr] += (arr ** 2).sum(axis=0)
                n_feat[tr] += len(g)
        n_total += len(ch)
        print(f"chunk {i}: rows={len(ch)} treatment_rate={ch['treatment'].mean():.3f} visit={ch['visit'].mean():.4f} elapsed={time.time()-t0:.1f}s", flush=True)
    out_json = {"n_total": int(n_total), "by_split": {}}
    for sp in ("train", "valid", "test"):
        t, c = stats[f"{sp}:1"], stats[f"{sp}:0"]
        out_json["by_split"][sp] = {
            "treated_n": t["n"], "control_n": c["n"], "treated_share": round(t["n"] / (t["n"] + c["n"]), 4),
            "treated_visit_rate": round(t["visits"] / t["n"], 5), "control_visit_rate": round(c["visits"] / c["n"], 5),
            "treated_conversion_rate": round(t["conversions"] / t["n"], 6), "control_conversion_rate": round(c["conversions"] / c["n"], 6),
            "treated_exposure_rate": round(t["exposures"] / t["n"], 5), "control_exposure_rate": round(c["exposures"] / c["n"], 5),
        }

    def ate_from(t, c, outcome):
        key = "visits" if outcome == "visit" else "conversions"
        pt, pc = t[key] / t["n"], c[key] / c["n"]
        diff = pt - pc
        se = math.sqrt(pt * (1 - pt) / t["n"] + pc * (1 - pc) / c["n"])
        return {"treated_rate": round(pt, 6), "control_rate": round(pc, 6), "ate": round(diff, 6), "se": round(se, 6), "ci_low": round(diff - 1.96 * se, 6), "ci_high": round(diff + 1.96 * se, 6), "relative_lift": round(diff / pc, 4)}

    t_test, c_test = stats["test:1"], stats["test:0"]
    t_all = {k: sum(stats[f"{sp}:1"][k] for sp in ("train", "valid", "test")) for k in ("n", "visits", "conversions", "exposures")}
    c_all = {k: sum(stats[f"{sp}:0"][k] for sp in ("train", "valid", "test")) for k in ("n", "visits", "conversions", "exposures")}
    out_json["ate"] = {"test": {"visit": ate_from(t_test, c_test, "visit"), "conversion": ate_from(t_test, c_test, "conversion")}, "full": {"visit": ate_from(t_all, c_all, "visit"), "conversion": ate_from(t_all, c_all, "conversion")}}
    bal = []
    for j, f in enumerate(FEATURES):
        mt = sum_feat[1][j] / n_feat[1]
        mc = sum_feat[0][j] / n_feat[0]
        vt = max(sumsq_feat[1][j] / n_feat[1] - mt * mt, 0)
        vc = max(sumsq_feat[0][j] / n_feat[0] - mc * mc, 0)
        smd = (mt - mc) / math.sqrt((vt + vc) / 2 + 1e-12)
        bal.append({"feature": f, "mean_treated": round(mt, 4), "mean_control": round(mc, 4), "smd": round(smd, 4)})
    out_json["balance"] = bal
    out_json["max_abs_smd"] = round(max(abs(b["smd"]) for b in bal), 4)
    out_json["raw"] = {"bytes": raw.stat().st_size, "sha256": cfg["source"]["sha256"]}
    out_json["source"] = cfg["source"]
    PROCESSED.mkdir(parents=True, exist_ok=True)
    (PROCESSED / "experiment_stats.json").write_text(json.dumps(out_json, ensure_ascii=False, indent=2), encoding="utf-8")
    print(json.dumps({k: out_json[k] for k in ("n_total", "by_split", "ate", "max_abs_smd")}, ensure_ascii=False, indent=2))
    return out_json


if __name__ == "__main__":
    build()
