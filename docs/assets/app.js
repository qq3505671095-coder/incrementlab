/* IncrementLab dashboard — zero dependencies */
const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
const state = { meta: null, experiment: null, visit: null, conversion: null, tab: "overview", sim: { outcome: "visit", k: 10, cost: 0.5, value: 20 } };
const MC = { response: "响应模型", t_learner: "T-learner", x_learner: "X-learner", random: "随机投放" };
const COLORS = { response: "#4b3a86", t_learner: "#c95a4a", x_learner: "#d9962e", random: "#9a94a8" };

const TABS = {
  overview: { kicker: "OVERVIEW", title: "决策摘要", hint: "先看触达容量与模型选择，再看证据和边界。" },
  experiment: { kicker: "EXPERIMENT", title: "实验体检", hint: "先确认分组干净、ATE 为正，再谈个体差异。" },
  models: { kicker: "MODELS", title: "模型对比", hint: "响应 / T-learner / X-learner：整体 AUUC 与 top-K 运营值可能选出不同模型。" },
  audience: { kicker: "AUDIENCE", title: "候选策略", hint: "预测 uplift 的十分位与匿名特征区间；用于形成下一轮假设。" },
  budget: { kicker: "BUDGET", title: "预算情景", hint: "改变触达比例、单次成本与结果价值，观察选择如何变化。" },
  method: { kicker: "METHOD", title: "方法边界", hint: "指标定义、模型选择规则与外部效度。" },
};

const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v, d = 2) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : Number(v).toFixed(d));
const int = (v) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : Math.round(Number(v)).toLocaleString("en-US"));
const pct = (v, d = 2) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : `${(Number(v) * 100).toFixed(d)}%`);
const pp = (v, d = 2) => (v === null || v === undefined || Number.isNaN(Number(v)) ? "—" : `${v >= 0 ? "+" : ""}${(Number(v) * 100).toFixed(d)}pp`);
const signedInt = (v) => `${v >= 0 ? "+" : "−"}${int(Math.abs(v))}`;

/* tooltip */
const tip = $("#tooltip");
function showTip(html, ev) { tip.innerHTML = html; tip.classList.add("show"); moveTip(ev); }
function moveTip(ev) {
  const r = tip.getBoundingClientRect(); let x = ev.clientX + 14, y = ev.clientY + 14;
  if (x + r.width > innerWidth - 8) x = ev.clientX - r.width - 14;
  if (y + r.height > innerHeight - 8) y = ev.clientY - r.height - 14;
  tip.style.left = Math.max(6, x) + "px"; tip.style.top = Math.max(6, y) + "px";
}
document.addEventListener("mouseover", (ev) => { const el = ev.target.closest("[data-tip]"); if (el) showTip(el.getAttribute("data-tip"), ev); });
document.addEventListener("mousemove", (ev) => { if (tip.classList.contains("show")) moveTip(ev); });
document.addEventListener("mouseout", (ev) => { if (ev.target.closest("[data-tip]")) tip.classList.remove("show"); });

function switchTab(name, scroll = true) {
  if (!TABS[name]) return;
  state.tab = name;
  $$(".pane").forEach((p) => p.classList.toggle("active", p.id === `pane-${name}`));
  $$("[data-tab]").forEach((b) => b.classList.toggle("active", b.dataset.tab === name));
  $("#paneKicker").textContent = TABS[name].kicker; $("#paneTitle").textContent = TABS[name].title; $("#paneHint").textContent = TABS[name].hint;
  if (location.hash !== `#${name}`) history.replaceState(null, "", `#${name}`);
  if (scroll) $("#workspace").scrollIntoView({ behavior: "smooth", block: "start" });
}

function policyRow(res, k, model) {
  return (res.policy || []).find((r) => r.model === model && Math.abs(r.k - k) < 1e-9);
}

/* ---------- hero ---------- */
function renderHero() {
  const m = state.meta, s = m.stats, ev = m.experiment.ateVisit, v = m.visit;
  const heroFoot = $("#heroFoot");
  if (heroFoot) heroFoot.innerHTML = `<span><b>${int(s.n)}</b> 行实验数据</span><span><b>${pct(s.treatedShare, 0)}</b> 实验组</span><span><b>${pp(ev.ate)}</b> 访问 ATE</span><span><b>${pp(v.top05.uplift, 1)}</b> top-5% 增量</span>`;
  const stats = [
    [int(s.n), "", "随机实验用户", `${int(s.testN)} 行测试集 · ${int(s.testTreated)} 实验组 / ${int(s.testControl)} 对照组`],
    [pp(ev.ate), "", "全量 ATE（visit）", `访问率 ${pct(ev.treated_rate)} vs ${pct(ev.control_rate)} · 相对 ${pct(ev.relative_lift, 1)}`],
    [pp(v.top05.uplift, 1), "", "top-5% 观测 uplift", `${int(v.top05.per100k)} 增量访问 / 10 万目标`],
    [`${num(v.top05.uplift / v.top05Random.uplift, 1)}×`, "", "top-5% 相对随机", `随机 top-5% 增量 ${pp(v.top05Random.uplift, 2)}`],
    [num(m.experiment.maxAbsSmd, 3), "", "12 特征最大 |SMD|", "随机分组平衡体检 · < 0.1"],
  ];
  $("#statStrip").innerHTML = stats.map(([v2, u, k, c]) => `<div class="stat"><div class="num">${v2}${u ? `<small>${u}</small>` : ""}</div><div class="cap">${k} · ${c}</div></div>`).join("");
  $("#highlights").innerHTML = m.highlights.map((h) => `<article class="hl"><div class="kicker">${esc(h.kicker)}</div><div class="big">${esc(h.stat)}<small>${esc(h.unit)}</small></div><h3>${esc(h.title)}</h3><p>${esc(h.body)}</p></article>`).join("");
}

