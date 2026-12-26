# IncrementLab · 增量实验台

> 用 Criteo 随机实验，检查分组、比较 Uplift 模型、观察 top-K 策略，并在示意成本/价值下模拟预算情景。

- 在线工具：https://qq3505671095-coder.github.io/incrementlab/
- 术语与边界：[GLOSSARY.md](GLOSSARY.md)

## 工具做什么

- **评审台**：顶部常驻结果口径（visit / conversion）、触达容量（5%–50%）与口径视角（默认 top-K 验证口径，可切整体 AUUC 视角）；左侧列响应模型 / T-learner / X-learner 三个候选策略及关键读数，右侧展示所选策略在容量内的证据（Qini、top-K 表、十分位与匿名特征区间）。
- **实验体检**：随机实验体检（样本量、85/15 分配、12 特征最大 |SMD|）、visit 与 conversion 的 ATE 及 95% CI。
- **预算压力**：可调触达比例、单次触达成本、单次结果价值；分开显示策略结果与情景净价值。
- **下一轮验证设计**：给定基线率、最小可检测提升、α、功效与处理占比，估算所需总样本与两组规模；仅作设计参考。
- **导出**：按当前状态生成 Markdown 评审 memo（口径/容量/所选策略/视角/关键读数/冲突/预算假设/局限），并提供打印/PDF 样式。
- **方法与数据**：ATE/CATE、处理分配 vs 实际曝光、Qini/AUUC、top-K、情景净价值假设、术语与数据边界。

## 要回答的问题

当触达预算只覆盖一部分用户时，应该用“谁更可能响应”的模型，还是用估计个体增量的 Uplift 模型？项目先核对随机实验，再比较响应模型、T-learner 与 X-learner；主结论按运营实际会使用的 top 5%–30% 区间选择，而不是只看整条曲线。

## 结论

- **随机实验**：主 estimand 是 treatment 分配效应。测试集 visit 结果率 4.86% vs 3.82%，ATE **+1.04pp**（95% CI [0.97pp, 1.12pp]，相对 +27.2%）；12 个特征最大 |SMD| = 0.049。`exposure` 仅记录实际曝光。

- **模型选择**：按验证集 top 5–30% 平均访问 uplift 的点估计选出 **X-learner**（5.61pp，响应模型 4.40pp，T-learner 5.34pp）；测试集固定排序配对 bootstrap（B=500）在 top-5%/10% 上支持 X-learner 优于响应模型，但 top-15%–30% 与整体 AUUC 的差值为 0 或偏向响应模型，且不含重训方差。

- **Top-K 策略结果**：测试集上 top-5% 观测 uplift **9.10pp**（95% CI [8.38pp, 10.03pp]），随机 1.04pp（约 8.7×）；top-10% 6.21pp（95% CI [5.67pp, 6.70pp]）；top-20% 3.91pp。

- **口径冲突**：整体 AUUC（每 10 万样本）响应模型 737.9 高于 X-learner 701.1；但 top-10% 访问 uplift 中 X-learner 为 6.21pp、响应模型为 5.01pp（配对 bootstrap 差值 1.20pp，95% CI [0.77pp, 1.59pp]）；该区间不含重训方差，仍建议独立实验复测。

- **次要结果 conversion**：发生率仅约 0.2%–0.3%，单独建模；ATE +0.11pp，95% CI [0.09pp, 0.13pp]。其绝对 CI 宽 0.035pp，窄于 visit 的 0.148pp，但正例稀疏、相对不确定性更大。

- **探索性区间**：最高增量特征区间（f8 Q1）观测 uplift 3.77pp，最低区间（f0 Q4）仅 0.07pp；它们只是下一轮假设，不是部署人群规则。

![IncrementLab 增量实验台截图](docs/screenshot.png)

## 文档与决策

- [GLOSSARY.md](GLOSSARY.md)：处理分配、Uplift、候选策略、top-K、Qini/AUUC 与策略结果的术语。
- [docs/adr/0001-select-by-top-k-policy-value.md](docs/adr/0001-select-by-top-k-policy-value.md)：按 top-K 策略值而不是整体 AUUC 选模型。
- [docs/adr/0002-experiment-bench-and-budget-scenario.md](docs/adr/0002-experiment-bench-and-budget-scenario.md)：实验台把观测结果、成本价值假设分开。
- [docs/adr/0003-candidate-strategy-review-workbench.md](docs/adr/0003-candidate-strategy-review-workbench.md)：候选策略主从评审台、口径视角与验证设计。

## 这是什么 / 不是什么

- **是**：一个固定数据版本、可复现的因果建模与有限容量策略评估项目，展示实验体检、ATE/CATE、Qini/AUUC、top-K；ATE、十分位与 top-K 策略均提供 95% 区间（top-K 与模型差值 CI 为固定排序配对 bootstrap）。
- **不是**：企业投放系统、可部署人群包、真实成本收益测算或独立线上验证。没有企业采用记录，也不承诺利润。
- **为什么主结论只看 top-K**：整体 AUUC 对全量排序积分，而运营容量通常只使用头部区间；两者冲突本身就是项目最重要的模型选择判断，见 [ADR 0001](docs/adr/0001-select-by-top-k-policy-value.md)。

## 可以怎么用 / 不能怎么用

- 可以把 top-K 结果用于比较候选策略，并把随机投放作为同容量基线。
- 可以逐项检查 ATE 区间、SMD、十分位区间与外部效度，再提出下一轮验证问题。
- 不能把匿名 `f0–f11` 特征区间直接翻译成年龄、消费力等人群标签，也不能把示意成本算出的金额当作商业收益。
- 按 `treatment` 估计的是进入处理分配的效应；`exposure` 记录实际曝光，两者不应混写。
- **策略结果 ≠ 情景净价值**：策略结果是容量下的结果增量；情景净价值才再乘结果价值并减去触达成本，只在示意假设下成立。
- top-K 与模型配对差值 CI 采用固定排序配对 bootstrap（Poisson(1)，B=500），不含重训方差；且 top-5%/10% 与 top-15%–30% 排序反向，仍需独立流量或线上实验复核。

## 快速开始

```powershell
py -3 -m pip install -r requirements.txt
py -3 -m incrementlab download      # 311MB gzip，固定 revision 与 SHA256
py -3 -m incrementlab build         # 清洗 → Parquet + 70/15/15 随机切分
py -3 -m incrementlab models        # visit 与 conversion 两套模型（CPU 约 8–10 分钟）
py -3 -m incrementlab report        # 实验台 JSON、中文报告、README
py -3 -m incrementlab test
```
或一条命令：`py -3 -m incrementlab all`（含训练，耗时较长）。

## 目录

```text
incrementlab/
├─ config.json
├─ incrementlab/            # download → prepare → uplift → report
├─ data/processed/          # 实验结果、模型对比、策略与预算曲线 JSON（已提交）
├─ docs/                    # GitHub Pages 静态工作台
├─ reports/                 # 中文报告
└─ tests/
```


## 数据来源与许可

- 数据：`criteo/criteo-uplift`（Hugging Face）· `criteo-research-uplift-v2.1.csv.gz`，固定 revision `2424920019e49d52d72c13ac1143ec5d53af276b`；SHA256 `2716e1bf0fd157a9…`；大小 311,422,618 字节。
- 引用：Diemert, Betlei, Renaudin & Amini (2018), *A Large Scale Benchmark for Uplift Modeling*, AdKDD/KDD 2018。
- 许可：CC BY-NC-SA 4.0；仅作非商业研究/作品展示；原始 gzip 与 Parquet 不入库。

---
作者：林存哲 · 上海对外经贸大学 · 2026
