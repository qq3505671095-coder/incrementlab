"""Experiment checks, response models, T/X-learners, Qini evaluation and policy curves."""

from __future__ import annotations

import gc
import json
import time

import lightgbm as lgb
import numpy as np
import pandas as pd
import pyarrow.parquet as pq
from sklearn.metrics import average_precision_score, brier_score_loss, roc_auc_score

from .config import INTERIM, PROCESSED, load_config

FEATURES = [f"f{i}" for i in range(12)]


def _auc(y, p):
    return float(roc_auc_score(y, p)) if len(np.unique(y)) == 2 else float("nan")


def _qini(score, treatment, outcome, grid):
    """Return cumulative incremental outcome and per-100k targeted uplift at population fractions."""
    order = np.argsort(-score, kind="mergesort")
    w = treatment[order].astype(np.float64)
    y = outcome[order].astype(np.float64)
    n = len(order)
    cum_t = np.cumsum(y * w)
    cum_c = np.cumsum(y * (1 - w))
    cnt_t = np.cumsum(w)
    cnt_c = np.cumsum(1 - w)
    idx = np.clip((np.asarray(grid) * n).astype(int) - 1, 1, n - 1)
    nt, nc = cnt_t[idx], cnt_c[idx]
    inc = cum_t[idx] - cum_c[idx] * (nt / np.maximum(nc, 1e-9))
    frac = (idx + 1) / n
    # Treated-equivalent uplift: what the selected group would gain if everyone in it were treated.
    per100k = inc / np.maximum(nt, 1.0) * 100000.0
    return {"frac": frac.tolist(), "inc": inc.tolist(), "per100k": per100k.tolist(), "n_target": (idx + 1).tolist(), "n_treated": nt.tolist()}


def _auuc(score, treatment, outcome, grid):
    q = _qini(score, treatment, outcome, grid)
    return float(np.trapezoid(q["inc"], np.array(q["frac"]) * len(score)) / len(score))


def _topk_uplift(score, treatment, outcome, k):
    m = max(1, int(round(len(outcome) * k)))
    order = np.argsort(-score, kind="mergesort")[:m]
    w = treatment[order]
    y = outcome[order]
    at = y[w == 1].mean() if (w == 1).any() else float("nan")
    ac = y[w == 0].mean() if (w == 0).any() else float("nan")
    return float(at - ac)


