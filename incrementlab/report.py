"""Build IncrementLab dashboard JSON, Chinese report and README."""

from __future__ import annotations

import json

from .capacity import capacity_report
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
    for result in (visit, conv):
        counts = _load(f"capacity_{result['outcome']}.json")
        result["capacity"] = capacity_report(counts, result, cfg["k_grid"])
    marginal = visit["capacity"]["bands"][visit["best_model"]][2]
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
    def write_ci(k, model):
        entry = visit.get("policy_ci", {}).get("by_k", {}).get(f"{k:.2f}", {}).get(model)
        return entry
    x05_ci = write_ci(0.05, best)
    x10_ci = write_ci(0.10, best)
    diff_x_resp10 = next(
        (d for d in visit.get("policy_ci", {}).get("diffs", []) if abs(d["k"] - 0.10) < 1e-9 and d["model_a"] == best and d["model_b"] == "response"),
        None,
    )
    diff_x_resp05 = next(
        (d for d in visit.get("policy_ci", {}).get("diffs", []) if abs(d["k"] - 0.05) < 1e-9 and d["model_a"] == best and d["model_b"] == "response"),
        None,
    )
    seg_top = visit["segments_top"][:3]
    seg_bottom = visit["segments_bottom"][:3]
    dec = visit["deciles"]

    highlights = [
        {
            "kicker": "随机实验",
            "stat": f"+{_pp(ate_v['ate'])}",
            "unit": "访问率 · 95% CI ±" + _pp(1.96 * ate_v["se"]),
            "title": "处理分配提高了 visit 的总体结果率",
            "body": (
                f"visit 为主结果：13,979,592 名用户、85% 处理分配组 / 15% 对照组，测试集 ATE {_pp(ate_v['ate'])}（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]）。"
                f"conversion 仅作次要结果：ATE {_pp(ate_c['ate'])}（95% CI [{_pp(ate_c['ci_low'])}, {_pp(ate_c['ci_high'])}]），正例稀疏、相对不确定性更大。"
                f"12 个特征的最大 |SMD| = {stats['max_abs_smd']:.3f}，分组基本平衡；exposure 只记录实际曝光，不替代 treatment 分配。"
            ),
        },
        {
            "kicker": "Uplift 模型",
            "stat": f"{_pp(top05['uplift'], 1)}",
            "unit": "top-5% 访问增量点估计",
            "title": "小容量头部排序提高了点估计增量",
            "body": (
                f"按验证集 top-K 运营口径选出 {MODEL_CN[best]}：在未见测试集上，top-5% 的观测增量为 {_pp(top05['uplift'], 2)}"
                + (f"（95% CI [{_pp(x05_ci['ci_low'], 2)}, {_pp(x05_ci['ci_high'], 2)}]）" if x05_ci else "")
                + f"（随机 {_pp(rand05['uplift'], 2)}，约 {top05['uplift']/rand05['uplift']:.1f}×）；"
                f"top-10% 为 {_pp(top10['uplift'], 2)}"
                + (f"（95% CI [{_pp(x10_ci['ci_low'], 2)}, {_pp(x10_ci['ci_high'], 2)}]）" if x10_ci else "")
                + f"，top-20% 为 {_pp(top20['uplift'], 2)}。CI 为固定排序配对 bootstrap（B={visit.get('policy_ci', {}).get('n_boot', 0)}），反映给定训练得分下的测试集抽样误差，不含重训方差。"
            ),
        },
        {
            "kicker": "响应 ≠ 增量",
            "stat": f"{_pp(x10['uplift'] - resp10['uplift'], 1)}",
            "unit": "top-10%：访问 uplift 的点估计差",
            "title": "谁更可能访问，不等于谁更该被处理分配",
            "body": (
                f"只按“谁会访问”的响应模型排序，top-10% 增量 {_pp(resp10['uplift'], 2)}；用 Uplift 的 {MODEL_CN[best]} 则是 {_pp(x10['uplift'], 2)}。"
                + (f"配对 bootstrap 95% 差值为 {_pp(diff_x_resp10['diff'], 2)}（[{_pp(diff_x_resp10['ci_low'], 2)}, {_pp(diff_x_resp10['ci_high'], 2)}]），在给定当前模型得分的测试集内不跨 0；" if diff_x_resp10 else "")
                + f"但整体 AUUC 反而更偏爱响应模型（{auuc_norm['response']:.0f} vs {auuc_norm['x_learner']:.0f}，每 10 万样本）。小容量与全量积分的排序口径冲突依然存在，且不含重训方差，仍需独立实验复测。"
            ),
        },
        {
            "kicker": "探索性区间",
            "stat": f"{_pp(abs(seg_bottom[0]['uplift'] - seg_top[0]['uplift']), 2)}",
            "unit": "最高 − 最低分群差距",
            "title": "匿名特征区间只用于形成下一轮假设",
            "body": (
                f"测试集上，{seg_top[0]['feature']} 的 Q1 区间（{seg_top[0]['low']:.2f}–{seg_top[0]['high']:.2f}）观测增量 {_pp(seg_top[0]['uplift'], 2)}；"
                f"而 {seg_bottom[0]['feature']} 的 Q{seg_bottom[0]['bin']} 区间只有 {_pp(seg_bottom[0]['uplift'], 2)}。"
                f"这些区间是测试集内探索性结果，不是新数据外验证或可部署人群规则；高访问响应也不等于高增量。"
            ),
        },
    ]

    meta = {
        "generatedAt": cfg["report_version_date"],
        "title": "IncrementLab · 增量实验台",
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
            "ate": "主 estimand 是 treatment 随机分配效应：测试集处理分配组结果率 − 对照组结果率，并给出正态近似 95% CI；exposure 只记录实际曝光，不替代处理分配。",
            "uplift": "个体 uplift 估计：同一单元在“进入处理分配”与“留在对照分配”两个潜在条件下的结果率之差。增量 ≠ 响应概率，也不等同于实际曝光效应。",
            "topk": "把所有测试用户按得分排序并取前 K%：观测 uplift = 该子集处理分配组结果率 − 对照组结果率；per100k 是处理等价的策略结果尺度，把选中组增量按处理人数标准化到 10 万，不含成本/价值，也不表示全员实际曝光。",
            "qini": "Qini 曲线：按得分累计的增量结果；AUUC 为曲线下面积（这里按每 10 万样本标准化）。整体 AUUC 与 top-K 运营值可能选出不同模型。",
            "selection": "模型选择使用验证集的 top 5%/10%/15%/20%/30% 平均 uplift（对齐运营容量），测试集只用于最终报告与固定排序配对 bootstrap 95% CI（Poisson(1)，B=500）；随机切分按 70/15/15，固定种子。CI 仅衡量给定训练得分下的测试抽样误差，不含重训方差，仍需独立实验复测。",
            "conversion": "conversion 为稀疏次要结果（约 0.2–0.3%），单独建模。ATE 的绝对 CI 宽度约 0.035pp，小于 visit 的 0.148pp，但相对事件率与相对 CI 宽度显著大于 visit（如 top-10% 相对 CI 宽度 48% 对 17%），解释需谨慎。",
            "policyResult": "策略结果（Policy result）是给定容量 K 下选中子集的结果增量（top-K uplift / per100k），只描述容量约束内的观测结果，不含成本或价值假设。",
            "netPolicyValue": "情景净价值（Net policy value）是在实验台示意假设下，用策略结果乘以每次结果价值、再减去目标人数乘单次触达成本得到的情景净价值；它不是观察到的商业结果或利润。",
        },
    }

    def write(name, obj):
        (data_dir / name).write_text(json.dumps(obj, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")

    meta["method"]["marginal"] = (
        "固定测试集排名，分别统计相邻容量之间新增人群的处理组与对照组事件率。"
        "95% 区间采用 Newcombe–Wilson 法，逐段计算，未做多重比较校正。"
    )
    write("meta.json", meta)
    write("experiment.json", stats)
    write("visit.json", visit)
    write("conversion.json", conv)

    # ---------------- Chinese report ----------------
    lines = []
    lines.append("# IncrementLab：随机实验下的 top-K 策略评估\n")
    lines.append(f"报告版本日期 {meta['generatedAt']} · 在线项目：https://qq3505671095-coder.github.io/incrementlab/\n")
    lines.append("## 一页摘要\n")
    for h in highlights:
        lines.append(f"- **{h['title']}**：{h['body']}")
    lines.append("")
    lines.append("## 1. 问题与数据\n")
    lines.append(
        "有限触达预算下，响应模型与 Uplift 模型可能给出不同排序。这个项目用 Criteo Uplift v2.1 随机实验数据讨论："
        "当运营只能覆盖 top-K 时，模型选择能否与触达容量和目标对齐？\n\n"
        f"- 数据：`criteo/criteo-uplift` 的 `criteo-research-uplift-v2.1.csv.gz`，{stats['n_total']:,} 行、12 个匿名特征（f0–f11）、treatment / visit / conversion / exposure。\n"
        "- 实验设计：treatment = 1 表示进入处理分配组（85%），0 为对照组（15%）；response = visit（访问）为主结果，conversion 为次要结果。\n"
        "- 口径：主分析按 treatment 计算分配效应；exposure 仅用于描述实际曝光，二者不混用。\n"
        "- 随机切分 70% / 15% / 15%（固定种子 42），用于训练、早停/模型选择与最终测试；测试集 {:,} 行。\n".format(n_test)
        + "- 许可：CC BY-NC-SA 4.0，引用 Diemert et al. (2018), *A Large Scale Benchmark for Uplift Modeling*。\n"
    )
    lines.append("## 2. 实验体检\n")
    lines.append(
        f"- 测试集：处理分配组 {visit['n']['treated']:,}，对照组 {visit['n']['control']:,}；两组访问率 {_pct(ate_v['treated_rate'])} vs {_pct(ate_v['control_rate'])}，"
        f"ATE **{_pp(ate_v['ate'])}**（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]，相对提升 {_pct(ate_v['relative_lift'], 1)}）。\n"
        f"- 次要结果 conversion：{_pct(ate_c['treated_rate'])} vs {_pct(ate_c['control_rate'])}，ATE **{_pp(ate_c['ate'])}**（95% CI [{_pp(ate_c['ci_low'])}, {_pp(ate_c['ci_high'])}]）。"
        f"其绝对 CI 宽度约 {_pp(ate_c['ci_high'] - ate_c['ci_low'], 3)}，小于 visit 的 {_pp(ate_v['ci_high'] - ate_v['ci_low'], 3)}，但正例稀疏、相对事件率和效应量的不确定性更大。\n"
        f"- 12 个特征在实验组/对照组间的最大 |标准化均值差| = **{stats['max_abs_smd']:.3f}**（< 0.1 通常视为平衡）；说明随机分组没有明显失衡。\n"
    )
    lines.append("## 3. 模型对比与选择\n")
    lines.append(
        f"验证集上的运营口径（top 5%/10%/15%/20%/30% 平均 uplift）：X-learner {_pp(visit['policy_valid']['x_learner']['avg_5_30'])}, "
        f"T-learner {_pp(visit['policy_valid']['t_learner']['avg_5_30'])}, 响应模型 {_pp(visit['policy_valid']['response']['avg_5_30'])}；"
        f"因此选择 **{MODEL_CN[best]}** 作为当前容量口径下的候选主模型。\n\n"
        f"- **不同排序指标的选择**：按整体 AUUC（每 10 万样本）比较，响应模型 {auuc_norm['response']} 反而高于 X-learner {auuc_norm['x_learner']}（随机基准约 {random_auuc}）。"
        "原因是整体 AUUC 会把“全量排序”都算进去，而运营只关心 top-K 这一段；在 top-10%，X-learner 的观测增量点估计是 " + _pp(x10["uplift"], 2) + "，响应模型是 " + _pp(resp10["uplift"], 2) + "。"
        f"两者差值在测试集固定排序配对 bootstrap 下为 {_pp(diff_x_resp10['diff'], 2)}（95% CI [{_pp(diff_x_resp10['ci_low'], 2)}, {_pp(diff_x_resp10['ci_high'], 2)}]），不含重训方差；模型选择必须和预算容量对齐，并经独立实验复测。\n"
        if diff_x_resp10
        else "两者差值未提供 CI；模型选择必须和预算容量对齐，并经独立实验复测。\n"
    )
    lines.append("| top-K | 模型 | 观测 uplift | 95% CI | 每 10 万目标增量 | 相对随机 |\n|---|---|---:|---:|---:|---:|")
    for k in [0.05, 0.10, 0.20, 0.30]:
        for m in [best, "response", "t_learner", "random"]:
            r = _policy_row(visit, k, m)
            if r is None or r["uplift"] is None:
                continue
            ci = f"[{_pp(r['ci_low'], 2)}, {_pp(r['ci_high'], 2)}]" if r.get("ci_low") is not None else "—"
            lines.append(f"| top-{int(k*100)}% | {MODEL_CN[m]} | {_pp(r['uplift'], 2)} | {ci} | {r['per100k']:,.0f} | {r['uplift']/visit['test_ate']:.1f}× |")
    lines.append("")
    lines.append("## 4. 候选策略与预算情景\n")
    lines.append("### 扩大覆盖时新增的人群\n")
    lines.append(
        f"按 {MODEL_CN[best]} 给测试集统一排序。前 10% 的整组访问增量为 {_pp(top10['uplift'])}，"
        f"继续扩大至 15% 时，新纳入的 {marginal['n']:,} 人中，访问率差为 {_pp(marginal['uplift'])}。"
        "以下只统计每段新纳入的实验单元，处理与对照分别计算分母。各段使用 Newcombe–Wilson 95% 区间，未做多重比较校正，也未反映重训方差。\n"
    )
    lines.append("| 得分排名段 | 新纳入人数 | 处理组访问 / 人数 | 对照组访问 / 人数 | 访问率差 | 95% 区间 |\n|---|---:|---:|---:|---:|---|")
    for b in visit["capacity"]["bands"][best]:
        lines.append(
            f"| {b['from_pct']}%–{b['to_pct']}% | {b['n']:,} | {b['treated_events']:,} / {b['treated_n']:,} "
            f"| {b['control_events']:,} / {b['control_n']:,} | {_pp(b['uplift'])} "
            f"| {_pp(b['ci_low'])} 至 {_pp(b['ci_high'])} |"
        )
    lines.append("\n若一次触达成本为 0.5 元、一次访问价值为 20 元，则成本门槛为 2.50 个百分点。"
                 "此情景下可优先复测区间跨越门槛的分段。实际成本与价值需要另行验证。\n")
    lines.append("### 其他分组与预算示例\n")
    lines.append(
        f"- **十分位**：在实验组/对照组内分别按预测分排序合成十分位后，第 1 组（最高增量）观测 uplift {_pp(dec[0]['uplift'], 2)}（95% CI [{_pp(dec[0]['ci_low'], 2)}, {_pp(dec[0]['ci_high'], 2)}]），"
        f"第 10 组仅 {_pp(dec[-1]['uplift'], 2)}（95% CI [{_pp(dec[-1]['ci_low'], 2)}, {_pp(dec[-1]['ci_high'], 2)}]）。"
        f"没有发现统计上显著为负的“沉睡者”群体；但尾部增量只有头部的 {dec[-1]['uplift']/dec[0]['uplift']*100:.1f}%。\n"
    )
    lines.append("- **探索性特征区间（测试集观测，非因果 subgroup 承诺）**：\n")
    lines.append("| 分群 | 样本数 | 实验组访问率 | 对照组访问率 | 观测 uplift | 95% CI |\n|---|---:|---:|---:|---:|---|")
    for s in seg_top:
        lines.append(f"| {s['feature']} ≤ {s['high']:.2f}（Q{s['bin']}） | {s['n']:,} | {_pct(s['treated_rate'])} | {_pct(s['control_rate'])} | {_pp(s['uplift'], 2)} | [{_pp(s['ci_low'], 2)}, {_pp(s['ci_high'], 2)}] |")
    lines.append(
        "\n- **策略结果与情景净价值分开**：策略结果（policy result）是容量 K 下选中子集的结果增量（top-K uplift / per100k），不含成本价值；情景净价值（net policy value）才在示意假设下计算："
        "K×N×uplift×v − K×N×c。默认参数不是 Criteo 的真实商业参数，也不是收益预测。\n"
    )
    ex = top20
    n_target = visit["n"]["test"] * 0.20
    cost, value = 0.5, 20.0
    lines.append(
        f"  示例：top-20%（{n_target:,.0f} 人）按 {MODEL_CN[best]} 观测 uplift {_pp(ex['uplift'], 2)} 计算，预计增量访问 {ex['per100k']/100000*n_target:,.0f} 次；"
        f"按每次触达成本 {cost} 元、每次访问价值 {value} 元，示意情景净价值约 {ex['per100k']/100000*n_target*value - n_target*cost:,.0f} 元。\n"
    )
    lines.append(f"- **次要结果 conversion**：最优模型为 {MODEL_CN[c_best]}，top-10% 观测 uplift {_pp(c_top10['uplift'], 2)}、top-20% {_pp(c_top20['uplift'], 2)}；正例稀疏，虽然 ATE 的绝对 CI 比 visit 窄，但相对不确定性更大，仅作参考。\n")
    lines.append("## 5. 方法、产品与复现\n")
    lines.append(
        "- **模型**：响应模型（只看实验组结果）、T-learner（实验组/对照组各一个 LightGBM 分类器，差值即 uplift）、X-learner（先用两个结果模型构造插补效应，再用两个 LightGBM 回归器估计）；验证集同时报告 AUUC 与 top-K 运营值。\n"
        "- **产品**：候选策略主从评审台——左侧列三个候选策略及其验证均值/测试 top-K 读数，右侧是所选策略的 Qini、top-K 详细表与十分位/特征区间；顶部常驻结果口径、触达容量与口径视角（默认 top-K 验证口径，可切整体 AUUC 视角）；另有实验体检、预算压力、方法与数据三个视图，以及下一轮样本量/功效计算与 Markdown 评审 memo 导出。\n"
        "- **工程**：`download → build → models → report → test`；大文件（311MB gzip、Parquet）不入库，固定 revision 与 SHA256；`python -m incrementlab all` 可复现。\n"
    )
    lines.append("## 6. 局限\n")
    lines.append(
        "1. Criteo 特征是匿名数值，无法解释成具体人群标签（如年龄/消费力）；分群只能写成特征区间，不能包装成业务人群画像。\n"
        "2. 85% 处理比例是数据采集设计；真实投放中若预算/触达能力不同，最优阈值会变化，实验台的 K 应视为容量输入。\n"
        "3. 测试集 top-K 的 95% CI 与模型差值 CI 采用固定排序配对 bootstrap（Poisson(1)，B=500），条件于已训练模型得分，只反映测试集抽样误差、不含重训方差；且 top-5%/10% 与 top-15%–30%、整体 AUUC 对候选模型的排序相反，需独立实验复测。\n"
        "4. Uplift 模型估计的是条件平均处理效应（CATE），依赖模型正确设定；随机化只保证总体 ATE 的无偏识别。\n"
        "5. 数据来自单一广告平台与历史时段，外部效度有限；conversion 稀有，结论以 visit 为主。\n"
    )
    lines.append("---\n数据：Criteo Uplift v2.1（CC BY-NC-SA 4.0）· 分析、建模、工作台与报告：林存哲 / IncrementLab\n")
    (REPORTS / "analysis_report.md").write_text("\n".join(lines), encoding="utf-8")

    # ---------------- README ----------------
    readme = []
    readme.append("# IncrementLab · 增量实验台\n")
    readme.append("> 用 Criteo 随机实验，检查分组、比较 Uplift 模型、观察 top-K 策略，并在示意成本/价值下模拟预算情景。\n")
    readme.append("- 在线工具：https://qq3505671095-coder.github.io/incrementlab/")
    readme.append("- 术语与边界：[GLOSSARY.md](GLOSSARY.md)\n")
    readme.append("## 从覆盖 10% 到 15%，新增人群表现如何？\n")
    readme.append(
        f"按 {MODEL_CN[best]} 的访问得分排序，前 10% 的整组观测增量为 **{_pp(top10['uplift'])}**。"
        f"将覆盖比例扩大至 15% 新纳入 {marginal['n']:,} 人，这一段的观测增量为 **{_pp(marginal['uplift'])}**"
        f"（95% 区间 {_pp(marginal['ci_low'])} 至 {_pp(marginal['ci_high'])}）。"
        "评审台按固定排名取互不重叠的区间，展示每段的事件数、分母和示意成本门槛。"
        "这是一项测试集探索，独立复测后才能据此决定扩量。\n"
    )
    readme.append("## 工具做什么\n")
    readme.append(
        "- **评审台**按验证集前 5%–30% 的平均增量选模，也可切换到整体 AUUC。选中策略后，点击分段区间可查看新增人群的两组事件数、分母与成本门槛，或下载分段 CSV。\n"
        "- **实验体检**：随机实验体检（样本量、85/15 分配、12 特征最大 |SMD|）、visit 与 conversion 的 ATE 及 95% CI。\n"
        "- **预算压力**可在三种模型间切换。2% 至 50% 的每个整数容量按两组累计事件数重新计算。情景净价值采用可调的成本与结果价值假设。\n"
        "- **下一轮验证设计**：给定基线率、最小可检测提升、α、功效与处理占比，估算所需总样本与两组规模；仅作设计参考。\n"
        "- **导出**：按当前状态生成 Markdown 评审 memo（口径/容量/所选策略/视角/关键读数/冲突/预算假设/局限），并提供打印/PDF 样式。\n"
        "- **方法与数据**：ATE/CATE、处理分配 vs 实际曝光、Qini/AUUC、top-K、情景净价值假设、术语与数据边界。\n"
    )
    readme.append("## 要回答的问题\n")
    readme.append(
        "当触达预算只覆盖一部分用户时，应该用“谁更可能响应”的模型，还是用估计个体增量的 Uplift 模型？"
        "项目先核对随机实验，再比较响应模型、T-learner 与 X-learner；主结论按运营实际会使用的 top 5%–30% 区间选择，而不是只看整条曲线。\n"
    )
    readme.append("## 结论\n")
    readme.append(f"- **随机实验**：主 estimand 是 treatment 分配效应。测试集 visit 结果率 {_pct(ate_v['treated_rate'])} vs {_pct(ate_v['control_rate'])}，ATE **+{_pp(ate_v['ate'])}**（95% CI [{_pp(ate_v['ci_low'])}, {_pp(ate_v['ci_high'])}]，相对 +{_pct(ate_v['relative_lift'], 1)}）；12 个特征最大 |SMD| = {stats['max_abs_smd']:.3f}。`exposure` 仅记录实际曝光。\n")
    readme.append(f"- **模型选择**：按验证集 top 5–30% 平均访问 uplift 的点估计选出 **{MODEL_CN[best]}**（{_pp(visit['policy_valid'][best]['avg_5_30'])}，响应模型 {_pp(visit['policy_valid']['response']['avg_5_30'])}，T-learner {_pp(visit['policy_valid']['t_learner']['avg_5_30'])}）；测试集固定排序配对 bootstrap（B={visit.get('policy_ci', {}).get('n_boot', 0)}）在 top-5%/10% 上支持 X-learner 优于响应模型，前 15%、20%、30% 的配对差值区间均包含零。区间未计入重训方差。\n")
    readme.append(f"- **Top-K 策略结果**：测试集上 top-5% 观测 uplift **{_pp(top05['uplift'], 2)}**" + (f"（95% CI [{_pp(x05_ci['ci_low'], 2)}, {_pp(x05_ci['ci_high'], 2)}]）" if x05_ci else "") + f"，随机 {_pp(rand05['uplift'], 2)}（约 {top05['uplift']/rand05['uplift']:.1f}×）；top-10% {_pp(top10['uplift'], 2)}" + (f"（95% CI [{_pp(x10_ci['ci_low'], 2)}, {_pp(x10_ci['ci_high'], 2)}]）" if x10_ci else "") + f"；top-20% {_pp(top20['uplift'], 2)}。\n")
    readme.append(f"- **口径冲突**：整体 AUUC（每 10 万样本）响应模型 {auuc_norm['response']} 高于 X-learner {auuc_norm['x_learner']}；但 top-10% 访问 uplift 中 X-learner 为 {_pp(x10['uplift'], 2)}、响应模型为 {_pp(resp10['uplift'], 2)}" + (f"（配对 bootstrap 差值 {_pp(diff_x_resp10['diff'], 2)}，95% CI [{_pp(diff_x_resp10['ci_low'], 2)}, {_pp(diff_x_resp10['ci_high'], 2)}]）" if diff_x_resp10 else "") + "；该区间不含重训方差，仍建议独立实验复测。\n")
    readme.append(f"- **次要结果 conversion**：发生率仅约 0.2%–0.3%，单独建模；ATE +{_pp(ate_c['ate'])}，95% CI [{_pp(ate_c['ci_low'])}, {_pp(ate_c['ci_high'])}]。其绝对 CI 宽 {_pp(ate_c['ci_high'] - ate_c['ci_low'], 3)}，窄于 visit 的 {_pp(ate_v['ci_high'] - ate_v['ci_low'], 3)}，但正例稀疏、相对不确定性更大。\n")
    readme.append(f"- **探索性区间**：最高增量特征区间（{seg_top[0]['feature']} Q1）观测 uplift {_pp(seg_top[0]['uplift'], 2)}，最低区间（{seg_bottom[0]['feature']} Q{seg_bottom[0]['bin']}）仅 {_pp(seg_bottom[0]['uplift'], 2)}；它们只是下一轮假设，不是部署人群规则。\n")
    readme.append("![IncrementLab 增量实验台截图](docs/screenshot.png)\n")
    readme.append("## 文档与决策\n")
    readme.append("- [新增覆盖人群与区间估计](docs/adr/0004-capacity-bands.md) 说明独立分段、统计区间与情景假设。")
    readme.append(
        "- [GLOSSARY.md](GLOSSARY.md)：处理分配、Uplift、候选策略、top-K、Qini/AUUC 与策略结果的术语。\n"
        "- [docs/adr/0001-select-by-top-k-policy-value.md](docs/adr/0001-select-by-top-k-policy-value.md)：按 top-K 策略值而不是整体 AUUC 选模型。\n"
        "- [docs/adr/0002-experiment-bench-and-budget-scenario.md](docs/adr/0002-experiment-bench-and-budget-scenario.md)：实验台把观测结果、成本价值假设分开。\n"
        "- [docs/adr/0003-candidate-strategy-review-workbench.md](docs/adr/0003-candidate-strategy-review-workbench.md)：候选策略主从评审台、口径视角与验证设计。\n"
    )
    readme.append("## 使用限制\n")
    readme.append(
        "测试集上的累计增量、分段结果和模型配对差异使用不同分母。"
        "原始特征已经匿名化，不能据此定义真实用户画像。预算只用于检查成本与价值假设的敏感性。\n"
    )
    readme.append("## 快速开始\n")
    readme.append(
        "在仓库根目录运行 `py -3 -m http.server 8822 --bind 127.0.0.1 --directory docs`，"
        "然后访问 http://127.0.0.1:8822/ 即可使用已发布数据。"
        "安装依赖后，运行 `py -3 -m incrementlab report` 可直接从已提交的汇总结果重建页面和报告。"
        "若需重新训练，再执行下面的完整流程。\n"
    )
    readme.append(
        "```powershell\npy -3 -m pip install -r requirements.txt\n"
        "py -3 -m incrementlab download      # 311MB gzip，固定 revision 与 SHA256\n"
        "py -3 -m incrementlab build         # 清洗 → Parquet + 70/15/15 随机切分\n"
        "py -3 -m incrementlab models        # visit 与 conversion 两套模型（CPU 约 8–10 分钟）\n"
        "py -3 -m incrementlab report        # 实验台 JSON、中文报告、README\n"
        "py -3 -m incrementlab test\n```\n"
        "或一条命令：`py -3 -m incrementlab all`（含训练，耗时较长）。\n"
    )
    readme.append("## 目录\n")
    readme.append(
        "```text\nincrementlab/\n├─ config.json\n├─ incrementlab/            # download → prepare → uplift → report\n"
        "├─ data/processed/          # 实验结果、模型对比、策略与预算曲线 JSON（已提交）\n"
        "├─ docs/                    # GitHub Pages 静态工作台\n├─ reports/                 # 中文报告\n└─ tests/\n```\n"
    )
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
