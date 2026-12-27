"""Audit nested top-K strategies using only aggregate treatment and event counts.

Each row covers a disjoint 1 percentage-point rank band. Prefix summation
recovers a budget curve; grouping neighbouring rows gives the outcomes for
the extra units admitted when moving from one review capacity to the next.
"""

from __future__ import annotations

import json
import math
from statistics import NormalDist

import numpy as np

from .config import INTERIM, PROCESSED, load_config

MODELS = ("response", "t_learner", "x_learner")
Z95 = NormalDist().inv_cdf(0.975)


def rank_counts(scores, assignment, outcome):
    """Stable ordering and round-to-nearest boundaries match _policy_table."""
    w, y = np.asarray(assignment), np.asarray(outcome)
    n = len(w)
    if w.ndim != 1 or y.shape != w.shape or n < 100:
        raise ValueError("Expected aligned test vectors with at least 100 units")
    if not (np.isin(w, (0, 1)).all() and np.isin(y, (0, 1)).all()):
        raise ValueError("Only binary assignments and outcomes are supported")
    cuts = [round(n * (i / 100)) for i in range(51)]
    result = {"test_n": n, "columns": ["treated_n", "treated_events", "control_n", "control_events"], "models": {}}
    for model in MODELS:
        score = np.asarray(scores[model])
        if score.shape != w.shape or not np.isfinite(score).all():
            raise ValueError(f"Invalid ranking for {model}")
        order = np.argsort(-score, kind="stable")[:cuts[-1]]
        counts = []
        for start, stop in zip(cuts, cuts[1:]):
            indices = order[start:stop]
            treated = w[indices] == 1
            outcomes = y[indices]
            counts.append([int(treated.sum()), int(outcomes[treated].sum()),
                           int((~treated).sum()), int(outcomes[~treated].sum())])
        result["models"][model] = counts
    return result


def _wilson(events, size):
    p = events / size
    adjust = Z95 ** 2 / size
    center = (p + adjust / 2) / (1 + adjust)
    width = Z95 * math.sqrt((p * (1 - p) + adjust / 4) / size) / (1 + adjust)
    return max(0.0, center - width), min(1.0, center + width)


def band_summary(counts):
    """Newcombe's independent-proportions interval (Wilson, no continuity correction)."""
    nt, et, nc, ec = map(int, counts)
    if not 0 <= et <= nt or not 0 <= ec <= nc:
        raise ValueError("Event counts must be within arm totals")
    row = {"n": nt + nc, "treated_n": nt, "treated_events": et, "control_n": nc, "control_events": ec}
    if not nt or not nc:
        return {**row, "uplift": None, "ci_low": None, "ci_high": None}
    t, c = et / nt, ec / nc
    t_lo, t_hi = _wilson(et, nt)
    c_lo, c_hi = _wilson(ec, nc)
    delta = t - c
    return {
        **row, "uplift": round(delta, 9),
        "ci_low": round(delta - math.hypot(t - t_lo, c_hi - c), 9),
        "ci_high": round(delta + math.hypot(t_hi - t, c - c_lo), 9),
    }


def capacity_report(counts, result, k_grid):
    """Fail closed if a score cache no longer matches the released test rankings."""
    n = counts["test_n"]
    if n != result["n"]["test"]:
        raise ValueError("Stale capacity counts: test population changed")
    cuts = [round(k * 100) for k in k_grid]
    if cuts != sorted(set(cuts)) or not cuts or cuts[0] < 1 or cuts[-1] > 50:
        raise ValueError("Expected strictly increasing capacities in [1%, 50%]")
    bands, curves = {}, {}
    for model in MODELS:
        rows = np.asarray(counts["models"][model], dtype=np.int64)
        if rows.shape != (50, 4) or (rows < 0).any() or (rows[:, 1::2] > rows[:, ::2]).any():
            raise ValueError(f"Invalid assignment or event counts for {model}")
        prefix = np.vstack([np.zeros(4, dtype=np.int64), rows.cumsum(axis=0)])
        curve = []
        for k in range(1, 51):
            nt, et, nc, ec = map(int, prefix[k])
            if nt + nc != round(n * (k / 100)):
                raise ValueError(f"Inconsistent capacity size for {model} at {k}%")
            if k >= 2:
                if not nt or not nc:
                    raise ValueError("Need both arms for a budget scenario")
                curve.append({"k": k / 100, "n_target": nt + nc,
                              "per100k": round((et / nt - ec / nc) * 100000, 5)})
        curves[model] = curve
        bands[model] = []
        for left, right in zip([0] + cuts, cuts):
            original = next(r for r in result["policy"] if r["model"] == model and r["k"] == right / 100)
            check = band_summary(prefix[right])
            if (check["treated_n"] != original["treated_n"] or check["control_n"] != original["control_n"]
                    or abs(check["uplift"] - original["uplift"]) > 5.01e-7):
                raise ValueError(f"Stale ranking for {model} at {right}%")
            band = band_summary(prefix[right] - prefix[left])
            bands[model].append({"from_pct": left, "to_pct": right, **band})
    return {"bands": bands, "curves": curves, "interval": "Newcombe-Wilson 95%"}


def save_counts(result, scores, w, y):
    counts = rank_counts(scores, w, y)
    capacity_report(counts, result, load_config()["k_grid"])
    path = PROCESSED / f"capacity_{result['outcome']}.json"
    path.write_text(json.dumps(counts, separators=(",", ":")) + "\n", encoding="utf-8")


if __name__ == "__main__":
    for metric in ("visit", "conversion"):
        output = json.loads((PROCESSED / f"uplift_{metric}.json").read_text(encoding="utf-8"))
        with np.load(INTERIM / f"test_scores_{metric}.npz", allow_pickle=False) as data:
            save_counts(output, data, data["w"], data["y"])
        print(f"{metric}: checked all top-K boundaries and wrote disjoint counts")