def _bootstrap_topk_and_diffs(scores, W, y, k_grid, n_boot=500, seed=42):
    """Fixed-ranking paired bootstrap (Poisson(1) weights) for test-set top-K uplift and model differences.

    Conditions on the trained model scores and resamples test-set users with replacement,
    preserving cross-model pairing on shared users while staying fast on millions of rows.
    """
    names = ["response", "t_learner", "x_learner"]
    pairs = [("x_learner", "response"), ("x_learner", "t_learner"), ("t_learner", "response")]
    n = len(y)
    w_f = W.astype(np.float64)
    y_f = y.astype(np.float64)
    orders = {name: np.argsort(-scores[name], kind="mergesort") for name in names}
    rng = np.random.default_rng(seed)

    ci_by_k = {}
    diff_rows = []
    for k in k_grid:
        m = max(1, int(round(n * k)))
        masks = {}
        union = np.zeros(n, dtype=bool)
        for name in names:
            mask = np.zeros(n, dtype=bool)
            mask[orders[name][:m]] = True
            masks[name] = mask
            union |= mask
        idx = np.flatnonzero(union)
        wt = w_f[idx]
        wc = 1.0 - wt
        yi = y_f[idx]
        # 4 columns per model: [m*w*y, m*w, m*(1-w)*y, m*(1-w)]
        mat = np.zeros((len(idx), len(names) * 4), dtype=np.float64)
        point = {}
        anal_se = {}
        for j, name in enumerate(names):
            mi = masks[name][idx].astype(np.float64)
            mt = mi * wt
            mc = mi * wc
            mat[:, 4 * j] = mt * yi
            mat[:, 4 * j + 1] = mt
            mat[:, 4 * j + 2] = mc * yi
            mat[:, 4 * j + 3] = mc
            nt, nc = mt.sum(), mc.sum()
            at = float((mt * yi).sum() / nt) if nt > 0 else float("nan")
            ac = float((mc * yi).sum() / nc) if nc > 0 else float("nan")
            point[name] = at - ac
            anal_se[name] = float(np.sqrt(at * (1 - at) / nt + ac * (1 - ac) / nc)) if (nt > 0 and nc > 0) else float("nan")

        boot_vals = np.zeros((n_boot, len(names)), dtype=np.float64)
        batch = 25 if len(idx) > 400_000 else 50
        pos = 0
        while pos < n_boot:
            b = min(batch, n_boot - pos)
            weights = rng.poisson(1.0, size=(b, len(idx))).astype(np.float64)
            sums = weights @ mat
            for j in range(len(names)):
                st = np.maximum(sums[:, 4 * j + 1], 1e-12)
                sc = np.maximum(sums[:, 4 * j + 3], 1e-12)
                boot_vals[pos : pos + b, j] = sums[:, 4 * j] / st - sums[:, 4 * j + 2] / sc
            pos += b

        k_key = f"{k:.2f}"
        ci_by_k[k_key] = {}
        for j, name in enumerate(names):
            arr = boot_vals[:, j]
            lo, hi = np.percentile(arr, [2.5, 97.5])
            est = float(point[name])
            rel_w = float((hi - lo) / abs(est)) if abs(est) > 1e-9 else None
            ci_by_k[k_key][name] = {
                "uplift": round(est, 6),
                "se": round(float(arr.std(ddof=1)), 6),
                "analytic_se": round(anal_se[name], 6),
                "ci_low": round(float(lo), 6),
                "ci_high": round(float(hi), 6),
                "rel_ci_width": round(rel_w, 3) if rel_w is not None else None,
            }
        idx_map = {name: j for j, name in enumerate(names)}
        for a, b_name in pairs:
            diffs = boot_vals[:, idx_map[a]] - boot_vals[:, idx_map[b_name]]
            lo, hi = np.percentile(diffs, [2.5, 97.5])
            est = float(point[a] - point[b_name])
            diff_rows.append(
                {
                    "k": float(k),
                    "model_a": a,
                    "model_b": b_name,
                    "diff": round(est, 6),
                    "se": round(float(diffs.std(ddof=1)), 6),
                    "ci_low": round(float(lo), 6),
                    "ci_high": round(float(hi), 6),
                    "prob_positive": round(float((diffs > 0).mean()), 3),
                    "crosses_zero": bool(lo <= 0 <= hi),
                }
            )
    return {
        "method": f"fixed-ranking paired bootstrap (Poisson(1), B={n_boot}, seed={seed}) on test split; conditions on trained model scores",
        "n_boot": int(n_boot),
        "seed": int(seed),
        "by_k": ci_by_k,
        "diffs": diff_rows,
    }


def _train_binary(X, y, Xv, yv, seed=42, n_jobs=-1, n_estimators=800, lr=0.06):
    model = lgb.LGBMClassifier(
        objective="binary",
        n_estimators=n_estimators,
        learning_rate=lr,
        num_leaves=63,
        min_child_samples=400,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_lambda=1.0,
        random_state=seed,
        n_jobs=n_jobs,
        verbose=-1,
    )
    model.fit(X, y, eval_set=[(Xv, yv)], eval_metric="auc", callbacks=[lgb.early_stopping(40, verbose=False)])
    return model


