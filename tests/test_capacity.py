import json
import unittest

import numpy as np

from incrementlab.capacity import MODELS, band_summary, capacity_report, rank_counts
from incrementlab.config import DOCS, PROCESSED, load_config


def read(path):
    return json.loads(path.read_text(encoding="utf-8"))


class CapacityAuditTests(unittest.TestCase):
    def test_stable_ties_and_invalid_inputs(self):
        score = np.ones(200)
        scores = {m: score for m in MODELS}
        w = np.arange(200) % 2
        y = np.zeros(200)
        y[:2] = 1
        cells = rank_counts(scores, w, y)["models"]["response"]
        self.assertEqual(cells[:2], [[1, 1, 1, 1], [1, 0, 1, 0]])
        with self.assertRaises(ValueError):
            rank_counts(scores, w, y + 1)
        score[40] = np.nan
        with self.assertRaises(ValueError):
            rank_counts(scores, w, y)

    def test_score_interval_symmetry_and_sparse_events(self):
        r = band_summary([100, 20, 100, 10])
        self.assertAlmostEqual(r["uplift"], 0.1)
        s = band_summary([100, 10, 100, 20])
        self.assertEqual(s["ci_low"], -r["ci_high"])
        zero = band_summary([100, 0, 100, 0])
        self.assertLess(zero["ci_low"], 0)
        self.assertGreater(zero["ci_high"], 0)
        self.assertIsNone(band_summary([2, 1, 0, 0])["uplift"])
        with self.assertRaises(ValueError):
            band_summary([1, 2, 3, 0])

    def test_all_test_set_bands_reconstruct_policy_and_site(self):
        for outcome in ("visit", "conversion"):
            raw = read(PROCESSED / f"capacity_{outcome}.json")
            result = read(PROCESSED / f"uplift_{outcome}.json")
            cap = capacity_report(raw, result, load_config()["k_grid"])
            self.assertEqual(cap, read(DOCS / "data" / f"{outcome}.json")["capacity"])
            for model in MODELS:
                cumulative = [0] * 4
                left = 0
                self.assertEqual(len(cap["curves"][model]), 49)
                for segment in cap["bands"][model]:
                    self.assertEqual(segment["from_pct"], left)
                    left = segment["to_pct"]
                    for i, key in enumerate(raw["columns"]):
                        cumulative[i] += segment[key]
                    t, et, c, ec = cumulative
                    policy = next(p for p in result["policy"] if p["model"] == model and p["k"] == left / 100)
                    self.assertEqual(t + c, policy["n_target"])
                    self.assertAlmostEqual(et / t - ec / c, policy["uplift"], places=6)
                    self.assertAlmostEqual(cap["curves"][model][left - 2]["per100k"] / 1e5, et / t - ec / c)
                self.assertEqual(left, 50)
            raw["models"]["response"][0][1] += 1
            with self.assertRaisesRegex(ValueError, "Stale ranking"):
                capacity_report(raw, result, load_config()["k_grid"])
