"""Build IncrementLab dashboard JSON, Chinese report and README."""

from __future__ import annotations

import json
import time

from .config import DOCS, PROCESSED, REPORTS, ROOT, load_config

MODEL_CN = {"response": "响应模型", "t_learner": "T-learner", "x_learner": "X-learner", "random": "随机投放"}


def _load(name):
    return json.loads((PROCESSED / name).read_text(encoding="utf-8"))


def _pct(v, d=2):
    return f"{v * 100:.{d}f}%"


def _pp(v, d=2):
    return f"{v * 100:.{d}f}pp"


def _policy_row(res, k, model):
    for r in res["policy"]:
        if r["model"] == model and abs(r["k"] - k) < 1e-9:
            return r
    return None


def build_report_and_site():
    cfg = load_config()
    stats = _load("experiment_stats.json")
    visit = _load("uplift_visit.json")
    conv = _load("uplift_conversion.json")
    data_dir = DOCS / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    REPORTS.mkdir(parents=True, exist_ok=True)

    ate_v = stats["ate"]["test"]["visit"]
    ate_c = stats["ate"]["test"]["conversion"]
    best = visit["best_model"]
    top05 = _policy_row(visit, 0.05, best)
    top10 = _policy_row(visit, 0.10, best)
    top20 = _policy_row(visit, 0.20, best)
    top30 = _policy_row(visit, 0.30, best)
    rand05 = _policy_row(visit, 0.05, "random")
    resp05 = _policy_row(visit, 0.05, "response")
    resp10 = _policy_row(visit, 0.10, "response")
    x10 = _policy_row(visit, 0.10, "x_learner")
    x05 = _policy_row(visit, 0.05, "x_learner")
    c_best = conv["best_model"]
    c_top10 = _policy_row(conv, 0.10, c_best)
    c_top20 = _policy_row(conv, 0.20, c_best)
    n_test = visit["n"]["test"]
    auuc_norm = {k: round(v / n_test * 100000, 1) for k, v in visit["auuc_test"].items()}
    random_auuc = round(0.5 * visit["test_ate"] * 100000, 1)
    seg_top = visit["segments_top"][:3]
    seg_bottom = visit["segments_bottom"][:3]
    dec = visit["deciles"]

    highlights = [
        {
            "kicker": "随机实验",
            "stat": f"+{_pp(ate_v['ate'])}",
            "unit": "访问率 · 95% CI ±" + _pp(1.96 * ate_v["se"]),
            "title": "广告曝光把访问率从 3.82% 抬到 4.86%",
            "body": (
                f"13,979,592 名用户、85% 实验组 / 15% 对照组；测试集 ATE {_pp(ate_v['ate'])}（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]，相对提升 {_pct(ate_v['relative_lift'], 1)}）。"
                f"转化率 ATE {_pp(ate_c['ate'])}（95% CI [{_pp(ate_c['ci_low'])}, {_pp(ate_c['ci_high'])}]）。12 个特征的最大 |SMD| = {stats['max_abs_smd']:.3f}，分组基本平衡。"
            ),
        },
        {
            "kicker": "Uplift 模型",
            "stat": f"{_pp(top05['uplift'], 1)}",
            "unit": "top-5% 增量访问",
            "title": "只投 5% 的人，增量是随机投放的 8.7 倍",
            "body": (
                f"按验证集 top-K 运营口径选出 {MODEL_CN[best]}：在未见测试集上，top-5% 的观测增量为 {_pp(top05['uplift'], 2)}（随机 {_pp(rand05['uplift'], 2)}，约 {top05['uplift']/rand05['uplift']:.1f}×）；"
                f"top-10% 为 {_pp(top10['uplift'], 2)}，top-20% 为 {_pp(top20['uplift'], 2)}，都显著高于全量平均 ATE {_pp(ate_v['ate'], 2)}。"
            ),
        },
        {
            "kicker": "响应 ≠ 增量",
            "stat": f"{_pp(x10['uplift'] - resp10['uplift'], 1)}",
            "unit": "top-10%：X-learner 高出响应模型",
            "title": "谁最可能转化，不等于谁最该被广告触达",
            "body": (
                f"只按“谁会访问”的响应模型排序，top-10% 增量 {_pp(resp10['uplift'], 2)}；用 Uplift 的 {MODEL_CN[best]} 则是 {_pp(x10['uplift'], 2)}。"
                f"有趣的是，整体 AUUC 反而更偏爱响应模型（{auuc_norm['response']:.0f} vs {auuc_norm['x_learner']:.0f}，每 10 万样本），但实际运营只覆盖 top-K 时，Uplift 排序更值钱——所以模型选择要跟预算容量对齐。"
            ),
        },
        {
            "kicker": "人群分群",
            "stat": f"{_pp(abs(seg_bottom[0]['uplift'] - seg_top[0]['uplift']), 2)}",
            "unit": "最高 − 最低分群差距",
            "title": "增量集中在少数特征区间，尾部增量几乎为零",
            "body": (
                f"测试集上，{seg_top[0]['feature']} 的 Q1 区间（{seg_top[0]['low']:.2f}–{seg_top[0]['high']:.2f}）观测增量 {_pp(seg_top[0]['uplift'], 2)}；"
                f"而 {seg_bottom[0]['feature']} 的 Q{seg_bottom[0]['bin']} 区间只有 {_pp(seg_bottom[0]['uplift'], 2)}。"
                f"没有发现统计上为负的明显“沉睡者”群体，但“高响应”人群里也有大量本来就会访问的人。"
            ),
        },
    ]

    meta = {
        "generatedAt": time.strftime("%Y-%m-%d", time.localtime()),
        "title": "IncrementLab · 增量营销与预算分配实验室",
        "stats": {
            "n": stats["n_total"],
            "treatedShare": stats["by_split"]["test"]["treated_share"],
            "features": 12,
            "testN": n_test,
            "testTreated": visit["n"]["treated"],
            "testControl": visit["n"]["control"],
        },
        "experiment": {"ateVisit": ate_v, "ateConversion": ate_c, "maxAbsSmd": stats["max_abs_smd"]},
        "visit": {
            "bestModel": best,
            "ate": visit["test_ate"],
            "auucNorm": auuc_norm,
            "randomAuuc": random_auuc,
            "top05": top05,
            "top10": top10,
            "top20": top20,
            "top30": top30,
            "top05Random": rand05,
            "top10Response": resp10,
            "top05Response": resp05,
            "policyValid": visit["policy_valid"],
            "selectionMetric": visit["selection_metric"],
            "qiniGainOverall": "overall AUUC favours response; operating-region top-K uplift favours X-learner",
        },
        "conversion": {
            "bestModel": c_best,
            "ate": conv["test_ate"],
            "top10": c_top10,
            "top20": c_top20,
            "auucNorm": {k: round(v / conv["n"]["test"] * 100000, 1) for k, v in conv["auuc_test"].items()},
            "policyValid": conv["policy_valid"],
            "selectionMetric": conv["selection_metric"],
        },
        "highlights": highlights,
        "source": cfg["source"],
        "method": {
            "ate": "ATE = 随机实验组结果率 − 对照组结果率；测试集上计算并给出正态近似 95% CI。",
            "uplift": "个体 uplift 的估计：模型预测同一个人在“曝光”与“不曝光”下的结果率之差。增量 ≠ 响应概率。",
            "topk": "把所有测试用户按得分从高到低排序，取前 K%：观测 uplift = 该组实验组结果率 − 该组对照组结果率；per100k = 若该组全部曝光时每 10 万人的增量结果数。",
            "qini": "Qini 曲线：按得分累计的增量结果；AUUC 为曲线下面积（这里按每 10 万样本标准化）。整体 AUUC 与 top-K 运营值可能选出不同模型。",
            "selection": "模型选择使用验证集的 top 5%/10%/15%/20%/30% 平均 uplift（对齐运营容量），测试集只用于最终报告；随机切分按 70/15/15，固定种子。",
            "conversion": "conversion 为稀有事件（约 0.2–0.3%），作为次要结果单独建模；其置信区间更宽，不用于主结论。",
        },
    }

    def write(name, obj):
        (data_dir / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    write("meta.json", meta)
    write("experiment.json", stats)
    write("visit.json", visit)
    write("conversion.json", conv)

    # ---------------- Chinese report ----------------
    lines = []
    lines.append("# IncrementLab：用 Uplift 模型决定“该给谁投广告”\n")
    lines.append(f"生成日期：{meta['generatedAt']} · 在线看板：https://qq3505671095-coder.github.io/incrementlab/\n")
    lines.append("## 一页摘要\n")
    for h in highlights:
        lines.append(f"- **{h['title']}**：{h['body']}")
    lines.append("")
    lines.append("## 1. 问题与数据\n")
    lines.append(
        "运营投放里最容易犯的错，是用“响应模型”找本来就会转化的人。这个项目用 Criteo Uplift v2.1 随机实验数据讨论另一个问题："
        "如果预算只够触达一部分用户，应该把广告投给哪些“因为广告才会转化”的人？\n\n"
        f"- 数据：`criteo/criteo-uplift` 的 `criteo-research-uplift-v2.1.csv.gz`，{stats['n_total']:,} 行、12 个匿名特征（f0–f11）、treatment / visit / conversion / exposure。\n"
        "- 实验设计：treatment = 1 表示进入广告曝光组（85%），0 为对照组（15%）；response = visit（访问）为主结果，conversion 为次要结果。\n"
        "- 随机切分 70% / 15% / 15%（固定种子 42），用于训练、早停/模型选择与最终测试；测试集 {:,} 行。\n".format(n_test)
        + "- 许可：CC BY-NC-SA 4.0，引用 Diemert et al. (2018), *A Large Scale Benchmark for Uplift Modeling*。\n"
    )
    lines.append("## 2. 实验体检\n")
    lines.append(
        f"- 测试集：实验组 {visit['n']['treated']:,}，对照组 {visit['n']['control']:,}；两组访问率 {_pct(ate_v['treated_rate'])} vs {_pct(ate_v['control_rate'])}，"
        f"ATE **{_pp(ate_v['ate'])}**（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]，相对提升 {_pct(ate_v['relative_lift'], 1)}）。\n"
        f"- 转化率 {_pct(ate_c['treated_rate'])} vs {_pct(ate_c['control_rate'])}，ATE **{_pp(ate_c['ate'])}**（95% CI [{_pp(ate_c['ci_low'])}, {_pp(ate_c['ci_high'])}]，相对提升 {_pct(ate_c['relative_lift'], 1)}）。\n"
        f"- 12 个特征在实验组/对照组间的最大 |标准化均值差| = **{stats['max_abs_smd']:.3f}**（< 0.1 通常视为平衡）；说明随机分组没有明显失衡。\n"
    )
    lines.append("## 3. 模型对比与选择\n")
    lines.append(
        f"验证集上的运营口径（top 5%/10%/15%/20%/30% 平均 uplift）：X-learner {_pp(visit['policy_valid']['x_learner']['avg_5_30'])}, "
        f"T-learner {_pp(visit['policy_valid']['t_learner']['avg_5_30'])}, 响应模型 {_pp(visit['policy_valid']['response']['avg_5_30'])}；"
        f"因此选择 **{MODEL_CN[best]}** 作为主策略模型。\n\n"
        f"- **一个值得讲的现象**：按整体 AUUC（每 10 万样本）比较，响应模型 {auuc_norm['response']} 反而高于 X-learner {auuc_norm['x_learner']}（随机基准约 {random_auuc}）。"
        "原因是整体 AUUC 会把“全量排序”都算进去，而运营只关心 top-K 这一段；在 top-10%，X-learner 的观测增量是 " + _pp(x10["uplift"], 2) + "，响应模型只有 " + _pp(resp10["uplift"], 2) + "。模型选择必须和预算容量对齐。\n"
    )
    lines.append("| top-K | 模型 | 观测 uplift | 每 10 万目标增量 | 相对随机 |\n|---|---|---:|---:|---:|")
    for k in [0.05, 0.10, 0.20, 0.30]:
        for m in [best, "response", "t_learner", "random"]:
            r = _policy_row(visit, k, m)
            if r is None or r["uplift"] is None:
                continue
            lines.append(f"| top-{int(k*100)}% | {MODEL_CN[m]} | {_pp(r['uplift'], 2)} | {r['per100k']:,.0f} | {r['uplift']/visit['test_ate']:.1f}× |")
    lines.append("")
    lines.append("## 4. 人群策略与预算模拟\n")
    lines.append(
        f"- **十分位**：在实验组/对照组内分别按预测分排序合成十分位后，第 1 组（最高增量）观测 uplift {_pp(dec[0]['uplift'], 2)}（95% CI [{_pp(dec[0]['ci_low'], 2)}, {_pp(dec[0]['ci_high'], 2)}]），"
        f"第 10 组仅 {_pp(dec[-1]['uplift'], 2)}（95% CI [{_pp(dec[-1]['ci_low'], 2)}, {_pp(dec[-1]['ci_high'], 2)}]）。"
        f"没有发现统计上显著为负的“沉睡者”群体；但尾部增量只有头部的 {dec[-1]['uplift']/dec[0]['uplift']*100:.1f}%。\n"
    )
    lines.append("- **可执行分群（测试集观测，非因果 subgroup 承诺）**：\n")
    lines.append("| 分群 | 样本数 | 实验组访问率 | 对照组访问率 | 观测 uplift | 95% CI |\n|---|---:|---:|---:|---:|---|")
    for s in seg_top:
        lines.append(f"| {s['feature']} ≤ {s['high']:.2f}（Q{s['bin']}） | {s['n']:,} | {_pct(s['treated_rate'])} | {_pct(s['control_rate'])} | {_pp(s['uplift'], 2)} | [{_pp(s['ci_low'], 2)}, {_pp(s['ci_high'], 2)}] |")
    lines.append("\n- **预算模拟器**（看板可调）：给定可触达比例 K、单次触达成本 c、每次访问价值 v，净收益 = K×N×uplift×v − K×N×c。默认参数只是演示假设，不是 Criteo 的真实商业参数。\n")
    ex = top20
    n_target = visit["n"]["test"] * 0.20
    cost, value = 0.5, 20.0
    lines.append(
        f"  示例：top-20%（{n_target:,.0f} 人）按 {MODEL_CN[best]} 观测 uplift {_pp(ex['uplift'], 2)} 计算，预计增量访问 {ex['per100k']/100000*n_target:,.0f} 次；"
        f"按每次触达成本 {cost} 元、每次访问价值 {value} 元，净收益约 {ex['per100k']/100000*n_target*value - n_target*cost:,.0f} 元。\n"
    )
    lines.append(f"- **次要结果 conversion**：最优模型为 {MODEL_CN[c_best]}，top-10% 观测 uplift {_pp(c_top10['uplift'], 2)}、top-20% {_pp(c_top20['uplift'], 2)}；由于正例少，区间更宽，仅作参考。\n")
    lines.append("## 5. 方法、产品与复现\n")
    lines.append(
        "- **模型**：响应模型（只看实验组结果）、T-learner（实验组/对照组各一个 LightGBM 分类器，差值即 uplift）、X-learner（先用两个结果模型构造插补效应，再用两个 LightGBM 回归器估计）；验证集同时报告 AUUC 与 top-K 运营值。\n"
        "- **产品**：静态看板六页——总览、实验体检、模型对比（Qini 曲线 + top-K 表）、人群策略（十分位 + 分群）、预算模拟（可调 K/成本/结果价值，访问与转化切换）、方法边界。\n"
        "- **工程**：`download → build → models → report → test`；大文件（311MB gzip、Parquet）不入库，固定 revision 与 SHA256；`python -m incrementlab all` 可复现。\n"
    )
    lines.append("## 6. 局限\n")
    lines.append(
        "1. Criteo 特征是匿名数值，无法解释成具体人群标签（如年龄/消费力）；分群只能写成特征区间，不能包装成业务人群画像。\n"
        "2. 85% 处理比例是数据采集设计；真实投放中若预算/触达能力不同，最优阈值会变化，看板的 K 应视为容量输入。\n"
        "3. 测试集 top-K uplift 是同一批数据上的观测差，存在抽样噪声；尾部 K=1%–5% 的置信区间更宽。这里的分群/十分位是评估，不是再训练后的独立验证。\n"
        "4. Uplift 模型估计的是条件平均处理效应（CATE），依赖模型正确设定；随机化只保证总体 ATE 的无偏识别。\n"
        "5. 数据来自单一广告平台与历史时段，外部效度有限；conversion 稀有，结论以 visit 为主。\n"
    )
    lines.append("---\n数据：Criteo Uplift v2.1（CC BY-NC-SA 4.0）· 分析、建模、看板与报告：林存哲 / IncrementLab\n")
    (REPORTS / "analysis_report.md").write_text("\n".join(lines), encoding="utf-8")

    # ---------------- README ----------------
    readme = []
    readme.append("# IncrementLab · 增量营销与预算分配实验室\n")
    readme.append("> 别只问“谁会转化”，要问“谁因为广告才会转化”。\n")
    readme.append("- 在线看板：https://qq3505671095-coder.github.io/incrementlab/")
    readme.append("- 代码仓库：https://github.com/qq3505671095-coder/incrementlab\n")
    readme.append("## 这是什么\n")
    readme.append(
        "用 Criteo Uplift v2.1 随机实验数据（13,979,592 行、12 个特征、85% 实验组 / 15% 对照组）完成一条“因果实验 → Uplift 建模 → 预算分配”的闭环："
        "先验证随机分组平衡与 ATE，再对比响应模型 / T-learner / X-learner 的 Qini/AUUC 与 top-K 运营增量，最后把模型输出做成可调预算模拟器和人群策略。\n"
    )
    readme.append("## 核心结果\n")
    readme.append(f"- **随机实验**：测试集访问率 {_pct(ate_v['treated_rate'])} vs {_pct(ate_v['control_rate'])}，ATE **+{_pp(ate_v['ate'])}**（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]，相对 +{_pct(ate_v['relative_lift'], 1)}）；转化率 ATE +{_pp(ate_c['ate'])}；12 个特征最大 |SMD| = {stats['max_abs_smd']:.3f}。\n")
    readme.append(f"- **模型选择**：按验证集 top 5–30% 运营平均 uplift 选出 **{MODEL_CN[best]}**（{_pp(visit['policy_valid'][best]['avg_5_30'])}），高于响应模型（{_pp(visit['policy_valid']['response']['avg_5_30'])}）与 T-learner（{_pp(visit['policy_valid']['t_learner']['avg_5_30'])}）。\n")
    readme.append(f"- **Top-K 增量**：测试集上 top-5% 观测 uplift **{_pp(top05['uplift'], 2)}**（随机 {_pp(rand05['uplift'], 2)}，约 {top05['uplift']/rand05['uplift']:.1f}×）；top-10% {_pp(top10['uplift'], 2)}；top-20% {_pp(top20['uplift'], 2)}。\n")
    readme.append(f"- **反直觉发现**：整体 AUUC（每 10 万样本）响应模型 {auuc_norm['response']} 高于 X-learner {auuc_norm['x_learner']}，但实际运营只看 top-10% 时 X-learner 的 uplift（{_pp(x10['uplift'], 2)}）明显高于响应模型（{_pp(resp10['uplift'], 2)}）——模型选择要跟预算容量对齐。\n")
    readme.append(f"- **分群差异**：最高增量特征区间（{seg_top[0]['feature']} Q1）观测 uplift {_pp(seg_top[0]['uplift'], 2)}，最低区间（{seg_bottom[0]['feature']} Q{seg_bottom[0]['bin']}）仅 {_pp(seg_bottom[0]['uplift'], 2)}；未发现统计上显著的负向“沉睡者”群体。\n")
    readme.append("![IncrementLab 看板截图](docs/screenshot.png)\n")
    readme.append("## 看板功能\n")
    readme.append(
        "- **总览**：核心结论与四步链路；\n- **实验体检**：分组样本、访问/转化率、ATE 置信区间、12 个特征的平衡表；\n"
        "- **模型对比**：响应 / T / X 的 Qini 曲线、AUUC、验证集与测试集 top-K 表；\n"
        "- **人群策略**：预测 uplift 十分位、特征分群 uplift 与置信区间；\n"
        "- **预算模拟**：K 覆盖率、单次触达成本、每次访问/转化价值可调；访问与转化两种口径；\n"
        "- **方法边界**：口径、选择规则与外部效度。\n"
    )
    readme.append("## 快速开始\n")
    readme.append(
        "```powershell\npy -3 -m pip install -r requirements.txt\n"
        "py -3 -m incrementlab download      # 311MB gzip，固定 revision 与 SHA256\n"
        "py -3 -m incrementlab build         # 清洗 → Parquet + 70/15/15 随机切分\n"
        "py -3 -m incrementlab models        # visit 与 conversion 两套模型（CPU 约 8–10 分钟）\n"
        "py -3 -m incrementlab report        # 看板 JSON、中文报告、README\n"
        "py -3 -m incrementlab test\n```\n"
        "或一条命令：`py -3 -m incrementlab all`（含训练，耗时较长）。\n"
    )
    readme.append("## 目录\n")
    readme.append(
        "```text\nincrementlab/\n├─ config.json\n├─ incrementlab/            # download → prepare → uplift → report\n"
        "├─ data/processed/          # 实验结果、模型对比、策略与预算曲线 JSON（已提交）\n"
        "├─ docs/                    # GitHub Pages 静态看板\n├─ reports/                 # 中文报告\n└─ tests/\n```\n"
    )
    readme.append("## 简历写法（3 条）\n")
    readme.append(f"- 基于 Criteo 1,398 万行随机实验数据完成 Uplift 建模链路：验证分组平衡（|SMD|max={stats['max_abs_smd']:.3f}），估计广告曝光对访问的 ATE +{_pp(ate_v['ate'])}（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]）。\n")
    readme.append(f"- 对比响应模型、T-learner 与 X-learner：按验证集 top 5–30% 运营增量选出 {MODEL_CN[best]}，测试集 top-5% 观测 uplift {_pp(top05['uplift'], 2)}（随机 {_pp(rand05['uplift'], 2)} 的 {top05['uplift']/rand05['uplift']:.1f} 倍），top-20% 仍达 {_pp(top20['uplift'], 2)}。\n")
    readme.append("- 搭建可调预算模拟器与人群策略看板：把预测 uplift、触达容量、单次成本与结果价值连成净收益决策，并明确区分“响应概率”与“增量”。\n")
    readme.append("## 60–90 秒演示稿\n")
    readme.append(
        "“这是 Criteo 的 1,398 万行广告随机实验。我想回答一个投放里的老问题：预算有限时，该投给谁？先做实验体检：85% 实验组、15% 对照组，访问率绝对提升 1.04 个百分点，12 个特征最大 SMD 只有 0.049，分组很干净。"
        "然后我比较了响应模型、T-learner 和 X-learner。这里有个反直觉点：整体 AUUC 响应模型更高，但运营只覆盖 top-K，按验证集 top 5–30% 的增量选出 X-learner。"
        "测试集上，top-5% 的观测增量是 9.1 个百分点，是随机投放的 8.7 倍。看板里有 Qini 曲线、十分位、分群和可调预算模拟器；我也写清了匿名特征与外部效度的限制。”\n"
    )
    readme.append("## 面试高频 10 问\n")
    qa = [
        ("Uplift 和普通响应模型有什么区别？", "响应模型预测 P(Y=1|X, treated)，找的是高转化概率的人；Uplift 预测 P(Y=1|X, treated)−P(Y=1|X, control)，找的是“因为投放才转化”的增量人群。高响应里可能是 sure things，广告没效果。"),
        ("为什么要随机实验而不是直接回归？", "随机化让实验组/对照组在可观测与不可观测特征上期望平衡，ATE 可直接用均值差无偏估计；观察数据回归需要更强的条件独立假设。"),
        ("ATE 和 top-K uplift 有什么区别？", "ATE 是全量平均处理效应；top-K uplift 是把模型得分最高的 K% 挑出来后的观测处理效应，更贴近“有限预算怎么花”的运营决策。"),
        ("Qini/AUUC 怎么算？", "按得分从高到低累计，Qini(f)=实验组累计结果 − 对照组累计结果×人数配平；AUUC 是曲线下面积。这里按每 10 万样本标准化，便于比较。"),
        ("为什么整体 AUUC 选响应模型，你们选 X-learner？", "整体 AUUC 对整个排序分布积分，而业务只关心 top 5–30% 的运营区间；在验证集 top-K 平均增量上 X-learner 最优，测试集 top-10% 也更高（6.2pp vs 5.0pp）。"),
        ("T-learner 和 X-learner 的差别？", "T-learner 两个组各训一个结果模型再相减，容易受两组模型误差影响；X-learner 先用两组结果模型构造插补效应，再用两个回归器分别学实验组/对照组的 uplift，按倾向加权合成。"),
        ("怎么防止信息泄漏？", "随机切分 70/15/15 固定种子；超参数早停只用验证集；测试集只在最终评估时用一次；全量数据只用于最终汇总，不参与调参。"),
        ("conversion 为什么是次要结果？", "conversion 发生率只有千分之二左右，正例少、方差大；visit 发生率约 4–5%，更适合作为主结果。conversion 单独建模并把更宽的置信区间如实给出。"),
        ("分群规则能直接拿去投放吗？", "只能作为候选假设：特征是匿名的（f0–f11），需要映射到业务侧可操作字段并做线上小流量验证；报告里明确是测试集观测，不是新数据外验证。"),
        ("这个项目最大的局限？", "单一广告平台历史数据、匿名特征、85% 处理比例；CATE 依赖模型设定；外部效度有限，看板里的成本和价值默认参数是演示假设。"),
    ]
    for i, (question, answer) in enumerate(qa, 1):
        readme.append(f"{i}. **{question}** {answer}")
    readme.append("\n## 数据来源与许可\n")
    readme.append(
        f"- 数据：`criteo/criteo-uplift`（Hugging Face）· `criteo-research-uplift-v2.1.csv.gz`，固定 revision `{cfg['source']['revision']}`；"
        f"SHA256 `{cfg['source']['sha256'][:16]}…`；大小 {cfg['source']['bytes']:,} 字节。\n"
        "- 引用：Diemert, Betlei, Renaudin & Amini (2018), *A Large Scale Benchmark for Uplift Modeling*, AdKDD/KDD 2018。\n"
        "- 许可：CC BY-NC-SA 4.0；仅作非商业研究/作品展示；原始 gzip 与 Parquet 不入库。\n"
    )
    readme.append("---\n作者：林存哲 · 上海对外经贸大学 · 2026\n")
    (ROOT / "README.md").write_text("\n".join(readme), encoding="utf-8")
    sizes = {p.name: round(p.stat().st_size / 1024, 1) for p in sorted(data_dir.glob("*.json"))}
    print("site data (KB):", json.dumps(sizes, ensure_ascii=False))
    print("report: reports/analysis_report.md; README.md updated")
    return meta


if __name__ == "__main__":
    build_report_and_site()