/* ---------- overview ---------- */
function renderOverview() {
  const m = state.meta, v = m.visit, ev = m.experiment.ateVisit;
  $("#step1").textContent = `${int(m.stats.n)} 名用户随机分成 ${pct(m.stats.treatedShare, 0)} 实验组 / ${pct(1 - m.stats.treatedShare, 0)} 对照组。测试集访问率 ${pct(ev.treated_rate)} vs ${pct(ev.control_rate)}，ATE ${pp(ev.ate)}（95% CI [${pp(ev.ci_low)}, ${pp(ev.ci_high)}]）；12 个特征最大 |SMD| 仅 ${num(m.experiment.maxAbsSmd, 3)}，分组干净。`;
  $("#step2").textContent = `响应模型、T-learner、X-learner 同台对比。整体 AUUC 更偏爱响应模型（${v.auucNorm.response} vs ${v.auucNorm.x_learner}），但有限容量只使用 top-K：按验证集 top 5–30% 平均 uplift，选出 ${MC[v.bestModel]}（${pp(v.policyValid[v.bestModel].avg_5_30)} vs 响应 ${pp(v.policyValid.response.avg_5_30)}）。`;
  $("#step3").textContent = `在测试集上，${MC[v.bestModel]} 的 top-5% 观测 uplift 为 ${pp(v.top05.uplift)}（随机 ${pp(v.top05Random.uplift)}，约 ${num(v.top05.uplift / v.top05Random.uplift, 1)}×）；top-20% 为 ${pp(v.top20.uplift)}。这些是点估计，未计算模型差值或 top-K 区间，需独立实验复测。预算情景把 uplift、触达容量、示意成本与结果价值放在一起做敏感性分析。`;

  const ks = [0.05, 0.10, 0.15, 0.20, 0.30, 0.50];
  const rows = ks.map((k) => {
    const b = policyRow(state.visit, k, v.bestModel), r = policyRow(state.visit, k, "random");
    if (!b) return "";
    const maxPer = 10000;
    return `<tr><td><b>top-${Math.round(k * 100)}%</b></td><td>${int(b.selected ?? b.n_target)}</td><td>${pp(b.uplift)}</td><td><b>${int(b.per100k)}</b></td><td>${pp(r.uplift)}</td><td><span class="tag good">${num(b.uplift / r.uplift, 1)}×</span></td><td style="width:22%"><div class="bar-track"><div class="bar-fill" style="width:${Math.min(100, (b.per100k / maxPer) * 100)}%;background:linear-gradient(90deg,#f0b35a,#d9962e)"></div></div></td></tr>`;
  }).join("");
  $("#overviewPolicyTable").innerHTML = `<div class="table-scroll"><table class="table"><thead><tr><th>覆盖比例</th><th>触达人数</th><th>观测 uplift</th><th>每 10 万目标增量</th><th>随机 uplift</th><th>倍数</th><th>相对规模</th></tr></thead><tbody>${rows}</tbody></table></div>`;
  $("#overviewPolicyNote").textContent = `per100k 是处理等价尺度：假设选中目标全部进入处理分配时，每 10 万目标的增量访问。${MC[v.bestModel]} 按验证集 top 5–30% 平均 uplift 选出；测试集只用于最终报告。top-K 为点估计，无模型差值 CI。`;

  const x10 = policyRow(state.visit, 0.10, "x_learner"), r10 = policyRow(state.visit, 0.10, "response");
  $("#overviewTakeaways").innerHTML = `
    <div class="takeaway"><b>① 处理分配的平均效应为正</b><span>13.98M 行、85/15 分组；访问 ATE ${pp(ev.ate)}（CI [${pp(ev.ci_low)}, ${pp(ev.ci_high)}]），12 个特征最大 |SMD| = ${num(m.experiment.maxAbsSmd, 3)}。这是分配效应，不等同于实际曝光效应。</span></div>
    <div class="takeaway"><b>② 头部排序提高观测增量</b><span>top-5% 观测 uplift ${pp(v.top05.uplift)} → top-20% ${pp(v.top20.uplift)} → 全量 ATE ${pp(ev.ate)}；头部 ${pp(v.top05.uplift)} 是相同容量随机投放的 ${num(v.top05.uplift / v.top05Random.uplift, 1)} 倍。</span></div>
    <div class="takeaway"><b>③ 响应 ≠ 增量，AUUC ≠ 运营值</b><span>整体 AUUC 响应模型更高（${v.auucNorm.response} vs ${v.auucNorm.x_learner}），但 top-10% 观测 uplift 点估计是 ${pp(x10.uplift)} vs ${pp(r10.uplift)}（无差值 CI）。模型选择要跟运营容量对齐。</span></div>`;
}

