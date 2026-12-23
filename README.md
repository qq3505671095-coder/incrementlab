# IncrementLab · 增量营销与预算分配实验室

> 别只问“谁会转化”，要问“谁因为广告才会转化”。

- 在线看板：https://qq3505671095-coder.github.io/incrementlab/
- 代码仓库：https://github.com/qq3505671095-coder/incrementlab

## 这是什么

用 Criteo Uplift v2.1 随机实验数据（13,979,592 行、12 个特征、85% 实验组 / 15% 对照组）完成一条“因果实验 → Uplift 建模 → 预算分配”的闭环：先验证随机分组平衡与 ATE，再对比响应模型 / T-learner / X-learner 的 Qini/AUUC 与 top-K 运营增量，最后把模型输出做成可调预算模拟器和人群策略。

## 核心结果

- **随机实验**：测试集访问率 4.86% vs 3.82%，ATE **+1.04pp**（95% CI [0.97pp, 1.12pp]，相对 +27.2%）；转化率 ATE +0.11pp；12 个特征最大 |SMD| = 0.049。

- **模型选择**：按验证集 top 5–30% 运营平均 uplift 选出 **X-learner**（5.61pp），高于响应模型（4.40pp）与 T-learner（5.34pp）。

- **Top-K 增量**：测试集上 top-5% 观测 uplift **9.10pp**（随机 1.04pp，约 8.7×）；top-10% 6.21pp；top-20% 3.91pp。

- **反直觉发现**：整体 AUUC（每 10 万样本）响应模型 737.9 高于 X-learner 701.1，但实际运营只看 top-10% 时 X-learner 的 uplift（6.21pp）明显高于响应模型（5.01pp）——模型选择要跟预算容量对齐。

- **分群差异**：最高增量特征区间（f8 Q1）观测 uplift 3.77pp，最低区间（f0 Q4）仅 0.07pp；未发现统计上显著的负向“沉睡者”群体。

![IncrementLab 看板截图](docs/screenshot.png)

## 看板功能

- **总览**：核心结论与四步链路；
- **实验体检**：分组样本、访问/转化率、ATE 置信区间、12 个特征的平衡表；
- **模型对比**：响应 / T / X 的 Qini 曲线、AUUC、验证集与测试集 top-K 表；
- **人群策略**：预测 uplift 十分位、特征分群 uplift 与置信区间；
- **预算模拟**：K 覆盖率、单次触达成本、每次访问/转化价值可调；访问与转化两种口径；
- **方法边界**：口径、选择规则与外部效度。

## 快速开始

```powershell
py -3 -m pip install -r requirements.txt
py -3 -m incrementlab download      # 311MB gzip，固定 revision 与 SHA256
py -3 -m incrementlab build         # 清洗 → Parquet + 70/15/15 随机切分
py -3 -m incrementlab models        # visit 与 conversion 两套模型（CPU 约 8–10 分钟）
py -3 -m incrementlab report        # 看板 JSON、中文报告、README
py -3 -m incrementlab test
```
或一条命令：`py -3 -m incrementlab all`（含训练，耗时较长）。

## 目录

```text
incrementlab/
├─ config.json
├─ incrementlab/            # download → prepare → uplift → report
├─ data/processed/          # 实验结果、模型对比、策略与预算曲线 JSON（已提交）
├─ docs/                    # GitHub Pages 静态看板
├─ reports/                 # 中文报告
└─ tests/
```

## 简历写法（3 条）

- 基于 Criteo 1,398 万行随机实验数据完成 Uplift 建模链路：验证分组平衡（|SMD|max=0.049），估计广告曝光对访问的 ATE +1.04pp（95% CI [0.97pp, 1.12pp]）。

- 对比响应模型、T-learner 与 X-learner：按验证集 top 5–30% 运营增量选出 X-learner，测试集 top-5% 观测 uplift 9.10pp（随机 1.04pp 的 8.7 倍），top-20% 仍达 3.91pp。