def _train_reg(X, y, Xv, yv, seed=42, n_jobs=-1):
    model = lgb.LGBMRegressor(
        objective="regression",
        n_estimators=500,
        learning_rate=0.05,
        num_leaves=63,
        min_child_samples=400,
        subsample=0.8,
        subsample_freq=1,
        colsample_bytree=0.8,
        reg_lambda=1.0,
        random_state=seed,
        n_jobs=n_jobs,
        verbose=-1,
    )
    model.fit(X, y, eval_set=[(Xv, yv)], eval_metric="l2", callbacks=[lgb.early_stopping(40, verbose=False)])
    return model


def _policy_table(scores, W, y, k_grid, base_ate):
    rows = []
    n = len(y)
    for k in k_grid:
        m = max(1, int(round(n * k)))
        for name, score in scores.items():
            order = np.argsort(-score, kind="mergesort")[:m]
            wt, wc = W[order], 1 - W[order]
            yt, yc = y[order], y[order]
            has_t, has_c = (wt == 1).any(), (wc == 1).any()
            at = float(yt[wt == 1].mean()) if has_t else float("nan")
            ac = float(yc[wc == 1].mean()) if has_c else float("nan")
            uplift = at - ac if (has_t and has_c) else float("nan")
            rows.append(
                {
                    "k": k,
                    "model": name,
                    "n_target": m,
                    "treated_n": int(wt.sum()),
                    "control_n": int(wc.sum()),
                    "treated_rate": round(float(at), 5) if has_t else None,
                    "control_rate": round(float(ac), 5) if has_c else None,
                    "uplift": round(float(uplift), 6) if (has_t and has_c) else None,
                    "per100k": round(float(uplift) * 100000.0, 1) if (has_t and has_c) else None,
                    "incremental_outcomes": round(float(uplift) * m, 1) if (has_t and has_c) else None,
                    "treated_share": round(float(wt.mean()), 4),
                }
            )
        rows.append(
            {
                "k": k,
                "model": "random",
                "n_target": m,
                "treated_n": None,
                "control_n": None,
                "treated_share": 0.85,
                "treated_rate": None,
                "control_rate": None,
                "uplift": round(float(base_ate), 6),
                "per100k": round(float(base_ate) * 100000.0, 1),
                "incremental_outcomes": round(float(base_ate) * m, 1),
            }
        )
    return rows


def _deciles(score, W, y):
    # Rank within each arm so every decile contains both treated and control users.
    frame = pd.DataFrame({"score": score, "w": W, "y": y})
    frame["pct"] = frame.groupby("w")["score"].rank(method="first", pct=True)
    # decile 1 = highest score within each arm
    frame["decile"] = 11 - np.minimum(10, np.ceil(frame["pct"] * 10)).astype(int)
    rows = []
    for i in range(1, 11):
        g = frame[frame["decile"] == i]
        if len(g) == 0:
            continue
        yt = g.loc[g["w"] == 1, "y"]
        yc = g.loc[g["w"] == 0, "y"]
        if len(yt) == 0 or len(yc) == 0:
            rows.append({"decile": i, "orders": int(len(g)), "treated_n": int(len(yt)), "control_n": int(len(yc)), "treated_rate": None, "control_rate": None, "uplift": None, "ci_low": None, "ci_high": None, "per100k": None})
            continue
        at, ac = float(yt.mean()), float(yc.mean())
        se = float(np.sqrt(at * (1 - at) / len(yt) + ac * (1 - ac) / len(yc)))
        rows.append(
            {
                "decile": i,
                "orders": int(len(g)),
                "treated_n": int(len(yt)),
                "control_n": int(len(yc)),
                "treated_rate": round(at, 5),
                "control_rate": round(ac, 5),
                "uplift": round(at - ac, 6),
                "ci_low": round(at - ac - 1.96 * se, 6),
                "ci_high": round(at - ac + 1.96 * se, 6),
                "per100k": round((at - ac) * 100000, 1),
            }
        )
    return rows