/* ---------- experiment ---------- */
function renderExperiment() {
  const e = state.experiment, m = state.meta;
  const splits = ["train", "valid", "test"].map((sp) => {
    const s = e.by_split[sp];
    return `<tr><td><b>${{ train: "训练", valid: "验证", test: "测试" }[sp]}</b>${sp === "test" ? ' <span class="tag">最终评估</span>' : ""}</td><td>${int(s.treated_n)}</td><td>${int(s.control_n)}</td><td>${pct(s.treated_share, 1)}</td><td>${pct(s.treated_visit_rate)}</td><td>${pct(s.control_visit_rate)}</td><td>${pct(s.treated_conversion_rate, 2)}</td><td>${pct(s.control_conversion_rate, 2)}</td></tr>`;
  }).join("");
  $("#splitTable").innerHTML = `<div class="table-scroll"><table class="table"><thead><tr><th>切分</th><th>实验组</th><th>对照组</th><th>实验组占比</th><th>实验组访问率</th><th>对照组访问率</th><th>实验组转化率</th><th>对照组转化率</th></tr></thead><tbody>${splits}</tbody></table></div><p class="small-note">固定随机种子 42，按行随机 70/15/15 切分；行数总计 ${int(e.n_total)}。</p>`;
  const v = e.ate.test.visit, c = e.ate.test.conversion;
  $("#ateCards").innerHTML = `
    <div class="ate-cards">
      <div class="ate-card"><div class="k">主要结果 · visit</div><div class="v">${pp(v.ate)}</div><div class="ci">95% CI [${pp(v.ci_low)}, ${pp(v.ci_high)}]</div><div class="d">实验组 ${pct(v.treated_rate)} vs 对照组 ${pct(v.control_rate)} · 相对提升 ${pct(v.relative_lift, 1)}</div></div>
      <div class="ate-card secondary"><div class="k">次要结果 · conversion</div><div class="v">${pp(c.ate, 3)}</div><div class="ci">95% CI [${pp(c.ci_low, 3)}, ${pp(c.ci_high, 3)}]</div><div class="d">实验组 ${pct(c.treated_rate, 3)} vs 对照组 ${pct(c.control_rate, 3)} · 相对提升 ${pct(c.relative_lift, 1)}</div></div>
    </div>`;
  $("#ateNote").textContent = "ATE = 实验组结果率 − 对照组结果率；区间为正态近似。conversion 为稀有事件（约 0.2–0.3%），绝对 CI 窄于 visit（约 0.035pp vs 0.148pp），但正例稀疏、相对不确定性更大，仅作次要参考。";

  const bal = e.balance, maxAbs = Math.max(...bal.map((b) => Math.abs(b.smd)));
  const W = 720, rowH = 27, T = 10, L = 58, R = 190, H = T + bal.length * rowH + 26;
  const cx = L + (W - L - R) / 2, half = (W - L - R) / 2;
  const x = (v) => cx + (v / 0.08) * half * 0.9;
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="特征平衡 SMD">`;
  s += `<line x1="${cx}" x2="${cx}" y1="${T - 4}" y2="${H - 22}" stroke="rgba(36,31,48,.3)" stroke-dasharray="3 4"/>`;
  s += `<text x="${cx}" y="${H - 8}" text-anchor="middle" class="axis-text">0</text>`;
  [-0.05, 0.05].forEach((t) => { s += `<line x1="${x(t)}" x2="${x(t)}" y1="${T - 4}" y2="${H - 22}" stroke="rgba(36,31,48,.12)"/><text x="${x(t)}" y="${H - 8}" text-anchor="middle" class="axis-text">${t > 0 ? "+" : ""}${t.toFixed(2)}</text>`; });
  bal.forEach((b, i) => {
    const y = T + i * rowH + 13;
    const x0 = Math.min(x(0), x(b.smd)), w = Math.max(1.5, Math.abs(x(b.smd) - x(0)));
    s += `<text x="${L - 10}" y="${y + 4}" text-anchor="end" font-size="11.5" fill="var(--ink)">${b.feature}</text>`;
    s += `<rect x="${x0}" y="${y - 7}" width="${w}" height="14" rx="4" fill="${b.smd >= 0 ? "var(--amber)" : "var(--plum-2)"}" opacity=".85" data-tip="${b.feature}<br>实验组均值 ${num(b.mean_treated, 3)} · 对照组均值 ${num(b.mean_control, 3)}<br>SMD ${b.smd >= 0 ? "+" : ""}${num(b.smd, 4)}"/>`;
    s += `<text x="${W - R + 10}" y="${y + 4}" font-size="10.5" fill="var(--muted)">${b.smd >= 0 ? "+" : ""}${num(b.smd, 4)} · 均值 ${num(b.mean_treated, 2)} / ${num(b.mean_control, 2)}</text>`;
  });
  s += `</svg>`;
  $("#balanceChart").innerHTML = s;
  $("#balanceNote").textContent = `标准化均值差 SMD = (均值_实验组 − 均值_对照组) / 合并标准差；最大 |SMD| = ${num(maxAbs, 4)}，低于常用的 0.1 经验阈值，说明随机分组没有明显失衡。特征为 Criteo 匿名数值 f0–f11。`;
}

/* ---------- models ---------- */
function renderModels() {
  const v = state.visit;
  const auuc = (m) => Math.round((v.auuc_test[m] / v.n.test) * 1000000) / 10;
  const rndAuuc = Math.round(0.5 * v.test_ate * 1000000) / 10;
  const rndRow = policyRow(v, 0.05, "random");
  const models = ["response", "t_learner", "x_learner"];
  const rows = models.map((m) => {
    const pv = v.policy_valid ? v.policy_valid[m] : null, p20 = policyRow(v, 0.20, m), p10 = policyRow(v, 0.10, m);
    return `<tr class="${m === v.best_model ? "hl-row" : ""}"><td><b>${MC[m]}</b>${m === v.best_model ? ' <span class="tag good">主策略</span>' : ""}</td><td>${auuc(m)}</td><td>${pv ? pp(pv.avg_5_30) : "—"}</td><td>${pv ? pp(pv.top20) : "—"}</td><td>${p20 ? pp(p20.uplift) : "—"}</td><td>${p10 ? pp(p10.uplift) : "—"}</td></tr>`;
  }).join("");
  $("#modelSelectTable").innerHTML = `<div class="table-scroll"><table class="table"><thead><tr><th>模型</th><th>AUUC/10万</th><th>验证均值</th><th>验证 T20</th><th>测试 T20</th><th>测试 T10</th></tr></thead><tbody>${rows}<tr><td>随机投放</td><td><b>${rndAuuc}</b></td><td>—</td><td>—</td><td>${pp(rndRow.uplift)}</td><td>${pp(rndRow.uplift)}</td></tr></tbody></table></div>`;
  $("#modelSelectNote").textContent = `选择规则：${v.selection_metric}。测试集只评估一次。注意整体 AUUC 与 top-K 运营值方向相反：响应模型 AUUC 最高（${auuc("response")}），但运营只覆盖 top-K 时 ${MC[v.best_model]} 更值钱。AUUC 随机基准约 ${rndAuuc}（0.5×ATE×10 万）。`;

  // Qini curves: per100k uplift vs cumulative population fraction
  const q = v.qini, W = 620, H = 330, L = 52, R = 16, T = 18, B = 40;
  const xs = q.x_learner.frac, ys = Object.fromEntries(models.map((m) => [m, q[m].per100k]));
  const ymax = Math.ceil(Math.max(...models.flatMap((m) => ys[m])) / 1000) * 1000;
  const x = (f) => L + (f / 1.0) * (W - L - R);
  const y = (val) => T + (1 - val / ymax) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Qini 曲线">`;
  for (let i = 0; i <= 5; i++) { const val = (ymax * i) / 5; s += `<line x1="${L}" x2="${W - R}" y1="${y(val)}" y2="${y(val)}" class="grid-line"/><text x="${L - 8}" y="${y(val) + 3}" text-anchor="end" class="axis-text">${val / 1000}k</text>`; }
  for (let i = 0; i <= 4; i++) { const f = i / 4; s += `<text x="${x(f)}" y="${H - B + 17}" text-anchor="middle" class="axis-text">${(f * 100).toFixed(0)}%</text>`; }
  s += `<line x1="${L}" x2="${W - R}" y1="${y(v.test_ate * 100000)}" y2="${y(v.test_ate * 100000)}" stroke="#9a94a8" stroke-width="1.6" stroke-dasharray="5 5"/>`;
  s += `<text x="${L + 6}" y="${y(v.test_ate * 100000) - 6}" text-anchor="start" font-size="10.5" fill="var(--muted)">随机投放 ${int(v.test_ate * 100000)} / 10 万</text>`;
  s += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
  models.forEach((m) => {
    const d = xs.map((f, i) => `${i ? "L" : "M"} ${x(f).toFixed(1)} ${y(ys[m][i]).toFixed(1)}`).join(" ");
    s += `<path d="${d}" fill="none" stroke="${COLORS[m]}" stroke-width="${m === v.best_model ? 3 : 2}" stroke-linejoin="round" opacity="${m === v.best_model ? 1 : 0.75}"/>`;
    xs.forEach((f, i) => {
      const uplift = ys[m][i] / 1000;
      s += `<circle cx="${x(f)}" cy="${y(ys[m][i])}" r="2.9" fill="${COLORS[m]}" stroke="#fffdf8" stroke-width="0.8" data-tip="<b>${MC[m]}</b> · top-${(f * 100).toFixed(0)}%<br>每 10 万目标增量 ${int(ys[m][i])} 次访问<br>观测 uplift ${num(uplift, 2)}pp"/>`;
    });
  });
  s += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" class="axis-title">按预测得分从高到低累计的人群占比</text>`;
  s += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 14 ${(T + H - B) / 2})">每 10 万人的增量访问</text></svg>`;
  $("#qiniChart").innerHTML = s;
  $("#qiniLegend").innerHTML = models.map((m) => `<span><i style="background:${COLORS[m]}"></i>${MC[m]}</span>`).join("") + `<span><i style="background:#9a94a8"></i>随机投放（全量 ATE）</span>`;

  const ks = [0.05, 0.10, 0.15, 0.20, 0.30, 0.50];
  const prow = ks.map((k) => {
    const vals = models.map((m) => policyRow(v, k, m));
    const valid = vals.filter((x) => x && x.uplift !== null);
    const bestVal = Math.max(...valid.map((x) => x.uplift));
    const rnd = policyRow(v, k, "random");
    const cells = models.map((m, i) => { const r = vals[i]; if (!r || r.uplift === null) return `<td>—</td>`; const isBest = Math.abs(r.uplift - bestVal) < 1e-9; return `<td class="${isBest ? "best-cell" : ""}" data-tip="top-${Math.round(k * 100)}% · ${MC[m]}<br>观测 uplift ${pp(r.uplift)} · 每 10 万 ${int(r.per100k)}<br>触达 ${int(r.n_target ?? r.selected)} · 实验组占比 ${pct(r.treated_share || 0, 1)}">${pp(r.uplift)}${isBest ? ' <span class="tag good">最佳</span>' : ""}</td>`; }).join("");
    return `<tr><td><b>top-${Math.round(k * 100)}%</b></td><td>${int(rnd.n_target ?? "")}</td>${cells}<td>${num(bestVal / rnd.uplift, 1)}×</td></tr>`;
  }).join("");
  $("#policyTable").innerHTML = `<div class="table-scroll"><table class="table policy-table"><thead><tr><th>覆盖比例</th><th>触达人数</th><th>响应模型</th><th>T-learner</th><th>X-learner</th><th>最佳 / 随机</th></tr></thead><tbody>${prow}</tbody></table></div>`;
}

