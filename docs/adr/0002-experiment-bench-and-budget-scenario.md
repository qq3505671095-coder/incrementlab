# Experiment bench and budget scenario

> 状态：已被 [ADR 0003](0003-candidate-strategy-review-workbench.md) 的“候选策略主从评审台”扩展；成本/价值假设与策略结果分开的原则继续有效。

IncrementLab opens as a capacity-constrained experiment bench. The default view combines experiment integrity with outcome, capacity and candidate-strategy controls, then updates the Qini curve, top-K readout and model table from the same state. Model comparison, audience strategy and budget simulation remain separate views so each can answer one operational question.

`treatment` assignment is the estimand. `exposure` is descriptive only. Top-K results are observed point estimates without a model-difference confidence interval. Policy results and net policy value stay separate: net value only exists under explicitly adjustable illustrative cost and outcome-value assumptions.

## Consequences

- The budget page must label its monetary assumptions and reset them when the outcome changes.
- The interface must not present anonymous feature bins as deployable audience rules.
- Domain search is the result/outcome/capacity control itself; there is no global command palette or search index.
