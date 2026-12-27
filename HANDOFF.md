# IncrementLab 项目交接

最近维护于 2026-12-28（北京时间）

## 当前状态

- 在线工具：https://qq3505671095-coder.github.io/incrementlab/ （`main` / `docs`）
- 仓库：https://github.com/qq3505671095-coder/incrementlab
- 定位：有限触达容量下的**候选策略主从评审台**。先检查随机实验，再按容量比较候选策略的验证选择与测试证据，做预算压力测试与下一轮验证设计，并导出评审 memo；不是投放系统、部署人群包或利润承诺。
- 数据：`criteo/criteo-uplift` · `criteo-research-uplift-v2.1.csv.gz`，revision `2424920019e49d52d72c13ac1143ec5d53af276b`，311,422,618 字节，SHA256 `2716e1bf0fd157a93b5bf86924d9088419dfbac2022c6cd90030220634f616dc`，CC BY-NC-SA 4.0；原始 gzip / Parquet 不入库。

## 当前工具形态

- **评审台（首屏）**：顶部常驻结果口径（visit / conversion）、触达容量（5%–50%）、选择口径视角（默认 top-K 验证 / 整体 AUUC 视角）；左侧列响应模型 / T-learner / X-learner 三个候选策略（验证 top 5–30% 均值、测试 top-K 观测增量、每 10 万触达增量、默认/AUUC 标记）；右侧是所选策略的读数、口径冲突说明、Qini 曲线、当前容量策略表。十分位与匿名特征区间收在可展开的“探索性证据”。
- **下一轮验证设计**：评审台内嵌二比例样本量/功效计算（基线率、MDE pp、α、功效、处理占比），输出总样本/处理/对照，并提示随机 holdout 所需规模；纯设计参考。
- **新增覆盖人群**按全体得分统一排序，查看相邻两档间新增用户的事件率差与 Newcombe–Wilson 区间，点击可读两组计数。模型选择仍用 ADR 0001 的验证集规则。
- **评审记录**：`导出评审记录` 或 `打印 / PDF`（打印时只输出 memo）；包含口径、容量、视角、当前策略、冲突、候选读数、验证设计、预算假设与边界。
- **实验体检**：visit / conversion ATE 与 95% CI、12 个匿名特征 SMD 平衡图、70/15/15 切分样本量表、口径清单。
- **预算压力**：可调结果口径、触达比例、单次触达成本、单次结果价值；显示策略结果、情景净价值、随机投放对照与净价值曲线；与默认策略/响应模型对比。
- **方法与数据**：术语与口径、数据与实现、边界、来源与复现、GLOSSARY / ADR / README 链接。
- 一级导航为「评审台 / 实验体检 / 预算压力 / 方法与数据」；旧 hash `#lab`、`#models`、`#audience` 兼容映射到 `#review`。

## 关键结果与口径（未改变）

- 13,979,592 行，treatment 85% / control 15%，70/15/15 随机切分（种子 42）；12 个特征最大 |SMD| 0.0488。
- 测试集 ATE：visit +1.041pp（95% CI [0.967, 1.115]pp，相对 +27.2%）；conversion +0.108pp（95% CI [0.091, 0.126]pp，相对 +55.1%）。
- visit 验证集 top 5–30% 平均 uplift 选 **X-learner**（5.61pp；响应 4.40pp / T 5.34pp）；conversion 选响应模型。
- 测试集 visit：top-5% X-learner 9.10pp（随机 1.04pp，8.7×）、top-10% 6.21pp、top-20% 3.91pp；模型差值通过固定排序的配对 bootstrap 给出。
- 整体 AUUC：按验证集实际人数折算，验证集每 10 万为响应 724.8 > T 723.8 > X 712.8；测试集/10 万为响应 737.9 > T 718.2 > X 701.1；与 top-10% 的策略读数（X 6.21pp vs 响应 5.01pp）冲突。默认按 ADR 0001 的 top-K 验证口径；AUUC 视角只作审阅，并强制在冲突说明与 memo 中披露。
- per100k 是处理等价的“每 10 万触达增量”，不含成本/价值；默认预算参数（visit：成本 0.5、价值 20；conversion：成本 0.5、价值 800）仅示意。
- 表单术语已统一：政策 → 策略；policy result → 策略结果；net policy value → 情景净价值。`GLOSSARY.md` 与 ADR 0003 同步。

## 数据与文件

- `docs/data/{meta,experiment,visit,conversion}.json` 由 `incrementlab/report.py` 从已提交的 `data/processed/` 结果重建；页面只读这些文件。
- 新增 `incrementlab/design.py`：二比例样本量/功效与 holdout 池规模函数（与前端公式一致，α=0.05/0.10、power=80%/90%）。
- `incrementlab/report.py` 负责中文报告、README 与 `docs/data/*.json`；修改文案或 README 需改 `report.py` 后跑 `python -m incrementlab report`，不重训模型。
- `incrementlab/capacity.py` 生成各 1% 分段汇总与核对信息。已提交 `data/processed/capacity_*.json`，无需个体分数即可重建页面。`python -m incrementlab.capacity` 可用本地测试得分重算汇总，任一容量与发布结果不符时会停止。
- `config.json` 的 `report_version_date` 是报告版本日期，更新分析或口径时同步修改。数值核对包括 `tests/test_capacity.py`。

## 常用命令

```powershell
# 在仓库根目录运行
py -3 -m incrementlab report   # 从已提交结果重建 docs/data、报告与 README
py -3 -m unittest discover -s tests -v
# 全流程（需要原始数据）：python -m incrementlab all
# 本地预览：在 docs 目录运行 py -3 -m http.server 8822 --bind 127.0.0.1
```

## 关键约束与已知坑

- `report.py` 会重写 `README.md`、`reports/analysis_report.md` 和 `docs/data/*.json`；不要只手改这些生成物。
- 默认模型选择规则（ADR 0001）不变；不要因为切换 AUUC 视角就改变默认选中或把两者差值说成显著。
- 模型配对差值与新增人群的区间估计应分开阅读。conversion 是稀疏次要结果（0.2%–0.3%），绝对 CI 窄不等于相对不确定性小。
- 十分位与特征区间是探索性证据；f0–f11 匿名，不是年龄/消费力等画像，也不能当作可部署人群。
- 预算的金额只是成本/价值假设下的情景净价值，不是 Criteo 商业参数或真实利润。
- 页面不加载代码中的实验数据以外的源；原 `data/processed` 与 `docs/data` 数字保持不变。旧 `search-index.json` / 全局命令面板 / 跨项目入口已删除，不重新引入。
- **测试集完整化（2026-12-26）**：`uplift.py` 对测试集输出固定排序配对 bootstrap（Poisson(1)，B=500，seed=42）的 top-K 95% CI 与 6 档容量 × 3 对模型差值 CI（`policy_ci`）；`visit` 在 top-5%/10% 上 X-learner 显著优于响应模型（+3.22pp [+2.44, +4.04] / +1.20pp [+0.77, +1.59]），top-15%–30% 差值跨 0，top-50% 响应模型反超；`conversion` 相对 CI 宽度 38%–61% 验证稀疏不确定性。URL hash 支持分享完整口径/容量/视角/验证设计与预算参数；评审场景支持 `localStorage["incrementlab.scenarios.v1"]` 保存/对比与 JSON 导出/导入。`verify.yml` 已加生成物防漂移校验。
- 前端 z 值表（α 0.05/0.10、power 80%/90%）与 `design.py` 的 NormalDist 值一致（已有单测强校验）；改算法要两边同步并更新测试。
