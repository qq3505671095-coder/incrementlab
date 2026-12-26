import json
import re
import unittest
from pathlib import Path
from statistics import NormalDist

import numpy as np

from incrementlab.design import holdout_pool_size, two_proportion_sample_size
from incrementlab.uplift import _bootstrap_topk_and_diffs, _qini, _topk_uplift

ROOT = Path(__file__).resolve().parent.parent
PROCESSED = ROOT / "data" / "processed"
DOCS = ROOT / "docs" / "data"


class MetricHelperTests(unittest.TestCase):
    def test_topk_uplift(self):
        score = np.array([4.0, 3.0, 2.0, 1.0])
        w = np.array([1, 0, 1, 0])
        y = np.array([1, 0, 0, 0])
        self.assertAlmostEqual(_topk_uplift(score, w, y, 0.5), 1.0)
        self.assertAlmostEqual(_topk_uplift(score, w, y, 1.0), 0.5)

    def test_qini_per100k_is_treated_equivalent(self):
        score = np.array([4.0, 3.0, 2.0, 1.0])
        w = np.array([1, 0, 1, 0])
        y = np.array([1, 0, 0, 0])
        q = _qini(score, w, y, [0.5, 1.0])
        self.assertAlmostEqual(q["per100k"][0], 100000.0)
        self.assertEqual(q["n_treated"][0], 1.0)
        self.assertAlmostEqual(q["inc"][1], 1.0)


class ValidationDesignTests(unittest.TestCase):
    def test_two_proportion_sample_size_invariants(self):
        base = two_proportion_sample_size(0.038227, 0.010413, alpha=0.05, power=0.80, treatment_share=0.50)
        self.assertGreater(base["total_n"], 0)
        self.assertEqual(base["treatment_n"] + base["control_n"], base["total_n"] + (0 if base["total_n"] % 2 == 0 else 1))
        higher_power = two_proportion_sample_size(0.038227, 0.010413, alpha=0.05, power=0.90, treatment_share=0.50)
        self.assertGreater(higher_power["total_n"], base["total_n"])
        smaller_mde = two_proportion_sample_size(0.038227, 0.0052, alpha=0.05, power=0.80, treatment_share=0.50)
        self.assertGreater(smaller_mde["total_n"], base["total_n"] * 3)
        looser_alpha = two_proportion_sample_size(0.038227, 0.010413, alpha=0.10, power=0.80, treatment_share=0.50)
        self.assertLess(looser_alpha["total_n"], base["total_n"])
        with self.assertRaises(ValueError):
            two_proportion_sample_size(0, 0.01)
        with self.assertRaises(ValueError):
            two_proportion_sample_size(0.1, -0.01)

    def test_holdout_pool_size(self):
        pool = holdout_pool_size(1000, 0.10)
        self.assertEqual(pool["pool_n"], 10000)
        self.assertEqual(holdout_pool_size(1000, 0.20)["pool_n"], 5000)
        with self.assertRaises(ValueError):
            holdout_pool_size(0, 0.1)

    def test_js_z_table_matches_design_py(self):
        js = (ROOT / "docs" / "assets" / "lab.js").read_text(encoding="utf-8")
        normal = NormalDist()
        m_alpha = re.search(r"const Z_ALPHA = (\{[^}]+\});", js)
        m_power = re.search(r"const Z_POWER = (\{[^}]+\});", js)
        self.assertIsNotNone(m_alpha)
        self.assertIsNotNone(m_power)
        z_alpha = json.loads(m_alpha.group(1))
        z_power = json.loads(m_power.group(1))
        for k, v in z_alpha.items():
            self.assertAlmostEqual(float(v), normal.inv_cdf(1 - float(k) / 2), places=12)
        for k, v in z_power.items():
            self.assertAlmostEqual(float(v), normal.inv_cdf(float(k)), places=12)

    def test_bootstrap_topk_and_diffs(self):
        rng = np.random.default_rng(7)
        n = 400
        w = rng.integers(0, 2, size=n)
        y = rng.binomial(1, np.where(w == 1, 0.25, 0.10), size=n)
        scores = {
            "response": rng.normal(size=n),
            "t_learner": rng.normal(size=n),
            "x_learner": rng.normal(size=n),
        }
        res = _bootstrap_topk_and_diffs(scores, w, y, [0.25, 0.50], n_boot=80, seed=42)
        self.assertEqual(res["n_boot"], 80)
        self.assertEqual(len(res["diffs"]), 2 * 3)
        for k_key, models in res["by_k"].items():
            for name, entry in models.items():
                self.assertLessEqual(entry["ci_low"], entry["ci_high"])
                self.assertGreaterEqual(entry["se"], 0.0)
        for d in res["diffs"]:
            a = res["by_k"][f"{d['k']:.2f}"][d["model_a"]]["uplift"]
            b = res["by_k"][f"{d['k']:.2f}"][d["model_b"]]["uplift"]
            self.assertAlmostEqual(d["diff"], a - b, places=5)
            self.assertEqual(d["crosses_zero"], d["ci_low"] <= 0 <= d["ci_high"])