/* ---------- audience ---------- */
function renderAudience() {
  const v = state.visit, c = state.conversion;
  const dec = v.deciles, W = 620, H = 310, L = 46, R = 16, T = 18, B = 38;
  const maxY = Math.max(...dec.map((d) => (d.ci_high ?? d.uplift ?? 0))) * 1.12;
  const bw = (W - L - R) / dec.length;
  const y = (val) => H - B - (Math.max(0, val) / maxY) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="Uplift 十分位">`;
  for (let i = 0; i <= 4; i++) { const val = (maxY * i) / 4; s += `<line x1="${L}" x2="${W - R}" y1="${y(val)}" y2="${y(val)}" class="grid-line"/><text x="${L - 7}" y="${y(val) + 3}" text-anchor="end" class="axis-text">${(val * 100).toFixed(1)}pp</text>`; }
  s += `<line x1="${L}" x2="${W - R}" y1="${y(v.test_ate)}" y2="${y(v.test_ate)}" stroke="#4b3a86" stroke-width="1.5" stroke-dasharray="5 5"/><text x="${W - R}" y="${y(v.test_ate) - 6}" text-anchor="end" font-size="10.5" fill="var(--plum-2)">全量 ATE ${pp(v.test_ate)}</text>`;
  dec.forEach((d, i) => {
    const cx = L + i * bw + bw / 2, left = cx - bw * 0.27;
    const tipHtml = `第 ${d.decile} 组（1 = 最高增量）<br>实验组 ${pct(d.treated_rate)} · 对照组 ${pct(d.control_rate)}<br>观测 uplift ${pp(d.uplift)} · 95% CI [${pp(d.ci_low)}, ${pp(d.ci_high)}]<br>${int(d.orders)} 人`;
    s += `<rect x="${left}" y="${y(d.uplift)}" width="${bw * 0.54}" height="${H - B - y(d.uplift)}" rx="3" fill="${i === 0 ? "var(--amber)" : i === dec.length - 1 ? "#baaed6" : "var(--plum-2)"}" data-tip="${tipHtml}"/>`;
    if (d.ci_low != null) {
      s += `<line x1="${cx}" x2="${cx}" y1="${y(d.ci_low)}" y2="${y(d.ci_high)}" stroke="#241f30" stroke-width="1" opacity=".55"/><line x1="${cx - 4}" x2="${cx + 4}" y1="${y(d.ci_high)}" y2="${y(d.ci_high)}" stroke="#241f30" stroke-width="1" opacity=".55"/>`;
    }
    s += `<text x="${cx}" y="${H - B + 16}" text-anchor="middle" class="axis-text">D${d.decile}</text>`;
    s += `<text x="${cx}" y="${y(d.uplift) - 6}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--ink)">${num(d.uplift * 100, 1)}</text>`;
  });
  s += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/></svg>`;
  $("#decileChart").innerHTML = s + `<p class="small-note">在实验组/对照组内分别按预测 uplift 排序后合成十分位，保证每组都有两组样本。最高组 ${pp(dec[0].uplift)}，最低组 ${pp(dec[dec.length - 1].uplift)}；误差线为 95% CI。没有统计上为负的显著群体。</p>`;

  const ctop10 = policyRow(c, 0.10, c.best_model), ctop20 = policyRow(c, 0.20, c.best_model);
  $("#conversionCards").innerHTML = `<div class="pill-set"><div class="pill"><div class="v">${pp(c.test_ate, 3)}</div><div class="k">全量 ATE</div></div><div class="pill"><div class="v">${MC[c.best_model]}</div><div class="k">验证集 top-K 选出</div></div><div class="pill"><div class="v">${ctop10 ? pp(ctop10.uplift, 3) : "—"}</div><div class="k">top-10% 观测 uplift</div></div><div class="pill"><div class="v">${ctop20 ? pp(ctop20.uplift, 3) : "—"}</div><div class="k">top-20% 观测 uplift</div></div></div>`;
  const ck = [0.05, 0.10, 0.20, 0.30, 0.50];
  $("#conversionTable").innerHTML = `<div class="table-scroll" style="margin-top:12px"><table class="table"><thead><tr><th>覆盖比例</th><th>最佳模型 uplift</th><th>随机 uplift</th><th>每 10 万目标增量</th></tr></thead><tbody>${ck.map((k) => { const b = policyRow(c, k, c.best_model), r = policyRow(c, k, "random"); return b ? `<tr><td>top-${Math.round(k * 100)}%</td><td><b>${pp(b.uplift, 3)}</b></td><td>${pp(r.uplift, 3)}</td><td>${int(b.per100k)}</td></tr>` : ""; }).join("")}</tbody></table></div>`;
  $("#conversionNote").textContent = `conversion 发生率只有约 0.2–0.3%，正例少、尾部噪声更大；${MC[c.best_model]} 由验证集 top 5–30% 平均 uplift 选出（${c.selection_metric ?? ""}）。conversion 仅作次要参考，主结论以 visit 为准。`;

  const top = v.segments_top.slice(0, 8), bottom = v.segments_bottom.slice(0, 5);
  const row = (s, tag) => `<tr><td><b>${s.feature}</b> ∈ [${num(s.low, 2)}, ${num(s.high, 2)}] <span class="tag">Q${s.bin}</span></td><td>${int(s.n)}</td><td>${pct(s.treated_rate)}</td><td>${pct(s.control_rate)}</td><td><b>${pp(s.uplift)}</b></td><td>[${pp(s.ci_low)}, ${pp(s.ci_high)}]</td><td><span class="tag ${tag === "top" ? "good" : "bad"}">${tag === "top" ? "高增量" : "低增量"}</span></td></tr>`;
  $("#segmentTable").innerHTML = `<div class="table-scroll"><table class="table"><thead><tr><th>特征区间</th><th>样本数</th><th>实验组访问率</th><th>对照组访问率</th><th>观测 uplift</th><th>95% CI</th><th></th></tr></thead><tbody>${top.map((s) => row(s, "top")).join("")}${bottom.map((s) => row(s, "bottom")).join("")}</tbody></table></div>`;
}

/* ---------- budget simulator ---------- */
function interp(arr, k, key) {
  if (!arr || !arr.length) return null;
  const sorted = [...arr].sort((a, b) => a.k - b.k);
  if (k <= sorted[0].k) return sorted[0];
  if (k >= sorted[sorted.length - 1].k) return sorted[sorted.length - 1];
  let lo = sorted[0], hi = sorted[sorted.length - 1];
  for (let i = 0; i < sorted.length - 1; i++) if (sorted[i].k <= k && k <= sorted[i + 1].k) { lo = sorted[i]; hi = sorted[i + 1]; break; }
  const t = (k - lo.k) / (hi.k - lo.k || 1);
  const out = { ...lo };
  for (const kk of ["per100k", "incremental_outcomes", "n_target"]) out[kk] = lo[kk] + (hi[kk] - lo[kk]) * t;
  return out;
}
function simData(outcome) {
  if (outcome === "visit") return { res: state.visit, label: "访问", valueDefault: 20, costDefault: 0.5 };
  return { res: state.conversion, label: "转化", valueDefault: 800, costDefault: 0.5 };
}
function simulate() {
  const sim = state.sim, d = simData(sim.outcome), res = d.res;
  const k = sim.k / 100;
  const best = interp(res.budget, k), resp = interp(res.budget_response, k);
  const nTest = state.meta.stats.testN;
  const nTarget = best ? best.n_target : k * nTest;
  const ate = res.test_ate;
  const rndInc = ate * nTarget;
  const calc = (per100k) => { const inc = per100k * nTarget / 100000; const value = inc * sim.value; const cost = nTarget * sim.cost; return { inc, value, cost, net: value - cost }; };
  const b = best ? calc(best.per100k) : null, r = resp ? calc(resp.per100k) : null, rnd = { inc: rndInc, value: rndInc * sim.value, cost: nTarget * sim.cost, net: rndInc * sim.value - nTarget * sim.cost };
  $("#simTarget").textContent = int(nTarget);
  $("#simTargetNote").textContent = `测试集 ${int(nTest)} 人的 ${sim.k}% · ${d.label}口径`;
  $("#simUpliftK").textContent = `Uplift 模型的观测 uplift（${MC[res.best_model]}）`;
  $("#simUplift").textContent = b ? pp(best.per100k / 100000, 2) : "—";
  $("#simIncremental").textContent = b ? `预计增量${d.label} ${int(b.inc)} 次 · 每 10 万目标 ${int(best.per100k)} 次` : "";
  $("#simNet").textContent = b ? signedInt(b.net) : "—";
  $("#simNetNote").textContent = b ? `增量价值 ${int(b.value)} − 触达成本 ${int(b.cost)}（元，示意）` : "";
  $("#simCompare").innerHTML = [
    ["Uplift 模型（" + MC[res.best_model] + "）", b, "best"],
    ["响应模型", r, ""],
    ["随机投放（全量 ATE）", rnd, ""],
  ].map(([name, x, cls]) => x ? `<div class="box ${cls}"><div class="name">${name}</div><div class="val">${signedInt(x.net)}</div><div class="sub">增量${d.label} ${int(x.inc)} 次 · 成本 ${int(x.cost)} 元</div></div>` : "").join("");
  $("#simNote").textContent = `口径：per100k 是处理等价尺度，假设选中目标全部进入处理分配时每 10 万目标的增量${d.label}；情景净价值 = 增量${d.label} × 每次${d.label}价值 − 目标人数 × 单次触达成本。默认成本/价值只是示意假设，不是 Criteo 的真实商业参数，也不是收益预测。${sim.outcome === "conversion" ? " conversion 为稀有事件，正例稀疏、相对不确定性更大，预算结果只作参考。" : ""}`;
  // chart: net value vs K for current cost/value
  const W = 640, H = 250, L = 58, R = 18, T = 18, B = 36;
  const ks = [], bestLine = [], respLine = [], rndLine = [];
  for (let kk = 2; kk <= 50; kk += 1) {
    const kfrac = kk / 100;
    const bb = interp(res.budget, kfrac), rr = interp(res.budget_response, kfrac);
    const nt = bb ? bb.n_target : kfrac * nTest;
    if (!bb || !rr) continue;
    ks.push(kk);
    bestLine.push((bb.per100k * nt / 100000) * sim.value - nt * sim.cost);
    respLine.push((rr.per100k * nt / 100000) * sim.value - nt * sim.cost);
    rndLine.push(ate * nt * sim.value - nt * sim.cost);
  }
  const all = [...bestLine, ...respLine, ...rndLine];
  const ymax = Math.max(1, ...all) * 1.12, ymin = Math.min(0, ...all) * 1.15;
  const x = (kk) => L + ((kk - 2) / 48) * (W - L - R);
  const y = (val) => T + (1 - (val - ymin) / (ymax - ymin)) * (H - T - B);
  let s = `<svg viewBox="0 0 ${W} ${H}" role="img" aria-label="情景净价值 vs 覆盖比例">`;
  for (let i = 0; i <= 4; i++) { const val = ymin + ((ymax - ymin) * i) / 4; s += `<line x1="${L}" x2="${W - R}" y1="${y(val)}" y2="${y(val)}" class="grid-line"/><text x="${L - 7}" y="${y(val) + 3}" text-anchor="end" class="axis-text">${Math.round(val / 1000)}k</text>`; }
  [2, 10, 20, 30, 40, 50].forEach((kk) => { s += `<text x="${x(kk)}" y="${H - B + 16}" text-anchor="middle" class="axis-text">${kk}%</text>`; });
  if (ymin < 0) s += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="rgba(36,31,48,.35)" stroke-width="1"/>`;
  [["best", bestLine, COLORS[res.best_model]], ["resp", respLine, COLORS.t_learner], ["rnd", rndLine, COLORS.random]].forEach(([nm, arr, color], idx) => {
    const d = ks.map((kk, i) => `${i ? "L" : "M"} ${x(kk).toFixed(1)} ${y(arr[i]).toFixed(1)}`).join(" ");
    s += `<path d="${d}" fill="none" stroke="${color}" stroke-width="${idx === 0 ? 2.8 : 1.8}" stroke-dasharray="${idx === 0 ? "" : "5 4"}" stroke-linejoin="round"/>`;
  });
  s += `<line x1="${x(sim.k)}" x2="${x(sim.k)}" y1="${T}" y2="${H - B}" stroke="rgba(36,31,48,.38)" stroke-dasharray="3 4"/>`;
  s += `<circle cx="${x(sim.k)}" cy="${y(b ? b.net : 0)}" r="5" fill="${COLORS[res.best_model]}" stroke="#fffdf8" stroke-width="1.6"/>`;
  s += `<text x="${(L + W - R) / 2}" y="${H - 4}" text-anchor="middle" class="axis-title">可触达比例 K（测试集口径）</text><text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 14 ${(T + H - B) / 2})">情景净价值（元，示意）</text></svg>`;
  $("#simChart").innerHTML = s;
}
function bindBudget() {
  $$("#simOutcome button").forEach((b) => b.addEventListener("click", () => {
    state.sim.outcome = b.dataset.outcome;
    $$("#simOutcome button").forEach((x) => x.classList.toggle("active", x === b));
    const d = simData(state.sim.outcome);
    state.sim.value = d.valueDefault; state.sim.cost = d.costDefault;
    $("#simCost").value = d.costDefault; $("#simValue").value = d.valueDefault;
    simulate();
  }));
  $("#simK").addEventListener("input", (e) => { state.sim.k = Number(e.target.value); $("#simKVal").textContent = `${state.sim.k}%`; simulate(); });
  $("#simCost").addEventListener("input", (e) => { state.sim.cost = Math.max(0, Number(e.target.value) || 0); simulate(); });
  $("#simValue").addEventListener("input", (e) => { state.sim.value = Math.max(0, Number(e.target.value) || 0); simulate(); });
}
function renderBudget() {
  $("#simK").value = state.sim.k; $("#simKVal").textContent = `${state.sim.k}%`;
  $("#simCost").value = state.sim.cost; $("#simValue").value = state.sim.value;
  simulate();
}