def _segments(score, X, W, y, features=FEATURES):
    rows = []
    for j, f in enumerate(features):
        col = X[:, j]
        edges = np.quantile(col, [0, 0.2, 0.4, 0.6, 0.8, 1.0])
        edges = np.unique(edges)
        if len(edges) < 3:
            continue
        for b in range(len(edges) - 1):
            lo, hi = edges[b], edges[b + 1]
            mask = (col >= lo) & (col <= hi if b == len(edges) - 2 else col < hi)
            wt, wc = W[mask], 1 - W[mask]
            yt, yc = y[mask][wt == 1], y[mask][wc == 1]
            if len(yt) < 200 or len(yc) < 50:
                continue
            at, ac = float(yt.mean()), float(yc.mean())
            se = float(np.sqrt(at * (1 - at) / len(yt) + ac * (1 - ac) / len(yc)))
            rows.append(
                {
                    "feature": f,
                    "bin": b + 1,
                    "low": round(float(lo), 4),
                    "high": round(float(hi), 4),
                    "n": int(mask.sum()),
                    "treated_n": int(len(yt)),
                    "control_n": int(len(yc)),
                    "treated_rate": round(at, 5),
                    "control_rate": round(ac, 5),
                    "uplift": round(at - ac, 6),
                    "ci_low": round(at - ac - 1.96 * se, 6),
                    "ci_high": round(at - ac + 1.96 * se, 6),
                    "per100k": round((at - ac) * 100000, 1),
                }
            )
    seg = pd.DataFrame(rows)
    seg.to_csv(PROCESSED / "uplift_segments.csv", index=False, encoding="utf-8")
    return seg


