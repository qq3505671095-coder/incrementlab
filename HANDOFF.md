# IncrementLab 项目交接

更新时间：2026-12-23（北京时间）

## 当前状态

- 在线看板：https://qq3505671095-coder.github.io/incrementlab/ （`main` / `docs`）
- 仓库：https://github.com/qq3505671095-coder/incrementlab
- 本地：`D:\codex\incrementlab`
- 数据：`criteo/criteo-uplift`（Hugging Face）`criteo-research-uplift-v2.1.csv.gz`，revision `2424920019e49d52d72c13ac1143ec5d53af276b`，311,422,618 字节，SHA256 `2716e1bf…f616dc`，CC BY-NC-SA 4.0；原始 gzip / Parquet 不入库。

## 关键结果与口径

- 13,979,592 行，treatment 85% / control 15%，70/15/15 随机切分（按 chunk 固定种子 42，分层均衡）；12 个特征最大 |SMD| 0.0488。
- 测试集 ATE：visit +1.041pp（95% CI [0.967, 1.115]pp，相对 +27.2%）；conversion +0.108pp（CI [0.091, 0.126]pp，相对 +55.1%）。
- 模型选择：用验证集 top 5%/10%/15%/20%/30% 平均 uplift（不是整体 AUUC 选模型）。visit 选 **X-learner**（验证均值 5.61pp vs 响应 4.40pp / T 5.34pp）；conversion 选响应模型（验证均值见 JSON）。
- 测试集 top-K（visit，X-learner）：top-5% 9.10pp（9,104/10 万；随机 1.04pp 的 8.7×）、top-10% 6.21pp、top-20% 3.91pp、top-30% 2.91pp。
- 反直觉点：整体 AUUC（每 10 万）响应 737.9 > T 718.2 > X 701.1（随机 520.6），但 top-10% 运营值 X 6.21pp > 响应 5.01pp；报告里解释“模型选择要跟预算容量对齐”。
- `per100k` 为处理等价的政策结果尺度（Qini 的 inc / nt × 10 万），假设选中目标全部进入处理分配；随机对照用 ATE；预算模拟器用 `budget` / `budget_response` 预计算表插值。主分析按 `treatment` 分配估计，`exposure` 仅记录实际曝光，二者不混写。
- 2026-12-23 重塑：首屏改为容量约束下的候选策略比较；明确 top-K 是测试集点估计，6.21pp 与 5.01pp 的差没有模型差值 CI；conversion 仅作稀疏次要指标（绝对 CI 更窄，但相对不确定性更大）；policy result 与示意 net policy value 已分开。
- 十分位为“实验组/对照组内分别按 score 排序后合成”，decile 1 = 最高增量（D1 约 7.44pp，D10 约 0.07pp，CI 含 0）；当前数据未发现显著负向“沉睡者”。
- 分群表是测试集探索性分组（匿名特征 f0–f11），不是新数据外验证，也不能直接当业务人群标签。
- 2026-12-23 工作区视觉/交互：默认进入 `#budget` 预算模拟器；桌面改为应用顶栏 + 侧边 Explorer + 分析上下文，移动端改为横向视图导航；加入 KPI 条、`Ctrl/Cmd+K` 快速跳转和独立 `workbench.css` / `workbench.js`。数据 JSON、统计逻辑、旧 URL 与字段不变；`brief.css` 保留但不再加载。
- 2026-12-23 数据搜索：`incrementlab/search_index.py` 在 `report` 时从本项目 `docs/data/*.json` 重建索引（54 条）；主界面常驻数据探索区，顶栏与 `Ctrl/Cmd+K` 聚焦该区域，可搜 `X-learner`、`top-20%`、“有限预算先投谁”等并带入对应视图。公开界面不链接其他项目、作品集入口或 `DECISION_BRIEF.md`。
- 2026-12-24 独立化收尾：顶栏移除 `Project / IncrementLab` 外壳；项目作为独立数据产品维护，不设作品集总入口或跨项目链接。

## 常用命令

```powershell
cd D:\codex\incrementlab
py -3 -m incrementlab download   # Range 分块 + SHA256 校验
py -3 -m incrementlab build
py -3 -m incrementlab models     # visit + conversion，约 8–10 分钟（LightGBM）
py -3 -m incrementlab report
py -3 -m unittest discover -s tests -v
```

## 已知坑

- `prep_criteo.py` 是早期原型，已被 `incrementlab/prepare.py` 取代（本地文件可忽略）。
- Qini/AUUC 与 policy 表的 per100k 都已统一为 treated-equivalent（treat 全部目标用户）；不要再除以 treated_share，否则会与 policy 表不一致。
- 修改 `uplift.py` 后必须重跑 models，改 `report.py` 只需 `report`；CI 不重训模型，只验证已提交 JSON 的契约。
- 模拟器默认成本 0.5、每次访问价值 20 / 每次转化价值 800 元是演示假设，换目标时前端会自动切换默认值；不是 Criteo 真实商业参数。