/* ---------- method ---------- */
function renderMethod() {
  const m = state.meta, v = state.visit, c = state.conversion;
  $("#methodContent").innerHTML = `
    <div class="method-grid">
      <div class="method-card"><h4>指标与口径</h4><ul>
        <li><b>ATE</b>：${esc(m.method.ate)}</li>
        <li><b>Uplift</b>：${esc(m.method.uplift)}</li>
        <li><b>Top-K</b>：${esc(m.method.topk)}</li>
        <li><b>Qini / AUUC</b>：${esc(m.method.qini)}</li>
        <li><b>模型选择</b>：${esc(m.method.selection)}</li>
        <li><b>Conversion</b>：${esc(m.method.conversion)}</li>
      </ul></div>
      <div class="method-card"><h4>实现与复现</h4><ul>
        <li>数据：${int(state.experiment.n_total)} 行；70/15/15 随机切分（固定种子 42）；训练 ${int(v.n.train)}、验证 ${int(v.n.valid)}、测试 ${int(v.n.test)}。</li>
        <li>响应模型：实验组 LightGBM 分类器（预测 P(visit|X, treated)）；T-learner：实验组/对照组两个分类器之差；X-learner：两个结果模型 → 插补效应 → 两个回归器 → 倾向加权。</li>
        <li>测试集只用于最终评估；选择依据是验证集 top 5–30% 平均 uplift。整体 AUUC：响应 ${Math.round((v.auuc_test.response / v.n.test) * 1000000) / 10}，X-learner ${Math.round((v.auuc_test.x_learner / v.n.test) * 1000000) / 10}，随机基准 ${Math.round(0.5 * v.test_ate * 1000000) / 10}。</li>
        <li>conversion 单独建模：最优 ${MC[c.best_model]}，验证集 top-20% uplift ${pp((c.policy_valid || {})[c.best_model]?.top20 ?? 0)}；样本稀有，仅作参考。</li>
      </ul></div>
      <div class="method-card"><h4>数据来源与许可</h4>
        <p><code>criteo/criteo-uplift</code>（Hugging Face）· <code>criteo-research-uplift-v2.1.csv.gz</code>，固定 revision <code>${esc(m.source.revision)}</code>，311,422,618 字节，SHA256 已校验。13,979,592 行、12 个匿名特征（f0–f11）、treatment / visit / conversion / exposure。</p>
        <p style="margin-top:8px">引用：Diemert, Betlei, Renaudin &amp; Amini (2018), <i>A Large Scale Benchmark for Uplift Modeling</i>, AdKDD/KDD 2018。许可：CC BY-NC-SA 4.0，仅作非商业研究/作品展示；原始 gzip 与 Parquet 不入库。</p>
      </div>
      <div class="method-card"><h4>边界与诚实提示</h4><ul>
        <li>特征是匿名的（f0–f11），不能解释成年龄/消费力等业务字段；分群只能作为下一轮实验假设。</li>
        <li>85% 处理比例来自数据设计；真实预算/触达能力不同，最优 K 会变化，看板把它当输入。</li>
        <li>top-K 的观测 uplift 是测试集上的评估，存在抽样噪声；K 越小 CI 越宽。分群结果不是新数据外验证。</li>
        <li>随机化保证总体 ATE 的识别；Uplift 模型估计 CATE 仍依赖模型设定。数据来自单一广告平台历史时段，外部效度有限。</li>
      </ul></div>
    </div>`;
}

async function init() {
  try {
    const files = ["meta", "experiment", "visit", "conversion"];
    const res = await Promise.all(files.map((f) => fetch(`data/${f}.json`).then((r) => { if (!r.ok) throw new Error(`${f}: ${r.status}`); return r.json(); })));
    const [meta, experiment, visit, conversion] = res;
    Object.assign(state, { meta, experiment, visit, conversion });
  } catch (err) {
    $("#workspace").innerHTML = `<div class="card"><h3>数据加载失败</h3><p class="small-note">请通过 HTTP 服务器打开页面。错误：${esc(err.message)}</p></div>`;
    return;
  }
  renderHero(); renderOverview(); renderExperiment(); renderModels(); renderAudience(); renderBudget(); renderMethod();
  $$("[data-tab]").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.tab)));
  $$("[data-goto]").forEach((b) => b.addEventListener("click", () => switchTab(b.dataset.goto)));
  bindBudget(); simulate();
  const hash = location.hash.replace("#", "");
  const defaultTab = "budget";
  if (TABS[hash]) switchTab(hash, false);
  else switchTab(defaultTab, false);
}
init();