def run_uplift(outcome="visit", n_jobs=-1, seed=42):
    cfg = load_config()
    t0 = time.time()
    table = pq.read_table(INTERIM / "criteo_split")
    df = table.to_pandas()
    print(f"loaded {len(df):,} rows in {time.time()-t0:.1f}s", flush=True)
    split = df["split"].to_numpy()
    W_test = df.loc[split == "test", "treatment"].to_numpy().astype(np.int8)
    X = df[FEATURES].to_numpy(dtype=np.float32)
    y = df[outcome].to_numpy().astype(np.int8)
    w = df["treatment"].to_numpy().astype(np.int8)
    masks = {s: split == s for s in ("train", "valid", "test")}
    del df, table
    gc.collect()

    def arr(name):
        return X[masks[name]], w[masks[name]], y[masks[name]]

    X_tr, w_tr, y_tr = arr("train")
    X_va, w_va, y_va = arr("valid")
    X_te, w_te, y_te = arr("test")
    print(f"arrays ready: train={len(X_tr):,} valid={len(X_va):,} test={len(X_te):,} in {time.time()-t0:.1f}s", flush=True)

    tr_t, tr_c = w_tr == 1, w_tr == 0
    va_t, va_c = w_va == 1, w_va == 0
    print("training mu1 (treated) ...", flush=True)
    mu1 = _train_binary(X_tr[tr_t], y_tr[tr_t], X_va[va_t], y_va[va_t], seed=seed, n_jobs=n_jobs)
    print(f"mu1 best_iter={mu1.best_iteration_} elapsed={time.time()-t0:.0f}s", flush=True)
    print("training mu0 (control) ...", flush=True)
    mu0 = _train_binary(X_tr[tr_c], y_tr[tr_c], X_va[va_c], y_va[va_c], seed=seed + 1, n_jobs=n_jobs)
    print(f"mu0 best_iter={mu0.best_iteration_} elapsed={time.time()-t0:.0f}s", flush=True)

    p1_va = mu1.predict_proba(X_va)[:, 1]
    p0_va = mu0.predict_proba(X_va)[:, 1]
    p1_te = mu1.predict_proba(X_te)[:, 1]
    p0_te = mu0.predict_proba(X_te)[:, 1]
    score_response_va = p1_va
    score_t_va = p1_va - p0_va
    score_response_te = p1_te
    score_t_te = p1_te - p0_te

    # X-learner
    print("training X-learner tau1/tau0 ...", flush=True)
    d1_tr = y_tr[tr_t] - mu0.predict_proba(X_tr[tr_t])[:, 1]
    d1_va = y_va[va_t] - mu0.predict_proba(X_va[va_t])[:, 1]
    tau1 = _train_reg(X_tr[tr_t], d1_tr, X_va[va_t], d1_va, seed=seed + 2, n_jobs=n_jobs)
    d0_tr = mu1.predict_proba(X_tr[tr_c])[:, 1] - y_tr[tr_c]
    d0_va = mu1.predict_proba(X_va[va_c])[:, 1] - y_va[va_c]
    tau0 = _train_reg(X_tr[tr_c], d0_tr, X_va[va_c], d0_va, seed=seed + 3, n_jobs=n_jobs)
    prop = float(w_tr.mean())
    score_x_va = prop * tau0.predict(X_va) + (1 - prop) * tau1.predict(X_va)
    score_x_te = prop * tau0.predict(X_te) + (1 - prop) * tau1.predict(X_te)
    print(f"X-learner done elapsed={time.time()-t0:.0f}s", flush=True)

    grid = np.round(np.arange(0.05, 1.0001, 0.05), 2)
    scores_va = {"response": score_response_va, "t_learner": score_t_va, "x_learner": score_x_va}
    scores_te = {"response": score_response_te, "t_learner": score_t_te, "x_learner": score_x_te}
    auuc_va = {k: round(_auuc(v, w_va, y_va, grid), 8) for k, v in scores_va.items()}
    auuc_te = {k: round(_auuc(v, w_te, y_te, grid), 8) for k, v in scores_te.items()}
    k_eval = [0.05, 0.10, 0.15, 0.20, 0.30]
    policy_valid = {
        k: {
            "top20": round(_topk_uplift(v, w_va, y_va, 0.20), 6),
            "avg_5_30": round(float(np.mean([_topk_uplift(v, w_va, y_va, kk) for kk in k_eval])), 6),
        }
        for k, v in scores_va.items()
    }
    # Business operating region: choose the model with the best average top-K validation uplift
    # (overall AUUC is reported as well, and can favour a different model).
    best = max(policy_valid, key=lambda key: policy_valid[key]["avg_5_30"])
    print("validation AUUC", auuc_va, flush=True)
    print("validation top-K policy", policy_valid, "-> best", best, flush=True)

    # Test ATE (for reference)
    at_t, at_c = y_te[w_te == 1], y_te[w_te == 0]
    ate = float(at_t.mean() - at_c.mean())
    qini_curves = {}
    for k, s in scores_te.items():
        q = _qini(s, w_te, y_te, grid)
        qini_curves[k] = {kk: [round(float(x), 4) if kk != "inc" else round(float(x), 1) for x in vv] for kk, vv in q.items()}
    policy = _policy_table(scores_te, w_te, y_te, cfg["k_grid"], ate)
    print(f"computing paired bootstrap CIs (B=500) for {outcome} ...", flush=True)
    policy_ci = _bootstrap_topk_and_diffs(scores_te, w_te, y_te, cfg["k_grid"], n_boot=500, seed=seed)
    for row in policy:
        if row["model"] == "random":
            se_r = float(np.sqrt(at_t.mean() * (1 - at_t.mean()) / len(at_t) + at_c.mean() * (1 - at_c.mean()) / len(at_c)))
            row["se"] = round(se_r, 6)
            row["ci_low"] = round(float(ate - 1.96 * se_r), 6)
            row["ci_high"] = round(float(ate + 1.96 * se_r), 6)
            row["rel_ci_width"] = round(float((2 * 1.96 * se_r) / abs(ate)), 3) if abs(ate) > 1e-9 else None
            continue
        k_key = f"{row['k']:.2f}"
        ci_entry = policy_ci["by_k"].get(k_key, {}).get(row["model"])
        if ci_entry:
            row["se"] = ci_entry["se"]
            row["ci_low"] = ci_entry["ci_low"]
            row["ci_high"] = ci_entry["ci_high"]
            row["rel_ci_width"] = ci_entry["rel_ci_width"]
    np.savez_compressed(
        INTERIM / f"test_scores_{outcome}.npz",
        response=score_response_te.astype(np.float32),
        t_learner=score_t_te.astype(np.float32),
        x_learner=score_x_te.astype(np.float32),
        w=w_te,
        y=y_te,
    )
    dec = _deciles(scores_te[best], w_te, y_te)
    seg = _segments(scores_te[best], X_te, w_te, y_te)
    top_segments = seg.sort_values("uplift", ascending=False).head(10).round(5).to_dict(orient="records")
    bottom_segments = seg.sort_values("uplift").head(10).round(5).to_dict(orient="records")
    # Fine budget curve for chosen policy (used by the simulator)
    fine_grid = np.round(np.arange(0.02, 0.5001, 0.01), 2)
    fine = _qini(scores_te[best], w_te, y_te, fine_grid)
    budget = [{"k": float(k), "n_target": int(n), "per100k": round(float(p), 1), "incremental_outcomes": round(float(p) * n / 100000.0, 1)} for k, n, p in zip(fine["frac"], fine["n_target"], fine["per100k"])]
    # response & random reference curves on the same fine grid
    resp_fine = _qini(scores_te["response"], w_te, y_te, fine_grid)
    budget_response = [{"k": float(k), "per100k": round(float(p), 1)} for k, p in zip(resp_fine["frac"], resp_fine["per100k"])]
    imp = pd.DataFrame({"feature": FEATURES, "gain": mu1.booster_.feature_importance(importance_type="gain")})
    imp["gain_share"] = imp["gain"] / max(imp["gain"].sum(), 1)
    imp = imp.sort_values("gain", ascending=False)

    result = {
        "outcome": outcome,
        "n": {"train": int(len(X_tr)), "valid": int(len(X_va)), "test": int(len(X_te)), "treated": int(w_te.sum()), "control": int((1 - w_te).sum())},
        "test_ate": round(ate, 6),
        "test_ate_se": round(float(np.sqrt(at_t.mean() * (1 - at_t.mean()) / len(at_t) + at_c.mean() * (1 - at_c.mean()) / len(at_c))), 6),
        "auuc_valid": auuc_va,
        "auuc_test": auuc_te,
        "best_model": best,
        "selection_metric": "validation mean uplift at top 5%/10%/15%/20%/30%",
        "policy_valid": policy_valid,
        "qini": qini_curves,
        "policy": policy,
        "policy_ci": policy_ci,
        "deciles": dec,
        "segments_top": top_segments,
        "segments_bottom": bottom_segments,
        "budget": budget,
        "budget_response": budget_response,
        "importance": imp.round(4).to_dict(orient="records"),
        "model_iters": {"mu1": int(mu1.best_iteration_), "mu0": int(mu0.best_iteration_), "tau1": int(tau1.best_iteration_), "tau0": int(tau0.best_iteration_)},
        "elapsed_sec": round(time.time() - t0, 1),
    }
    (PROCESSED / f"uplift_{outcome}.json").write_text(json.dumps(result, ensure_ascii=False, indent=2), encoding="utf-8")
    # also store test scores for audit? only summary needed
    print(json.dumps({k: result[k] for k in ("outcome", "n", "test_ate", "auuc_valid", "auuc_test", "best_model", "model_iters", "elapsed_sec")}, ensure_ascii=False, indent=2), flush=True)
    print("TOP POLICY (best):", [r for r in policy if r["model"] == best and r["k"] in (0.1, 0.2)], flush=True)
    return result


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser()
    parser.add_argument("--outcome", default="visit")
    args = parser.parse_args()
    run_uplift(outcome=args.outcome)
