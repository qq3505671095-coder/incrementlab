"""Helpers for next-round validation design (power / sample size).

These are normal-approximation planning calculations for a two-proportion
test. They are deliberately kept separate from the current experiment's
estimates: the calculator answers "what would we need to measure next?" not
"what did the current test prove?".
"""

from __future__ import annotations

import math
from statistics import NormalDist


def two_proportion_sample_size(
    baseline_rate: float,
    mde: float,
    alpha: float = 0.05,
    power: float = 0.80,
    treatment_share: float = 0.50,
) -> dict[str, float | int]:
    if not 0 < baseline_rate < 1:
        raise ValueError("baseline_rate must be in (0, 1)")
    if mde <= 0:
        raise ValueError("mde must be positive")
    if not 0 < alpha < 1:
        raise ValueError("alpha must be in (0, 1)")
    if not 0 < power < 1:
        raise ValueError("power must be in (0, 1)")
    if not 0 < treatment_share < 1:
        raise ValueError("treatment_share must be in (0, 1)")
    treated_rate = baseline_rate + mde
    normal = NormalDist()
    z_alpha = normal.inv_cdf(1 - alpha / 2)
    z_power = normal.inv_cdf(power)
    variance = (
        treated_rate * (1 - treated_rate) / treatment_share
        + baseline_rate * (1 - baseline_rate) / (1 - treatment_share)
    )
    total = math.ceil(((z_alpha + z_power) ** 2) * variance / (mde ** 2))
    treatment_n = math.ceil(total * treatment_share)
    control_n = math.ceil(total * (1 - treatment_share))
    return {
        "baseline_rate": baseline_rate,
        "treated_rate": treated_rate,
        "mde": mde,
        "alpha": alpha,
        "power": power,
        "treatment_share": treatment_share,
        "z_alpha": z_alpha,
        "z_power": z_power,
        "total_n": total,
        "treatment_n": treatment_n,
        "control_n": control_n,
    }


def holdout_pool_size(required_control_n: int, holdout_share: float) -> dict[str, float | int]:
    """Eligible pool needed if the control arm is a random holdout of that share."""
    if required_control_n <= 0:
        raise ValueError("required_control_n must be positive")
    if not 0 < holdout_share < 1:
        raise ValueError("holdout_share must be in (0, 1)")
    pool = math.ceil(required_control_n / holdout_share)
    return {
        "required_control_n": int(required_control_n),
        "holdout_share": holdout_share,
        "pool_n": pool,
    }