- 搭建可调预算模拟器与人群策略看板：把预测 uplift、触达容量、单次成本与结果价值连成净收益决策，并明确区分“响应概率”与“增量”。

## 60–90 秒演示稿

“这是 Criteo 的 1,398 万行广告随机实验。我想回答一个投放里的老问题：预算有限时，该投给谁？先做实验体检：85% 实验组、15% 对照组，访问率绝对提升 1.04 个百分点，12 个特征最大 SMD 只有 0.049，分组很干净。然后我比较了响应模型、T-learner 和 X-learner。这里有个反直觉点：整体 AUUC 响应模型更高，但运营只覆盖 top-K，按验证集 top 5–30% 的增量选出 X-learner。测试集上，top-5% 的观测增量是 9.1 个百分点，是随机投放的 8.7 倍。看板里有 Qini 曲线、十分位、分群和可调预算模拟器；我也写清了匿名特征与外部效度的限制。”

## 面试高频 10 问

1. **Uplift 和普通响应模型有什么区别？** 响应模型预测 P(Y=1|X, treated)，找的是高转化概率的人；Uplift 预测 P(Y=1|X, treated)−P(Y=1|X, control)，找的是“因为投放才转化”的增量人群。高响应里可能是 sure things，广告没效果。
2. **为什么要随机实验而不是直接回归？** 随机化让实验组/对照组在可观测与不可观测特征上期望平衡，ATE 可直接用均值差无偏估计；观察数据回归需要更强的条件独立假设。
3. **ATE 和 top-K uplift 有什么区别？** ATE 是全量平均处理效应；top-K uplift 是把模型得分最高的 K% 挑出来后的观测处理效应，更贴近“有限预算怎么花”的运营决策。
4. **Qini/AUUC 怎么算？** 按得分从高到低累计，Qini(f)=实验组累计结果 − 对照组累计结果×人数配平；AUUC 是曲线下面积。这里按每 10 万样本标准化，便于比较。
5. **为什么整体 AUUC 选响应模型，你们选 X-learner？** 整体 AUUC 对整个排序分布积分，而业务只关心 top 5–30% 的运营区间；在验证集 top-K 平均增量上 X-learner 最优，测试集 top-10% 也更高（6.2pp vs 5.0pp）。
6. **T-learner 和 X-learner 的差别？** T-learner 两个组各训一个结果模型再相减，容易受两组模型误差影响；X-learner 先用两组结果模型构造插补效应，再用两个回归器分别学实验组/对照组的 uplift，按倾向加权合成。
7. **怎么防止信息泄漏？** 随机切分 70/15/15 固定种子；超参数早停只用验证集；测试集只在最终评估时用一次；全量数据只用于最终汇总，不参与调参。
8. **conversion 为什么是次要结果？** conversion 发生率只有千分之二左右，正例少、方差大；visit 发生率约 4–5%，更适合作为主结果。conversion 单独建模并把更宽的置信区间如实给出。
9. **分群规则能直接拿去投放吗？** 只能作为候选假设：特征是匿名的（f0–f11），需要映射到业务侧可操作字段并做线上小流量验证；报告里明确是测试集观测，不是新数据外验证。
10. **这个项目最大的局限？** 单一广告平台历史数据、匿名特征、85% 处理比例；CATE 依赖模型设定；外部效度有限，看板里的成本和价值默认参数是演示假设。

## 数据来源与许可

- 数据：`criteo/criteo-uplift`（Hugging Face）· `criteo-research-uplift-v2.1.csv.gz`，固定 revision `2424920019e49d52d72c13ac1143ec5d53af276b`；SHA256 `2716e1bf0fd157a9…`；大小 311,422,618 字节。
- 引用：Diemert, Betlei, Renaudin & Amini (2018), *A Large Scale Benchmark for Uplift Modeling*, AdKDD/KDD 2018。
- 许可：CC BY-NC-SA 4.0；仅作非商业研究/作品展示；原始 gzip 与 Parquet 不入库。

---
作者：林存哲 · 上海对外经贸大学 · 2026
