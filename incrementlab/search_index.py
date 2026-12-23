"""Build IncrementLab's searchable records from its own dashboard JSON files."""

from __future__ import annotations

import json
from datetime import datetime, timezone
from pathlib import Path
from urllib.parse import quote


BASE_URL = "https://qq3505671095-coder.github.io/incrementlab/"
MODELS = {"response": "响应模型", "t_learner": "T-learner", "x_learner": "X-learner"}
OUTCOMES = {"visit": "访问 visit", "conversion": "转化 conversion"}
METHODS = {
    "ate": ("ATE / 处理分配效应", "主指标与处理分配", ["ATE", "treatment", "因果", "分配效应"]),
    "uplift": ("Uplift / 个体增量", "增量不等于响应概率", ["Uplift", "CATE", "增量", "响应"]),
    "topk": ("Top-K / 容量策略", "有限预算下按得分取前 K%", ["topK", "容量", "触达比例", "预算"]),
    "qini": ("Qini / AUUC", "整条排序曲线与整体政策价值", ["Qini", "AUUC", "模型比较"]),
    "selection": ("模型选择", "验证集 top 5–30% 平均 uplift", ["验证集", "模型选择", "测试集"]),
    "conversion": ("Conversion / 稀疏次要结果", "正例少，相对不确定性更大", ["conversion", "转化", "次要指标"]),
    "policyResult": ("Policy result / 容量下结果", "观测 uplift 或每 10 万增量，不含成本", ["policy result", "策略结果"]),
    "netPolicyValue": ("Net policy value / 示意净价值", "示意成本与价值假设下的敏感性分析", ["net policy value", "净价值", "ROI", "成本"]),
}


def _pct(value, digits=2):
    return "—" if value is None else f"{float(value) * 100:.{digits}f}%"


def _pp(value, digits=2):
    return "—" if value is None else f"{float(value) * 100:+.{digits}f}pp"


def _num(value, digits=2):
    return "—" if value is None else f"{float(value):.{digits}f}"


def _detail(label, value):
    return {"label": label, "value": str(value)}


def _record(record_id, kind, record_type, title, subtitle, tab, details, note, extra="", ctx=None):
    url = f"{BASE_URL}?focus={quote(record_id, safe='')}&tab={quote(tab, safe='')}"
    search = " ".join([
        "IncrementLab", kind, record_type, title, subtitle, note, extra,
        *[f"{item['label']} {item['value']}" for item in details],
    ])
    return {
        "id": record_id, "project": "incrementlab", "projectName": "IncrementLab",
        "kind": kind, "type": record_type, "title": title, "subtitle": subtitle,
        "tab": tab, "url": url, "details": details, "note": note, "search": search,
        "ctx": ctx or {},
    }


