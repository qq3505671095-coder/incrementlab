# IncrementLab · 增量实验台

> 用 Criteo 随机实验，检查分组、比较 Uplift 模型、观察 top-K 策略，并在示意成本/价值下模拟预算情景。

- 在线工具：https://qq3505671095-coder.github.io/incrementlab/
- 术语与边界：[GLOSSARY.md](GLOSSARY.md)

## 工具做什么

- **实验台**：随机实验体检（样本量、85/15 分配、12 特征最大 |SMD|）+ 结果/容量/候选策略控制；Qini 曲线、当前容量读数与 top-K 表同步更新。
- **模型对比**：visit / conversion 切换；响应模型、T-learner、X-learner 的 AUUC、验证均值、测试 top-K 并排比较。
- **人群策略**：十分位柱状图与 CI、十分位明细、匿名特征区间候选；不是可部署人群包。
- **预算模拟**：可调触达比例、单次触达成本、单次结果价值；分开显示 policy result 与情景净价值。
- **方法**：ATE/CATE、treatment 分配 vs exposure、Qini/AUUC、top-K、净价值假设与数据边界。

## 要回答的问题

当触达预算只覆盖一部分用户时，应该用“谁更可能响应”的模型，还是用估计个体增量的 Uplift 模型？项目先核对随机实验，再比较响应模型、T-learner 与 X-learner；主结论按运营实际会使用的 top 5%–30% 区间选择，而不是只看整条曲线。

## 结论

- **随机实验**：主 estimand 是 treatment 分配效应。测试集 visit 结果率 4.86% vs 3.82%，ATE **+1.04pp**（95% CI [0.97pp, 1.12pp]，相对 +27.2%）；12 个特征最大 |SMD| = 0.049。`exposure` 仅记录实际曝光。

- **模型选择**：按验证集 top 5–30% 平均访问 uplift 的点估计选出 **X-learner**（5.61pp，响应模型 4.40pp，T-learner 5.34pp）；这是候选模型选择，不是模型差值已经显著。

- **Top-K 政策结果**：测试集上 top-5% 观测 uplift 点估计 **9.10pp**（随机 1.04pp，约 8.7×）；top-10% 6.21pp；top-20% 3.91pp。项目没有 top-K 或模型差值 CI，需独立实验复测。

- **口径冲突**：整体 AUUC（每 10 万样本）响应模型 737.9 高于 X-learner 701.1；但 top-10% 访问 uplift 点估计中 X-learner 为 6.21pp、响应模型为 5.01pp。这是候选策略点估计差，不能称为显著确认。

- **次要结果 conversion**：发生率仅约 0.2%–0.3%，单独建模；ATE +0.11pp，95% CI [0.09pp, 0.13pp]。其绝对 CI 宽 0.035pp，窄于 visit 的 0.148pp，但正例稀疏、相对不确定性更大。

- **探索性区间**：最高增量特征区间（f8 Q1）观测 uplift 3.77pp，最低区间（f0 Q4）仅 0.07pp；它们只是下一轮假设，不是部署人群规则。

![IncrementLab 增量实验台截图](docs/screenshot.png)

## 文档与决策

- [GLOSSARY.md](GLOSSARY.md)：处理分配、Uplift、top-K、Qini/AUUC 与 policy result 的术语。
- [docs/adr/0001-select-by-top-k-policy-value.md](docs/adr/0001-select-by-top-k-policy-value.md)：按 top-K 政策值而不是整体 AUUC 选模型。
- [docs/adr/0002-experiment-bench-and-budget-scenario.md](docs/adr/0002-experiment-bench-and-budget-scenario.md)：实验台把观测结果、成本价值假设分开。

## 这是什么 / 不是什么

- **是**：一个固定数据版本、可复现的因果建模与有限容量政策评估项目，展示实验体检、ATE/CATE、Qini/AUUC、top-K；ATE 与十分位提供区间，top-K 为点估计。
- **不是**：企业投放系统、可部署人群包、真实成本收益测算或独立线上验证。没有企业采用记录，也不承诺利润。
- **为什么主结论只看 top-K**：整体 AUUC 对全量排序积分，而运营容量通常只使用头部区间；两者冲突本身就是项目最重要的模型选择判断，见 [ADR 0001](docs/adr/0001-select-by-top-k-policy-value.md)。

## 可以怎么用 / 不能怎么用

- 可以把 top-K 结果用于比较候选策略，并把随机投放作为同容量基线。
- 可以逐项检查 ATE 区间、SMD、十分位区间与外部效度，再提出下一轮验证问题。
- 不能把匿名 `f0–f11` 特征区间直接翻译成年龄、消费力等人群标签，也不能把示意成本算出的金额当作商业收益。
- 按 `treatment` 估计的是进入处理分配的效应；`exposure` 记录实际曝光，两者不应混写。
- **Policy result ≠ net policy value**：policy result 是容量下的结果增量；net policy value 才再乘结果价值并减去触达成本，只在示意假设下成立。
- top-K uplift 是测试集点估计；没有计算 top-K 或模型差值 CI（十分位有 CI），不能称 6.21pp 对 5.01pp 已显著；需独立流量或线上实验复核。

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
