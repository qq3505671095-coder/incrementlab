# IncrementLab 项目交接

更新时间：2026-12-25（北京时间）

## 当前状态

- 在线工具：https://qq3505671095-coder.github.io/incrementlab/ （`main` / `docs`）
- 仓库：https://github.com/qq3505671095-coder/incrementlab
- 本地：`D:\codex\incrementlab`
- 定位：Criteo 随机实验的“增量实验台”。先检查实验，再按触达容量比较候选策略，最后在明确假设下模拟预算；不是投放系统或 ROI 承诺。
- 数据：`criteo/criteo-uplift` · `criteo-research-uplift-v2.1.csv.gz`，revision `2424920019e49d52d72c13ac1143ec5d53af276b`，311,422,618 字节，SHA256 `2716e1bf0fd157a93b5bf86924d9088419dfbac2022c6cd90030220634f616dc`，CC BY-NC-SA 4.0；原始 gzip / Parquet 不入库。

## 当前工具形态

- **实验台**：默认首屏；结果口径（visit / conversion）、触达容量（top 5/10/15/20/30/50%）、候选策略（自动/响应/T/X）控制；读数、Qini 曲线与 top-K 模型表同步更新；下方是 12 特征 SMD 分组体检。
- **模型对比**：visit / conversion 切换；响应、T-learner、X-learner 的 AUUC、验证 top 5–30% 均值、验证与测试 top-K；Qini 与 top-K 表。
- **人群策略**：十分位柱状图（带 95% CI）、十分位明细、匿名特征区间候选；明确是探索性假设，不是可部署人群包。
- **预算模拟**：可调 K、单次触达成本、单次访问/转化价值；显示 policy result、情景净价值、随机/响应对照与净价值曲线。
- **方法**：口径、模型结构、数据切分、源数据与边界。

## 关键结果与口径

- 13,979,592 行，treatment 85% / control 15%，70/15/15 随机切分；12 个特征最大 |SMD| 0.0488。
- 测试集 ATE：visit +1.041pp（95% CI [0.967, 1.115]pp，相对 +27.2%）；conversion +0.108pp（95% CI [0.091, 0.126]pp，相对 +55.1%）。
- visit 验证集 top 5–30% 平均 uplift 选 **X-learner**（5.61pp；响应 4.40pp / T 5.34pp）；conversion 选响应模型。
- 测试集 visit：top-5% X-learner 9.10pp（随机 1.04pp，8.7×）、top-10% 6.21pp、top-20% 3.91pp；top-K 是观测点估计，没有模型差值 CI。
- 整体 AUUC/10 万：响应 737.9 > T 718.2 > X 701.1（随机 520.6）；与 top-10% 政策值（X 6.21pp vs 响应 5.01pp）冲突，已明确按容量口径选模型。
- conversion 是稀疏次要结果，正例少、相对不确定性更大；主结论以 visit 为准。
- per100k 是处理等价的政策结果尺度，不含成本/价值，也不表示实际曝光效果；预算页成本 0.5、访问价值 20、转化价值 800 都是示意默认值。

## 常用命令

```powershell
cd D:\codex\incrementlab
py -3 -m incrementlab download
py -3 -m incrementlab build
py -3 -m incrementlab models
py -3 -m incrementlab report
py -3 -m unittest discover -s tests -v
```

## 已知坑

- `report.py` 读取已提交的实验/模型 JSON；改文案或 README 后跑 `report`，不需要重训模型。
- 页面只加载 `assets/lab.css` / `assets/lab.js`；旧 `app.js`、`style.css`、`brief.css`、`workbench.css/js`、`search-index.json`、`incrementlab/search_index.py`、`DECISION_BRIEF.md` 已删除。
- 预算模拟需要 `budget` / `budget_response` 两个 49 点表；插值只对少量字段做线性插值。
- 不要把 `per100k` 再乘 treated_share；它是处理等价的政策结果尺度。
- treatment 是随机分配，exposure 只是实际曝光记录，不能混写。
- 页面通过 `fetch` 读取 JSON，本地需 HTTP 服务器（如 `py -3 -m http.server 8822 --bind 127.0.0.1` 在 `docs` 目录）。
