(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));
  const MC = { response: "响应模型", t_learner: "T-learner", x_learner: "X-learner", random: "随机投放" };
  const COLORS = { response: "#4c3a86", t_learner: "#2d7c82", x_learner: "#c58a2d", random: "#9a94a8" };
  const MODELS = ["response", "t_learner", "x_learner"];
  const KS = [0.05, 0.10, 0.15, 0.20, 0.30, 0.50];

  const state = {
    meta: null,
    experiment: null,
    visit: null,
    conversion: null,
    view: "lab",
    labOutcome: "visit",
    labK: 0.10,
    labModel: "auto",
    modelOutcome: "visit",
    audienceOutcome: "visit",
    budget: { outcome: "visit", k: 10, cost: 0.5, value: 20 },
  };

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    }[char]));
  const int = (value) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return Math.round(Number(value)).toLocaleString("en-US");
  };
  const num = (value, digits = 2) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return Number(value).toFixed(digits);
  };
  const pct = (value, digits = 2) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return `${(Number(value) * 100).toFixed(digits)}%`;
  };
  const pp = (value, digits = 2) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return `${(Number(value) * 100).toFixed(digits)}pp`;
  };
  const signedInt = (value) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    const n = Number(value);
    return `${n > 0 ? "+" : ""}${Math.round(n).toLocaleString("en-US")}`;
  };
  const debounce = (fn, delay = 120) => {
    let timer = null;
    return (...args) => {
      clearTimeout(timer);
      timer = setTimeout(() => fn(...args), delay);
    };
  };

  const tip = $("#tooltip");
  function moveTip(event) {
    if (!tip) return;
    const rect = tip.getBoundingClientRect();
    let x = event.clientX + 14;
    let y = event.clientY + 14;
    if (x + rect.width > innerWidth - 8) x = event.clientX - rect.width - 14;
    if (y + rect.height > innerHeight - 8) y = event.clientY - rect.height - 14;
    tip.style.left = `${Math.max(6, x)}px`;
    tip.style.top = `${Math.max(6, y)}px`;
  }
  document.addEventListener("mouseover", (event) => {
    const node = event.target.closest("[data-tip]");
    if (!node || !tip) return;
    tip.innerHTML = node.getAttribute("data-tip");
    tip.classList.add("show");
    moveTip(event);
  });
  document.addEventListener("mousemove", (event) => {
    if (tip?.classList.contains("show")) moveTip(event);
  });
  document.addEventListener("mouseout", (event) => {
    if (event.target.closest("[data-tip]")) tip?.classList.remove("show");
  });

  async function loadData() {
    const files = ["meta", "experiment", "visit", "conversion"];
    const results = await Promise.all(
      files.map(async (name) => {
        const response = await fetch(`data/${name}.json`, { cache: "no-store" });
        if (!response.ok) throw new Error(`${name}.json: ${response.status}`);
        return response.json();
      })
    );
    const [meta, experiment, visit, conversion] = results;
    Object.assign(state, { meta, experiment, visit, conversion });
  }

  function dataFor(outcome) {
    return outcome === "visit" ? state.visit : state.conversion;
  }
  function outcomeLabel(outcome) {
    return outcome === "visit" ? "访问" : "转化";
  }
  function policyRow(res, k, model) {
    return (res.policy || []).find((row) => row.model === model && Math.abs(row.k - k) < 1e-7);
  }
  function auucNorm(res, model) {
    return Math.round((Number(res.auuc_test[model] || 0) / Number(res.n.test || 1)) * 1000000) / 10;
  }
  function randomAuuc(res) {
    return Math.round(0.5 * Number(res.test_ate || 0) * 1000000) / 10;
  }

  function renderStatusStrip() {
    const e = state.experiment;
    const test = e.ate.test;
    const visit = test.visit;
    const conv = test.conversion;
    $("#statusStrip").innerHTML = `
      <div class="status-cell"><b>${int(e.n_total)}</b><span>实验单元</span><small>${pct(state.meta.stats.treatedShare, 0)} 处理分配 / ${pct(1 - state.meta.stats.treatedShare, 0)} 对照</small></div>
      <div class="status-cell"><b>|SMD| ${num(e.max_abs_smd, 3)}</b><span>12 个特征最大不平衡</span><small>随机分组体检 · 经验阈值 0.1</small></div>
      <div class="status-cell"><b>${pp(visit.ate)}</b><span>visit · 测试集 ATE</span><small>95% CI [${pp(visit.ci_low)}, ${pp(visit.ci_high)}]</small></div>
      <div class="status-cell"><b>${pp(conv.ate, 3)}</b><span>conversion · 次要结果 ATE</span><small>稀疏事件 · 绝对 CI 更窄，相对不确定性更大</small></div>`;
  }

  function qiniSVG(res, markerK, highlightModel = null) {
    const W = 720;
    const H = 320;
    const L = 58;
    const R = 24;
    const T = 20;
    const B = 44;
    const xs = res.qini.x_learner.frac;
    const series = MODELS.map((model) => ({ model, values: res.qini[model].per100k }));
    const ymax = Math.ceil(Math.max(...series.flatMap((item) => item.values), Number(res.test_ate) * 100000) / 1000) * 1000;
    const x = (fraction) => L + fraction * (W - L - R);
    const y = (value) => T + (1 - value / ymax) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="qini-svg" role="img" aria-label="Qini 曲线">`;
    for (let i = 0; i <= 5; i++) {
      const value = (ymax * i) / 5;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" class="grid-line"/><text x="${L - 8}" y="${y(value) + 3}" text-anchor="end" class="axis-text">${Math.round(value / 1000)}k</text>`;
    }
    for (let i = 0; i <= 4; i++) {
      const fraction = i / 4;
      svg += `<text x="${x(fraction)}" y="${H - B + 17}" text-anchor="middle" class="axis-text">${(fraction * 100).toFixed(0)}%</text>`;
    }
    const randomLine = Number(res.test_ate) * 100000;
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(randomLine)}" y2="${y(randomLine)}" stroke="${COLORS.random}" stroke-width="1.5" stroke-dasharray="5 5"/>`;
    svg += `<text x="${L + 5}" y="${y(randomLine) - 6}" font-size="10.5" fill="${COLORS.random}">随机投放 ${int(randomLine)} / 10 万</text>`;
    series.forEach(({ model, values }) => {
      const points = xs.map((fraction, index) => `${index ? "L" : "M"} ${x(fraction).toFixed(1)} ${y(values[index]).toFixed(1)}`).join(" ");
      svg += `<path d="${points}" fill="none" stroke="${COLORS[model]}" stroke-width="${model === highlightModel ? 3 : 2}" opacity="${model === highlightModel ? 1 : 0.8}" stroke-linejoin="round"/>`;
      xs.forEach((fraction, index) => {
        const tipHtml = `<b>${MC[model]}</b> · top-${(fraction * 100).toFixed(0)}%<br>每 10 万目标增量 ${int(values[index])}<br>观测 uplift ${num(values[index] / 1000, 2)}pp`;
        svg += `<circle cx="${x(fraction)}" cy="${y(values[index])}" r="2.8" fill="${COLORS[model]}" stroke="#fff" stroke-width="0.8" data-tip="${esc(tipHtml)}"/>`;
      });
    });
    if (markerK != null) {
      const xx = x(markerK);
      svg += `<line x1="${xx}" x2="${xx}" y1="${T}" y2="${H - B}" stroke="rgba(30,25,49,.42)" stroke-dasharray="3 4"/>`;
      svg += `<text x="${xx + 5}" y="${T + 12}" font-size="10.5" fill="#1e1931">top-${Math.round(markerK * 100)}%</text>`;
    }
    svg += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
    svg += `<text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" class="axis-title">按预测得分从高到低累计的人群占比</text>`;
    svg += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 14 ${(T + H - B) / 2})">每 10 万人的增量${outcomeLabel(res.outcome)}</text></svg>`;
    return svg;
  }
  function qiniLegend() {
    return MODELS.map((model) => `<span><i style="background:${COLORS[model]}"></i>${MC[model]}</span>`).join("") + `<span><i style="background:${COLORS.random}"></i>随机投放（全量 ATE）</span>`;
  }

  function renderLab() {
    renderStatusStrip();
    const outcome = state.labOutcome;
    const res = dataFor(outcome);
    const best = res.best_model;
    const model = state.labModel === "auto" ? best : state.labModel;
    const row = policyRow(res, state.labK, model);
    const random = policyRow(res, state.labK, "random");
    $("#labKValue").textContent = `top-${Math.round(state.labK * 100)}%`;
    $$("#labOutcomeToggle button").forEach((button) => button.classList.toggle("active", button.dataset.outcome === outcome));
    $$("#labCapacityButtons button").forEach((button) => button.classList.toggle("active", Math.abs(Number(button.dataset.k) - state.labK) < 1e-9));
    $("#labModel").value = state.labModel;
    const policy = row || policyRow(res, state.labK, best);
    const base = random || policyRow(res, state.labK, "random");
    const multiple = policy && base && base.uplift ? policy.uplift / base.uplift : null;
    $("#labReadout").innerHTML = `
      <div class="readout-cell"><b>${int(policy?.n_target)}</b><span>本次触达目标</span><small>测试集 ${int(res.n.test)} × ${Math.round(state.labK * 100)}%</small></div>
      <div class="readout-cell highlight"><b>${pp(policy?.uplift)}</b><span>观测 ${outcomeLabel(outcome)} uplift</span><small>随机 ${pp(base?.uplift)} · ${num(multiple, 1)}×</small></div>
      <div class="readout-cell"><b>${int(policy?.per100k)}</b><span>每 10 万目标增量</span><small>处理等价尺度 · ${outcome}</small></div>
      <div class="readout-cell"><b>${esc(MC[model])}</b><span>当前候选策略</span><small>${model === best ? "验证集容量口径选中" : "手动切换比较"}</small></div>`;
    $("#labQini").innerHTML = qiniSVG(res, state.labK, model);
    $("#labQiniLegend").innerHTML = qiniLegend();
    $("#labPolicyTable").innerHTML = `
      <table class="data-table"><thead><tr><th>策略</th><th class="num">观测 uplift</th><th class="num">每 10 万增量</th><th class="num">相对随机</th><th>验证均值 top 5–30%</th></tr></thead><tbody>
        ${[...MODELS, "random"]
          .map((item) => {
            const r = policyRow(res, state.labK, item);
            const valid = res.policy_valid?.[item]?.avg_5_30;
            const bestClass = item === best ? " class=\"hl\"" : "";
            return `<tr${bestClass}><td><b>${esc(MC[item])}</b>${item === best ? ' <span class="tag good">验证选中</span>' : ""}${item === model ? ' <span class="tag">当前</span>' : ""}</td><td class="num">${pp(r?.uplift)}</td><td class="num">${int(r?.per100k)}</td><td class="num">${r && base?.uplift ? `${num(r.uplift / base.uplift, 1)}×` : "—"}</td><td>${valid != null ? pp(valid) : "—"}</td></tr>`;
          })
          .join("")}
      </tbody></table>`;
    renderBalance();
  }

  function balanceSVG() {
    const rows = state.experiment.balance || [];
    const maxValue = Math.max(0.06, Math.ceil(Math.max(...rows.map((row) => Math.abs(row.smd)), 0) * 100) / 100 + 0.01);
    const W = 760;
    const H = 326;
    const L = 48;
    const R = 56;
    const T = 20;
    const rowH = 22;
    const center = L + (W - L - R) / 2;
    const x = (value) => center + (value / maxValue) * ((W - L - R) / 2);
    const y = (index) => T + index * rowH + 13;
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="balance-svg" role="img" aria-label="特征 SMD 平衡图">`;
    for (let i = -2; i <= 2; i++) {
      const value = (maxValue * i) / 2;
      svg += `<line x1="${x(value)}" x2="${x(value)}" y1="${T - 4}" y2="${H - 20}" class="grid-line"/><text x="${x(value)}" y="${H - 6}" text-anchor="middle" class="axis-text">${num(value, 3)}</text>`;
    }
    svg += `<line x1="${center}" x2="${center}" y1="${T - 4}" y2="${H - 20}" stroke="rgba(30,25,49,.35)" stroke-dasharray="4 4"/>`;
    rows.forEach((row, index) => {
      const yy = y(index);
      const xv = x(row.smd);
      const left = Math.min(center, xv);
      const width = Math.abs(xv - center);
      svg += `<text x="${L - 8}" y="${yy + 4}" text-anchor="end" font-size="10.5" fill="#403a55">${esc(row.feature)}</text>`;
      svg += `<rect x="${left}" y="${yy - 6}" width="${Math.max(1, width)}" height="12" fill="${row.smd >= 0 ? "#4c3a86" : "#2d7c82"}" opacity="0.78"/>`;
      svg += `<text x="${row.smd >= 0 ? xv + 6 : xv - 6}" y="${yy + 4}" text-anchor="${row.smd >= 0 ? "start" : "end"}" font-size="10" fill="#716c83">${num(row.smd, 4)}</text>`;
    });
    svg += `</svg>`;
    return svg;
  }
  function renderBalance() {
    const e = state.experiment;
    $("#balancePanel").innerHTML = `
      <div class="balance-top"><b>|SMD|max ${num(e.max_abs_smd, 4)}</b><span>12 个匿名特征 · 经验阈值 0.1 · 随机分组未见明显失衡</span></div>
      <div class="balance-chart">${balanceSVG()}</div>
      <p class="balance-note">SMD = (处理组均值 − 对照组均值) / 合并标准差。可观测特征平衡支持随机化检查，但不自动排除所有实现错误；treatment 是分配状态，exposure 只记录实际曝光。</p>`;
  }

  function renderModels() {
    const outcome = state.modelOutcome;
    const res = dataFor(outcome);
    const best = res.best_model;
    $$("#modelOutcomeToggle button").forEach((button) => button.classList.toggle("active", button.dataset.outcome === outcome));
    const rndAuuc = randomAuuc(res);
    const bestValid = res.policy_valid?.[best]?.avg_5_30;
    $("#modelCallout").innerHTML = `<strong>${outcomeLabel(outcome)}口径</strong>：验证集按 top 5–30% 平均 uplift 选出 <strong>${esc(MC[best])}</strong>（${pp(bestValid)}）。整体 AUUC/10 万：${MODELS.map((model) => `${MC[model]} ${num(auucNorm(res, model), 1)}`).join(" · ")}；随机基准约 ${num(rndAuuc, 1)}。${outcome === "visit" ? "整体 AUUC 偏向响应模型，但有限容量 top-K 的政策值更偏向 X-learner；两者冲突，必须按运营容量选。" : "conversion 是稀疏次要结果，正例少、尾部噪声更大，仅作参考。"}`;
    $("#modelQini").innerHTML = qiniSVG(res, 0.10, best);
    $("#modelQiniLegend").innerHTML = qiniLegend();
    const modelRows = MODELS.map((model) => {
      const valid = res.policy_valid?.[model];
      const p10 = policyRow(res, 0.10, model);
      const p20 = policyRow(res, 0.20, model);
      return `<tr class="${model === best ? "hl" : ""}"><td><b>${esc(MC[model])}</b>${model === best ? ' <span class="tag good">验证选中</span>' : ""}</td><td class="num">${num(auucNorm(res, model), 1)}</td><td class="num">${pp(valid?.avg_5_30)}</td><td class="num">${pp(valid?.top20)}</td><td class="num">${pp(p10?.uplift)}</td><td class="num">${pp(p20?.uplift)}</td></tr>`;
    }).join("");
    const randomRow = policyRow(res, 0.10, "random");
    $("#modelSelectTable").innerHTML = `
      <table class="data-table"><thead><tr><th>模型</th><th class="num">AUUC/10 万</th><th class="num">验证均值</th><th class="num">验证 T20</th><th class="num">测试 T10</th><th class="num">测试 T20</th></tr></thead><tbody>
        ${modelRows}
        <tr><td>随机投放</td><td class="num">${num(rndAuuc, 1)}</td><td>—</td><td>—</td><td class="num">${pp(randomRow?.uplift)}</td><td class="num">${pp(randomRow?.uplift)}</td></tr>
      </tbody></table>`;
    $("#modelSelectNote").textContent = `选择规则：${res.selection_metric || "validation mean uplift at top 5–30%"}。测试集只用于最终报告；top-K 是观测 uplift 的点估计，没有模型差值 CI，不能把 ${pp(policyRow(res, 0.10, "x_learner")?.uplift)} 对 ${pp(policyRow(res, 0.10, "response")?.uplift)} 的差称为显著。`;
    $("#modelPolicyTable").innerHTML = `<table class="data-table"><thead><tr><th>容量</th><th class="num">目标人数</th>${MODELS.map((model) => `<th class="num">${MC[model]} uplift</th>`).join("")}<th class="num">随机 uplift</th><th>该容量最高</th></tr></thead><tbody>${KS.map((k) => {
      const rows = MODELS.map((model) => policyRow(res, k, model));
      const bestVal = Math.max(...rows.filter(Boolean).map((row) => row.uplift));
      const bestAtK = rows.find((row) => row && Math.abs(row.uplift - bestVal) < 1e-12)?.model;
      const rnd = policyRow(res, k, "random");
      return `<tr><td><b>top-${Math.round(k * 100)}%</b></td><td class="num">${int(rows[0]?.n_target)}</td>${rows.map((row) => `<td class="num ${row?.model === bestAtK ? "best" : ""}">${pp(row?.uplift)}</td>`).join("")}<td class="num">${pp(rnd?.uplift)}</td><td>${esc(MC[bestAtK] || "—")}</td></tr>`;
    }).join("")}</tbody></table>`;
  }

  function decileSVG(res) {
    const dec = res.deciles || [];
    const W = 620;
    const H = 310;
    const L = 46;
    const R = 16;
    const T = 18;
    const B = 38;
    const maxY = Math.max(...dec.map((row) => row.ci_high ?? row.uplift ?? 0), 0.001) * 1.12;
    const bw = (W - L - R) / Math.max(dec.length, 1);
    const y = (value) => H - B - (Math.max(0, value) / maxY) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="decile-svg" role="img" aria-label="Uplift 十分位">`;
    for (let i = 0; i <= 4; i++) {
      const value = (maxY * i) / 4;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" class="grid-line"/><text x="${L - 7}" y="${y(value) + 3}" text-anchor="end" class="axis-text">${num(value * 100, 2)}pp</text>`;
    }
    const ate = Number(res.test_ate || 0);
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(ate)}" y2="${y(ate)}" stroke="#4c3a86" stroke-width="1.5" stroke-dasharray="5 5"/><text x="${W - R}" y="${y(ate) - 6}" text-anchor="end" font-size="10.5" fill="#4c3a86">全量 ATE ${pp(ate)}</text>`;
    dec.forEach((row, index) => {
      const cx = L + index * bw + bw / 2;
      const barWidth = bw * 0.54;
      const tipHtml = `第 ${row.decile} 组（1 = 最高增量）<br>实验组 ${pct(row.treated_rate)} · 对照组 ${pct(row.control_rate)}<br>观测 uplift ${pp(row.uplift)} · 95% CI [${pp(row.ci_low)}, ${pp(row.ci_high)}]<br>${int(row.orders)} 人`;
      svg += `<rect x="${cx - barWidth / 2}" y="${y(row.uplift)}" width="${barWidth}" height="${H - B - y(row.uplift)}" fill="${index === 0 ? "#c58a2d" : index === dec.length - 1 ? "#b8afd0" : "#6a57aa"}" data-tip="${esc(tipHtml)}"/>`;
      if (row.ci_low != null) {
        const lowY = y(Math.max(0, row.ci_low));
        const highY = y(row.ci_high);
        svg += `<line x1="${cx}" x2="${cx}" y1="${highY}" y2="${lowY}" stroke="#1e1931" stroke-width="1" opacity=".55"/><line x1="${cx - 4}" x2="${cx + 4}" y1="${highY}" y2="${highY}" stroke="#1e1931" stroke-width="1" opacity=".55"/><line x1="${cx - 4}" x2="${cx + 4}" y1="${lowY}" y2="${lowY}" stroke="#1e1931" stroke-width="1" opacity=".55"/>`;
      }
      svg += `<text x="${cx}" y="${H - B + 16}" text-anchor="middle" class="axis-text">D${row.decile}</text>`;
      svg += `<text x="${cx}" y="${y(row.uplift) - 6}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#1e1931">${num(row.uplift * 100, 2)}</text>`;
    });
    svg += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/></svg>`;
    return svg;
  }
  function renderAudience() {
    const outcome = state.audienceOutcome;
    const res = dataFor(outcome);
    const dec = res.deciles || [];
    $$("#audienceOutcomeToggle button").forEach((button) => button.classList.toggle("active", button.dataset.outcome === outcome));
    $("#decileChart").innerHTML = decileSVG(res);
    const d1 = dec[0];
    const d10 = dec[dec.length - 1];
    $("#decileNote").textContent = `在实验组/对照组内分别按预测 uplift 排序后合成十分位，保证每组都有处理与对照样本。最高组 ${pp(d1?.uplift)}，最低组 ${pp(d10?.uplift)}；误差线为 95% CI。${outcome === "visit" ? "D10 的 CI 包含 0，当前数据没有统计上显著为负的“沉睡者”群体。" : "conversion 为稀疏事件，尾部置信区间噪声更大。"}`;
    $("#decileTable").innerHTML = `<table class="data-table"><thead><tr><th>十分位</th><th class="num">人数</th><th class="num">实验组</th><th class="num">对照组</th><th class="num">观测 uplift</th><th class="num">95% CI</th><th class="num">每 10 万</th></tr></thead><tbody>${dec.map((row) => `<tr><td>D${row.decile}</td><td class="num">${int(row.orders)}</td><td class="num">${pct(row.treated_rate)}</td><td class="num">${pct(row.control_rate)}</td><td class="num"><b>${pp(row.uplift)}</b></td><td class="num">[${pp(row.ci_low)}, ${pp(row.ci_high)}]</td><td class="num">${int(row.per100k)}</td></tr>`).join("")}</tbody></table>`;
    const top = (res.segments_top || []).slice(0, 8);
    const bottom = (res.segments_bottom || []).slice(0, 5);
    const segmentRow = (row, kind) => `<tr><td><b>${esc(row.feature)}</b> ∈ [${num(row.low, 2)}, ${num(row.high, 2)}] <span class="tag">Q${row.bin}</span></td><td class="num">${int(row.n)}</td><td class="num">${pct(row.treated_rate)}</td><td class="num">${pct(row.control_rate)}</td><td class="num"><b>${pp(row.uplift)}</b></td><td class="num">[${pp(row.ci_low)}, ${pp(row.ci_high)}]</td><td><span class="tag ${kind === "top" ? "good" : "warn"}">${kind === "top" ? "高增量候选" : "低增量候选"}</span></td></tr>`;
    $("#segmentTable").innerHTML = `<table class="data-table"><thead><tr><th>特征区间</th><th class="num">样本数</th><th class="num">实验组</th><th class="num">对照组</th><th class="num">观测 uplift</th><th class="num">95% CI</th><th></th></tr></thead><tbody>${top.map((row) => segmentRow(row, "top")).join("")}${bottom.map((row) => segmentRow(row, "bottom")).join("")}</tbody></table>`;
    $("#segmentNote").textContent = "特征区间是测试集内的探索性分组，不是新数据外验证；f0–f11 是匿名数值，不能翻译成年龄、消费力等业务人群标签，只能作为下一轮实验假设。";
    const c = state.conversion;
    const cTop10 = policyRow(c, 0.10, c.best_model);
    const cTop20 = policyRow(c, 0.20, c.best_model);
    $("#conversionStrip").innerHTML = outcome === "visit"
      ? `<div class="mini-card"><b>${pp(c.test_ate, 3)}</b><span>conversion 全量 ATE</span></div><div class="mini-card"><b>${esc(MC[c.best_model])}</b><span>conversion 验证选中</span></div><div class="mini-card"><b>${pp(cTop10?.uplift, 3)}</b><span>conversion top-10% uplift</span></div><div class="mini-card"><b>${pp(cTop20?.uplift, 3)}</b><span>conversion top-20% uplift</span></div>`
      : `<div class="mini-card"><b>${pp(res.test_ate, 3)}</b><span>conversion 全量 ATE</span></div><div class="mini-card"><b>${esc(MC[res.best_model])}</b><span>验证集 top 5–30% 选中</span></div><div class="mini-card"><b>稀疏次要结果</b><span>正例少，尾部噪声更大</span></div><div class="mini-card"><b>主结论仍看 visit</b><span>conversion 只作参考</span></div>`;
  }

  function interp(arr, k) {
    if (!arr || !arr.length) return null;
    const sorted = [...arr].sort((a, b) => a.k - b.k);
    if (k <= sorted[0].k) return sorted[0];
    if (k >= sorted[sorted.length - 1].k) return sorted[sorted.length - 1];
    let lo = sorted[0];
    let hi = sorted[sorted.length - 1];
    for (let index = 0; index < sorted.length - 1; index++) {
      if (sorted[index].k <= k && k <= sorted[index + 1].k) {
        lo = sorted[index];
        hi = sorted[index + 1];
        break;
      }
    }
    const t = (k - lo.k) / (hi.k - lo.k || 1);
    const out = { ...lo };
    for (const key of ["per100k", "incremental_outcomes", "n_target"]) {
      if (lo[key] != null && hi[key] != null) out[key] = lo[key] + (hi[key] - lo[key]) * t;
    }
    return out;
  }
  function budgetDefaults(outcome) {
    return outcome === "visit" ? { cost: 0.5, value: 20 } : { cost: 0.5, value: 800 };
  }
  function simulateBudget() {
    const b = state.budget;
    const res = dataFor(b.outcome);
    const k = b.k / 100;
    const best = interp(res.budget, k);
    const response = interp(res.budget_response, k);
    const nTest = state.meta.stats.testN;
    const nTarget = best?.n_target ?? k * nTest;
    const ate = Number(res.test_ate || 0);
    const calc = (per100k) => {
      const inc = (per100k * nTarget) / 100000;
      const value = inc * b.value;
      const cost = nTarget * b.cost;
      return { inc, value, cost, net: value - cost };
    };
    const bestCalc = best ? calc(best.per100k) : null;
    const respCalc = response ? calc(response.per100k) : null;
    const randomCalc = { inc: ate * nTarget, value: ate * nTarget * b.value, cost: nTarget * b.cost, net: ate * nTarget * b.value - nTarget * b.cost };
    $("#budgetKValue").textContent = `${b.k}%`;
    $("#budgetK").value = b.k;
    $("#budgetCost").value = b.cost;
    $("#budgetValue").value = b.value;
    $$("#budgetOutcomeToggle button").forEach((button) => button.classList.toggle("active", button.dataset.outcome === b.outcome));
    $("#budgetModelNote").textContent = `${outcomeLabel(b.outcome)}口径 · 最佳模型 ${MC[res.best_model]}；预算曲线来自预计算的缓存结果，不是实时训练。per100k 是处理等价尺度。`;
    $("#budgetReadout").innerHTML = `
      <div class="readout-cell"><b>${int(nTarget)}</b><span>目标人数</span><small>测试集 ${int(nTest)} × ${b.k}%</small></div>
      <div class="readout-cell"><b>${int(bestCalc?.inc)}</b><span>预计增量${outcomeLabel(b.outcome)}</span><small>${MC[res.best_model]} · 每 10 万 ${int(best?.per100k)}</small></div>
      <div class="readout-cell"><b>${signedInt(bestCalc?.net)}</b><span>情景净价值（元）</span><small>价值 ${int(bestCalc?.value)} − 成本 ${int(bestCalc?.cost)}</small></div>
      <div class="readout-cell"><b>${signedInt(randomCalc.net)}</b><span>随机投放净价值（元）</span><small>同容量基准</small></div>`;
    $("#budgetCompare").innerHTML = [
      ["Uplift / 最佳模型（" + MC[res.best_model] + "）", bestCalc, "best"],
      ["响应模型", respCalc, ""],
      ["随机投放（全量 ATE）", randomCalc, ""],
    ]
      .map(([name, calcRow, cls]) => `<div class="compare-box ${cls}"><div class="name">${esc(name)}</div><div class="val">${calcRow ? signedInt(calcRow.net) : "—"}</div><div class="sub">${calcRow ? `增量${outcomeLabel(b.outcome)} ${int(calcRow.inc)} 次 · 价值 ${int(calcRow.value)} − 成本 ${int(calcRow.cost)} 元` : ""}</div></div>`)
      .join("");
    const W = 700;
    const H = 280;
    const L = 66;
    const R = 20;
    const T = 18;
    const B = 40;
    const ks = [];
    const bestLine = [];
    const respLine = [];
    const randomLine = [];
    for (let kk = 2; kk <= 50; kk += 1) {
      const frac = kk / 100;
      const bestAt = interp(res.budget, frac);
      const respAt = interp(res.budget_response, frac);
      if (!bestAt || !respAt) continue;
      const nt = bestAt.n_target ?? frac * nTest;
      ks.push(kk);
      bestLine.push((bestAt.per100k * nt / 100000) * b.value - nt * b.cost);
      respLine.push((respAt.per100k * nt / 100000) * b.value - nt * b.cost);
      randomLine.push(ate * nt * b.value - nt * b.cost);
    }
    const all = [...bestLine, ...respLine, ...randomLine];
    const ymax = Math.max(1, ...all) * 1.12;
    const ymin = Math.min(0, ...all) * 1.15;
    const x = (value) => L + ((value - 2) / 48) * (W - L - R);
    const y = (value) => T + (1 - (value - ymin) / Math.max(1, ymax - ymin)) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="sim-svg" role="img" aria-label="情景净价值 vs 覆盖比例">`;
    for (let i = 0; i <= 4; i++) {
      const value = ymin + ((ymax - ymin) * i) / 4;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(value)}" y2="${y(value)}" class="grid-line"/><text x="${L - 7}" y="${y(value) + 3}" text-anchor="end" class="axis-text">${Math.round(value / 1000)}k</text>`;
    }
    [2, 10, 20, 30, 40, 50].forEach((value) => {
      svg += `<text x="${x(value)}" y="${H - B + 16}" text-anchor="middle" class="axis-text">${value}%</text>`;
    });
    if (ymin < 0) svg += `<line x1="${L}" x2="${W - R}" y1="${y(0)}" y2="${y(0)}" stroke="rgba(30,25,49,.35)" stroke-width="1"/>`;
    const lines = [
      ["best", bestLine, COLORS[res.best_model], 2.8],
      ["response", respLine, COLORS.response, 1.8],
      ["random", randomLine, COLORS.random, 1.7],
    ];
    lines.forEach(([name, values, color, width]) => {
      const path = ks.map((kk, index) => `${index ? "L" : "M"} ${x(kk).toFixed(1)} ${y(values[index]).toFixed(1)}`).join(" ");
      svg += `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-dasharray="${name === "best" ? "" : "5 4"}" stroke-linejoin="round"/>`;
    });
    svg += `<line x1="${x(b.k)}" x2="${x(b.k)}" y1="${T}" y2="${H - B}" stroke="rgba(30,25,49,.42)" stroke-dasharray="3 4"/>`;
    if (bestCalc) svg += `<circle cx="${x(b.k)}" cy="${y(bestCalc.net)}" r="5" fill="${COLORS[res.best_model]}" stroke="#fff" stroke-width="1.6"/>`;
    svg += `<text x="${(L + W - R) / 2}" y="${H - 5}" text-anchor="middle" class="axis-title">可触达比例 K（测试集口径）</text>`;
    svg += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 14 ${(T + H - B) / 2})">情景净价值（元，示意）</text></svg>`;
    $("#budgetChart").innerHTML = svg;
    $("#budgetLegend").innerHTML = `<span><i style="background:${COLORS[res.best_model]}"></i>最佳模型</span><span><i style="background:${COLORS.response}"></i>响应模型</span><span><i style="background:${COLORS.random}"></i>随机投放</span>`;
    $("#budgetNote").textContent = `口径：per100k 是处理等价尺度，假设选中目标全部进入处理分配时每 10 万目标的增量${outcomeLabel(b.outcome)}；情景净价值 = 增量${outcomeLabel(b.outcome)} × 每次${outcomeLabel(b.outcome)}价值 − 目标人数 × 单次触达成本。默认成本/价值只是示意假设，不是 Criteo 的真实商业参数，也不是收益预测。${b.outcome === "conversion" ? " conversion 是稀疏事件，正例少、相对不确定性更大，预算结果只作参考。" : ""}`;
  }
  function renderBudget() {
    const defaults = budgetDefaults(state.budget.outcome);
    if (state.budget.outcome !== state.budget._lastOutcome) {
      state.budget.cost = defaults.cost;
      state.budget.value = defaults.value;
      state.budget._lastOutcome = state.budget.outcome;
    }
    simulateBudget();
  }

  function renderMethod() {
    const m = state.meta;
    const v = state.visit;
    const c = state.conversion;
    $("#methodContent").innerHTML = `
      <div class="page-heading"><div><h1>方法</h1><p>读数字前先确认口径：实验分配、增量、容量、成本价值是四件不同的事。</p></div></div>
      <div class="method-grid">
        <section class="method-card">
          <h2>这个实验台做什么</h2>
          <p>给定可触达容量与结果口径，先检查随机分组，再比较响应模型、T-learner 与 X-learner 在 top-K 容量下的观测增量；预算模拟把 policy result 与示意成本/价值分开。</p>
          <p>主结果是 visit，conversion 是稀疏次要结果。exposure 仅记录实际曝光，不替代 treatment 分配。</p>
        </section>
        <section class="method-card">
          <h2>核心口径</h2>
          <ul>
            <li><b>ATE：</b>${esc(m.method.ate)}</li>
            <li><b>Uplift：</b>${esc(m.method.uplift)}</li>
            <li><b>Top-K：</b>${esc(m.method.topk)}</li>
            <li><b>Qini / AUUC：</b>${esc(m.method.qini)}</li>
            <li><b>选择：</b>${esc(m.method.selection)}</li>
            <li><b>Conversion：</b>${esc(m.method.conversion)}</li>
            <li><b>Policy result：</b>${esc(m.method.policyResult)}</li>
            <li><b>Net policy value：</b>${esc(m.method.netPolicyValue)}</li>
          </ul>
        </section>
        <section class="method-card">
          <h2>数据与实现</h2>
          <ul>
            <li>${int(state.experiment.n_total)} 行 Criteo 实验单元；随机切分 70% / 15% / 15%，训练 ${int(v.n.train)}、验证 ${int(v.n.valid)}、测试 ${int(v.n.test)}；测试集处理分配 ${pct(state.meta.stats.treatedShare, 0)} / ${pct(1 - state.meta.stats.treatedShare, 0)}。</li>
            <li>响应模型：只训练处理组的结果概率；T-learner：处理组/对照组各一个 LightGBM 分类器，差值即 uplift；X-learner：两个结果模型 → 插补效应 → 两个回归器，再按倾向加权。</li>
            <li>visit：验证集 top 5–30% 平均 uplift 选中 ${MC[v.best_model]}；top-5% 观测 uplift ${pp(policyRow(v, 0.05, v.best_model)?.uplift)}，随机 ${pp(policyRow(v, 0.05, "random")?.uplift)}。</li>
            <li>conversion：验证集选中 ${MC[c.best_model]}，top-10% 观测 uplift ${pp(policyRow(c, 0.10, c.best_model)?.uplift)}；正例稀疏，仅作次要结果。</li>
          </ul>
        </section>
        <section class="method-card">
          <h2>边界</h2>
          <ul>
            <li>f0–f11 是匿名特征，不能解释成年龄、消费力等业务字段；特征区间只是下一轮实验假设。</li>
            <li>top-K uplift 是测试集点估计；没有计算 top-K 或模型差值 CI，不能把候选模型间差值称为显著。</li>
            <li>成本与价值参数是模拟器假设，不是 Criteo 的真实商业参数；净价值不是观察到的利润。</li>
            <li>随机化支持总体 ATE 的识别；Uplift 模型估计的 CATE 仍依赖模型设定。单一广告平台与历史时段限制外部效度。</li>
          </ul>
        </section>
      </div>
      <section class="method-card" style="margin-top:16px">
        <h2>数据来源与复现</h2>
        <p><code>${esc(m.source.dataset)}</code> · <code>${esc(m.source.file)}</code>，固定 revision <code>${esc(m.source.revision)}</code>；${int(m.source.bytes)} 字节；SHA256 <code>${esc(m.source.sha256)}</code>。</p>
        <p>引用：${esc(m.source.citation)}。许可：${esc(m.source.license)}。工作台只读取 <code>docs/data/{meta,experiment,visit,conversion}.json</code>；原始 gzip 与 Parquet 不入库，<code>python -m incrementlab all</code> 可复现。</p>
      </section>`;
  }

  function showView(view, updateHash = true) {
    if (!["lab", "models", "audience", "budget", "method"].includes(view)) return;
    state.view = view;
    $$(".nav-tab").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
    $$(".view").forEach((panel) => {
      const active = panel.dataset.viewPanel === view;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    if (updateHash) history.replaceState(null, "", `#${view}`);
    if (view === "lab") renderLab();
    if (view === "models") renderModels();
    if (view === "audience") renderAudience();
    if (view === "budget") renderBudget();
    if (view === "method") renderMethod();
  }

  function attachEvents() {
    $$(".nav-tab").forEach((button) => button.addEventListener("click", () => showView(button.dataset.view)));
    $$("[data-view-link]").forEach((link) =>
      link.addEventListener("click", (event) => {
        event.preventDefault();
        showView(link.dataset.viewLink);
      })
    );
    $("#labOutcomeToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-outcome]");
      if (!button) return;
      state.labOutcome = button.dataset.outcome;
      renderLab();
    });
    $("#labCapacityButtons").addEventListener("click", (event) => {
      const button = event.target.closest("[data-k]");
      if (!button) return;
      state.labK = Number(button.dataset.k);
      renderLab();
    });
    $("#labModel").addEventListener("change", (event) => {
      state.labModel = event.target.value;
      renderLab();
    });
    $("#modelOutcomeToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-outcome]");
      if (!button) return;
      state.modelOutcome = button.dataset.outcome;
      renderModels();
    });
    $("#audienceOutcomeToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-outcome]");
      if (!button) return;
      state.audienceOutcome = button.dataset.outcome;
      renderAudience();
    });
    $("#budgetOutcomeToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-outcome]");
      if (!button) return;
      state.budget.outcome = button.dataset.outcome;
      renderBudget();
    });
    $("#budgetK").addEventListener("input", (event) => {
      state.budget.k = Number(event.target.value);
      simulateBudget();
    });
    $("#budgetCost").addEventListener("input", (event) => {
      state.budget.cost = Math.max(0, Number(event.target.value) || 0);
      simulateBudget();
    });
    $("#budgetValue").addEventListener("input", (event) => {
      state.budget.value = Math.max(0, Number(event.target.value) || 0);
      simulateBudget();
    });
    $("#budgetReset").addEventListener("click", () => {
      const defaults = budgetDefaults(state.budget.outcome);
      state.budget.cost = defaults.cost;
      state.budget.value = defaults.value;
      renderBudget();
    });
    window.addEventListener("hashchange", () => {
      const view = location.hash.replace("#", "");
      if (["lab", "models", "audience", "budget", "method"].includes(view)) showView(view, false);
    });
  }

  async function init() {
    try {
      await loadData();
    } catch (error) {
      $("#view-lab .lab-wrap").innerHTML = `<div class="panel"><div class="panel-body">数据加载失败：${esc(error.message)}</div></div>`;
      return;
    }
    const modelSelect = $("#labModel");
    modelSelect.innerHTML = ['<option value="auto">自动（验证集选中）</option>', ...MODELS.map((model) => `<option value="${model}">${MC[model]}</option>`)].join("");
    modelSelect.value = "auto";
    renderStatusStrip();
    renderLab();
    renderModels();
    renderAudience();
    renderBudget();
    renderMethod();
    attachEvents();
    const hash = location.hash.replace("#", "");
    showView(["lab", "models", "audience", "budget", "method"].includes(hash) ? hash : "lab", false);
  }

  init();
})();