@unittest.skipUnless((PROCESSED / "uplift_conversion.json").exists(), "model outputs not built")
class IncrementLabDataTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.exp = json.loads((PROCESSED / "experiment_stats.json").read_text(encoding="utf-8"))
        cls.visit = json.loads((PROCESSED / "uplift_visit.json").read_text(encoding="utf-8"))
        cls.conv = json.loads((PROCESSED / "uplift_conversion.json").read_text(encoding="utf-8"))

    def test_experiment_integrity(self):
        self.assertEqual(self.exp["n_total"], 13979592)
        self.assertAlmostEqual(self.exp["by_split"]["test"]["treated_share"], 0.85, places=2)
        self.assertLess(self.exp["max_abs_smd"], 0.1)
        self.assertEqual(len(self.exp["balance"]), 12)
        v = self.exp["ate"]["test"]["visit"]
        c = self.exp["ate"]["test"]["conversion"]
        self.assertGreater(v["ate"], 0.008)
        self.assertGreater(v["ci_low"], 0)
        self.assertGreater(c["ate"], 0.0005)
        self.assertGreater(c["ci_low"], 0)
        self.assertEqual(self.visit["n"]["train"] + self.visit["n"]["valid"] + self.visit["n"]["test"], 13979592)
        html = (ROOT / "docs" / "index.html").read_text(encoding="utf-8")
        js = (ROOT / "docs" / "assets" / "lab.js").read_text(encoding="utf-8")
        for text in ["增量实验台", "评审台", "实验体检", "预算压力", "方法与数据", "strategyList", "reviewQini", "validationPanel", "scenarioBar", "modelDiffPanel", "copyShareLinkBtn", "saveScenarioBtn", "assets/lab.css"]:
            self.assertIn(text, html)
        self.assertIn("assets/lab.js", html)
        for text in ["renderReview", "renderStrategyList", "renderEvidence", "renderModelDiffPanel", "renderScenarioBar", "renderHealth", "renderBudget", "renderValidationPanel", "qiniSVG", "memoMarkdown", "computeValidation", "buildShareHash"]:
            self.assertIn(text, js)
        self.assertNotIn("政策", html)
        self.assertNotIn("政策", js)
        self.assertNotIn("search-index.json", js)
        self.assertNotIn("decision-shell", html)
        self.assertNotIn("workbench.css", html)
        self.assertNotIn("workbench.js", html)
        self.assertNotIn("Ctrl K", html)
        self.assertNotIn("DECISION_BRIEF.md", html)
        self.assertNotIn("portfolio.github.io", html)
        self.assertTrue((ROOT / "docs" / "adr" / "0002-experiment-bench-and-budget-scenario.md").exists())
        self.assertTrue((ROOT / "docs" / "adr" / "0003-candidate-strategy-review-workbench.md").exists())

    def test_visit_models(self):
        v = self.visit
        self.assertEqual(v["best_model"], "x_learner")
        self.assertEqual(set(v["policy_valid"].keys()), {"response", "t_learner", "x_learner"})
        self.assertEqual(set(v["auuc_test"].keys()), {"response", "t_learner", "x_learner"})
        self.assertEqual(len(v["deciles"]), 10)
        self.assertEqual(len(v["policy"]), 6 * 4)  # 6 k values × 4 strategies
        top05 = next(r for r in v["policy"] if r["model"] == "x_learner" and abs(r["k"] - 0.05) < 1e-9)
        rand05 = next(r for r in v["policy"] if r["model"] == "random" and abs(r["k"] - 0.05) < 1e-9)
        self.assertGreater(top05["uplift"], rand05["uplift"] * 3)
        self.assertGreater(top05["uplift"], v["test_ate"] * 3)
        self.assertEqual(len(v["budget"]), 49)
        self.assertEqual(len(v["budget_response"]), 49)
        self.assertIn("policy_ci", v)
        self.assertEqual(v["policy_ci"]["n_boot"], 500)
        self.assertEqual(len(v["policy_ci"]["diffs"]), 6 * 3)
        top05_ci = next(r for r in v["policy"] if r["model"] == "x_learner" and abs(r["k"] - 0.05) < 1e-9)
        self.assertIsNotNone(top05_ci.get("ci_low"))
        self.assertLess(top05_ci["ci_low"], top05_ci["uplift"])
        self.assertGreater(top05_ci["ci_high"], top05_ci["uplift"])
        d10 = next(d for d in v["policy_ci"]["diffs"] if abs(d["k"] - 0.10) < 1e-9 and d["model_a"] == "x_learner" and d["model_b"] == "response")
        self.assertGreater(d10["diff"], 0)
        self.assertGreater(d10["ci_low"], 0)
        self.assertFalse(d10["crosses_zero"])
        # Top-5% Qini should match the top-5% policy table (treated-equivalent uplift)
        q0 = v["qini"]["x_learner"]["per100k"][0]
        self.assertAlmostEqual(q0 / 1000, top05["uplift"] * 100, delta=0.25)
        # decile uplift should decline overall: top decile clearly above bottom
        self.assertGreater(v["deciles"][0]["uplift"], v["deciles"][-1]["uplift"])

    def test_conversion_models(self):
        c = self.conv
        self.assertEqual(len(c["deciles"]), 10)
        self.assertEqual(len(c["budget"]), 49)
        self.assertGreater(c["test_ate"], 0)
        self.assertTrue(c["best_model"] in {"response", "t_learner", "x_learner"})
        top10 = next(r for r in c["policy"] if r["model"] == c["best_model"] and abs(r["k"] - 0.10) < 1e-9)
        self.assertGreater(top10["uplift"], c["test_ate"])

    def test_site_data(self):
        for name in ["meta", "experiment", "visit", "conversion"]:
            with open(DOCS / f"{name}.json", "r", encoding="utf-8") as fh:
                json.load(fh)
        meta = json.loads((DOCS / "meta.json").read_text(encoding="utf-8"))
        self.assertEqual(len(meta["highlights"]), 4)
        self.assertEqual(meta["visit"]["bestModel"], self.visit["best_model"])
        self.assertIn("进入处理分配", meta["method"]["uplift"])
        self.assertIn("处理等价", meta["method"]["topk"])
        self.assertIn("相对事件率", meta["method"]["conversion"])
        self.assertNotIn("区间更宽", meta["method"]["conversion"])
        self.assertIn("策略结果", meta["method"]["policyResult"])
        self.assertIn("情景净价值", meta["method"]["netPolicyValue"])
        self.assertIn("策略", meta["method"]["selection"] + meta["method"]["policyResult"])


if __name__ == "__main__":
    unittest.main()