def build_records(docs_data_dir: Path):
    meta = json.loads((docs_data_dir / "meta.json").read_text(encoding="utf-8"))
    visit = json.loads((docs_data_dir / "visit.json").read_text(encoding="utf-8"))
    conversion = json.loads((docs_data_dir / "conversion.json").read_text(encoding="utf-8"))
    records = []
    for model, name in MODELS.items():
        valid = (visit.get("policy_valid") or {}).get(model, {})
        row10 = next((row for row in visit["policy"] if row["model"] == model and abs(row["k"] - .1) < 1e-9), None)
        records.append(_record(
            f"incrementlab:model:{model}", "策略", "Uplift 模型", name,
            f"测试 AUUC/10万 {_num((visit.get('auuc_test') or {}).get(model), 1)} · 验证 top 5–30% 平均 uplift {_pp(valid.get('avg_5_30'))}",
            "models",
            [
                _detail("测试 AUUC / 10万", _num((visit.get("auuc_test") or {}).get(model), 1)),
                _detail("验证 top 5–30% 平均 uplift", _pp(valid.get("avg_5_30"))),
                _detail("验证 top-20%", _pp(valid.get("top20"))),
                _detail("visit 测试 top-10%", _pp(row10.get("uplift") if row10 else None)),
                _detail("模型选择", "按验证集 top 5–30% 平均 uplift，而非整体 AUUC"),
            ],
            "匿名特征 f0–f11；模型排序是测试集候选策略评估，不构成可部署人群包。",
            f"模型 AUUC Qini uplift response T learner X learner {name}",
        ))
    for outcome, payload in (("visit", visit), ("conversion", conversion)):
        for k in (.05, .1, .2, .3, .5):
            row = next((item for item in payload["policy"] if item["model"] == payload["best_model"] and abs(item["k"] - k) < 1e-9), None)
            if not row:
                continue
            records.append(_record(
                f"incrementlab:policy:{outcome}:{round(k * 100)}", "策略", "容量策略",
                f"{OUTCOMES[outcome]} · top-{round(k * 100)}%",
                f"{MODELS[payload['best_model']]} · 观测 uplift {_pp(row.get('uplift'))} · 每 10 万 {round(row.get('per100k') or 0):,}",
                "budget",
                [
                    _detail("目标结果", OUTCOMES[outcome]), _detail("覆盖比例", f"top-{round(k * 100)}%"),
                    _detail("模型", MODELS[payload["best_model"]]), _detail("触达人数", f"{round(row.get('n_target') or row.get('selected') or 0):,}"),
                    _detail("观测 uplift", _pp(row.get("uplift"))), _detail("每 10 万增量", f"{round(row.get('per100k') or 0):,}"),
                ],
                "测试集候选策略点估计，未计算模型差值 CI；conversion 为稀疏次要结果。",
                f"有限预算 先投谁 预算只覆盖前 {round(k * 100)}% 预算 模拟 覆盖率 topK {outcome} {MODELS[payload['best_model']]}",
                {"outcome": outcome, "k": round(k * 100)},
            ))
        for side in ("top", "bottom"):
            for index, seg in enumerate((payload.get(f"segments_{side}") or [])[:8]):
                records.append(_record(
                    f"incrementlab:segment:{outcome}:{side}:{index}", "特征", "特征分段",
                    f"{OUTCOMES[outcome]} · {seg['feature']} ∈ [{_num(seg['low'])}, {_num(seg['high'])}]",
                    f"{'高增量' if side == 'top' else '低增量'}候选 · uplift {_pp(seg.get('uplift'))} · 95% CI [{_pp(seg.get('ci_low'))}, {_pp(seg.get('ci_high'))}]",
                    "audience",
                    [
                        _detail("结果", OUTCOMES[outcome]), _detail("特征区间", f"{seg['feature']} · Q{seg.get('bin', '—')} · [{_num(seg['low'], 4)}, {_num(seg['high'], 4)}]"),
                        _detail("样本", f"{round(seg.get('n') or 0):,} 人"),
                        _detail("实验组 / 对照组访问率", f"{_pct(seg.get('treated_rate'))} / {_pct(seg.get('control_rate'))}"),
                        _detail("观测 uplift", _pp(seg.get("uplift"))),
                        _detail("95% CI", f"[{_pp(seg.get('ci_low'))}, {_pp(seg.get('ci_high'))}]"),
                    ],
                    "匿名特征分段是下一轮实验假设，不是可部署人群标签或新数据外验证。",
                    f"人群 分群 特征 {seg['feature']} {outcome} {'高增量' if side == 'top' else '低增量'}",
                ))
    for key, (title, subtitle, aliases) in METHODS.items():
        records.append(_record(
            f"incrementlab:method:{key}", "指标", "因果与评估口径", title, subtitle, "method",
            [
                _detail("口径", (meta.get("method") or {}).get(key, "")),
                _detail("主结果", "visit"), _detail("次要结果", "conversion（稀疏）"),
            ],
            "评估按 treatment 分配，exposure 只记录实际曝光；两者不能混写。",
            " ".join(aliases),
        ))
    records.append(_record(
        "incrementlab:topic:budget-simulator", "主题", "分析专题",
        "预算模拟：有限预算先触达谁", "可触达比例 · 单次触达成本 · 每次结果价值敏感性", "budget",
        [
            _detail("入口", "预算模拟"), _detail("可调参数", "可触达比例 top 2%–50%、单次触达成本、单次结果价值"),
            _detail("比较对象", "Uplift 模型、响应模型与同容量随机投放"),
            _detail("输出", "观测 uplift、增量结果、示意净价值"),
        ],
        "成本与价值默认参数仅作示意，不是商业收益预测；policy result 与 net policy value 分开。",
        "有限预算先投谁 预算只覆盖前10% 有限预算 先投谁 优先触达 投放 ROI 成本 价值 预算模拟 触达比例",
    ))
    return records


def write_search_index(docs_data_dir: Path):
    records = sorted(build_records(docs_data_dir), key=lambda item: (item["kind"], item["title"].lower()))
    target = docs_data_dir / "search-index.json"
    target.write_text(json.dumps({
        "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "total": len(records),
        "records": records,
    }, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
