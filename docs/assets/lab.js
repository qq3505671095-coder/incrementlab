(() => {
  "use strict";

  const $ = (selector, root = document) => root.querySelector(selector);
  const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

  const MODELS = ["response", "t_learner", "x_learner"];
  const MC = { response: "响应模型", t_learner: "T-learner", x_learner: "X-learner", random: "随机投放" };
  const COLORS = { response: "#2d4868", t_learner: "#0d8a78", x_learner: "#bd8127", random: "#7f8c99" };
  const KS = [0.05, 0.10, 0.15, 0.20, 0.30, 0.50];
  const OUTCOME_CN = { visit: "访问", conversion: "转化" };
  const Z_ALPHA = { "0.05": 1.959963984540054, "0.10": 1.6448536269514722 };
  const Z_POWER = { "0.80": 0.8416212335729143, "0.90": 1.2815515655446004 };

  const state = {
    meta: null,
    experiment: null,
    visit: null,
    conversion: null,
    view: "review",
    outcome: "visit",
    k: 0.10,
    lens: "topk",
    userModel: null,
    band: null,
    validation: { outcome: null, baseline: "", mde: "", alpha: "0.05", power: "0.80", share: "0.50" },
    budget: { outcome: "visit", k: 10, cost: 0.5, value: 20, _lastOutcome: null },
    scenarios: [],
  };
  const SCENARIO_KEY = "incrementlab.scenarios.v1";

  function loadScenarios() {
    try {
      const raw = localStorage.getItem(SCENARIO_KEY);
      const parsed = raw ? JSON.parse(raw) : [];
      return Array.isArray(parsed) ? parsed.filter((item) => item && typeof item.id === "string") : [];
    } catch {
      return [];
    }
  }
  function saveScenarios() {
    try {
      localStorage.setItem(SCENARIO_KEY, JSON.stringify(state.scenarios));
    } catch {
      // Ignore storage quota errors.
    }
  }
  function currentScenarioSnapshot() {
    const res = dataFor(state.outcome);
    const model = activeModel(res);
    const row = policyRow(res, state.k, model) || {};
    const b = memoBudget();
    const vd = computeValidation();
    return {
      id: `sc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      label: `${outcomeLabel(state.outcome)} · top-${Math.round(state.k * 100)}% · ${MC[model]}`,
      savedAt: new Date().toISOString().slice(0, 16).replace("T", " "),
      outcome: state.outcome,
      k: state.k,
      lens: state.lens,
      userModel: state.userModel,
      model,
      band: state.band,
      uplift: row.uplift ?? null,
      ciLow: row.ci_low ?? null,
      ciHigh: row.ci_high ?? null,
      per100k: row.per100k ?? null,
      budget: { outcome: b.outcome, k: b.k, cost: b.cost, value: b.value, net: b.scenario.bestCalc?.net ?? null },
      validation: {
        baseline: state.validation.baseline,
        mde: state.validation.mde,
        alpha: state.validation.alpha,
        power: state.validation.power,
        share: state.validation.share,
        totalN: vd.error ? null : vd.totalN,
      },
    };
  }
  function buildShareHash(view = state.view) {
    const params = new URLSearchParams();
    params.set("outcome", state.outcome);
    params.set("k", String(state.k));
    params.set("lens", state.lens);
    if (state.band) params.set("band", String(state.band));
    if (state.userModel) params.set("model", state.userModel);
    if (state.validation.baseline) params.set("baseline", state.validation.baseline);
    if (state.validation.mde) params.set("mde", state.validation.mde);
    params.set("alpha", state.validation.alpha);
    params.set("power", state.validation.power);
    params.set("share", state.validation.share);
    params.set("bk", String(state.budget.k));
    params.set("bc", String(state.budget.cost));
    params.set("bv", String(state.budget.value));
    return `#${view}?${params.toString()}`;
  }
  function syncHash() {
    history.replaceState(null, "", buildShareHash(state.view));
  }
  function applyHashState() {
    const raw = location.hash.replace(/^#\/?/, "");
    const [viewPart, queryPart] = raw.split("?");
    let view = viewPart;
    if (view === "lab" || view === "models" || view === "audience") view = "review";
    if (!["review", "health", "budget", "method"].includes(view)) view = "review";
    state.userModel = null;
    state.band = null;
    if (queryPart) {
      const p = new URLSearchParams(queryPart);
      const outcome = p.get("outcome");
      if (outcome === "visit" || outcome === "conversion") {
        state.outcome = outcome;
        state.budget.outcome = outcome;
      }
      const k = Number(p.get("k"));
      if (KS.some((x) => Math.abs(x - k) < 1e-6)) state.k = KS.find((x) => Math.abs(x - k) < 1e-6);
      const selected = Number(p.get("band"));
      if (KS.includes(selected / 100)) state.band = selected;
      state.budget.k = Math.round(state.k * 100);
      ensureBudgetDefaults();
      ensureValidationDefaults(state.outcome);
      const lens = p.get("lens");
      if (lens === "topk" || lens === "auuc") state.lens = lens;
      const model = p.get("model");
      if (model && MODELS.includes(model)) state.userModel = model;
      const alpha = p.get("alpha");
      if (alpha === "0.05" || alpha === "0.10") state.validation.alpha = alpha;
      const power = p.get("power");
      if (power === "0.80" || power === "0.90") state.validation.power = power;
      const share = p.get("share");
      if (["0.50", "0.85", "0.15"].includes(share)) state.validation.share = share;
      const baseline = p.get("baseline");
      const mde = p.get("mde");
      if (baseline && Number(baseline) > 0 && Number(baseline) < 100) {
        state.validation.outcome = state.outcome;
        state.validation.baseline = baseline;
      }
      if (mde && Number(mde) > 0) {
        state.validation.outcome = state.outcome;
        state.validation.mde = mde;
      }
      const bk = Number(p.get("bk"));
      if (bk >= 2 && bk <= 50) state.budget.k = Math.round(bk);
      const bc = Number(p.get("bc"));
      const bv = Number(p.get("bv"));
      if (p.has("bc") && Number.isFinite(bc) && bc >= 0) {
        state.budget.cost = bc;
        state.budget._lastOutcome = state.budget.outcome;
      }
      if (p.has("bv") && Number.isFinite(bv) && bv >= 0) {
        state.budget.value = bv;
        state.budget._lastOutcome = state.budget.outcome;
      }
    }
    return view;
  }
  function renderScenarioBar() {
    const box = $("#scenarioBar");
    if (!box) return;
    const rows = state.scenarios
      .map(
        (sc) => `<tr>
          <td><button type="button" class="link-btn" data-load-scenario="${esc(sc.id)}"><b>${esc(sc.label)}</b></button><br><small>${esc(sc.savedAt)}</small></td>
          <td class="num">${pp(sc.uplift)}</td>
          <td class="num">${sc.ciLow != null ? `[${pp(sc.ciLow)}, ${pp(sc.ciHigh)}]` : "—"}</td>
          <td class="num">${sc.budget?.net != null ? signedInt(sc.budget.net) : "—"}</td>
          <td class="num">${sc.validation?.totalN != null ? fmtInt(sc.validation.totalN) : "—"}</td>
          <td><button type="button" class="ghost-btn mini-btn" data-del-scenario="${esc(sc.id)}">移除</button></td>
        </tr>`
      )
      .join("");
    box.innerHTML = `
      <div class="panel-head">
        <h2>评审场景对比（${state.scenarios.length}）</h2>
        <div class="scenario-actions">
          <button type="button" class="ghost-btn mini-btn" id="exportScenariosBtn">导出 JSON</button>
          <label class="ghost-btn mini-btn file-label">导入 JSON<input type="file" id="importScenariosInput" accept="application/json,.json" hidden></label>
          ${state.scenarios.length ? '<button type="button" class="ghost-btn mini-btn" id="clearScenariosBtn">清空</button>' : ""}
        </div>
      </div>
      ${state.scenarios.length
        ? `<div class="table-scroll"><table class="data-table"><thead><tr><th>场景（点击载入）</th><th class="num">观测增量</th><th class="num">95% CI</th><th class="num">情景净价值</th><th class="num">下轮样本量</th><th></th></tr></thead><tbody>${rows}</tbody></table></div>`
        : '<p class="note" style="margin:6px 0 0">点右上角「保存场景」把当前口径、容量、预算和验证设计存到本机，可并排对比或导出 JSON 分享。</p>'}`;
  }

  const esc = (value) =>
    String(value ?? "").replace(/[&<>"']/g, (char) => ({
      "&": "&amp;",
      "<": "&lt;",
      ">": "&gt;",
      '"': "&quot;",
      "'": "&#39;",
    })[char]);

  const fmtInt = (value) => {
    if (value === null || value === undefined || Number.isNaN(Number(value))) return "—";
    return Math.round(Number(value)).toLocaleString("en-US");
  };
  const fmtNum = (value, digits = 2) => {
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
    const number = Number(value);
    return `${number > 0 ? "+" : ""}${Math.round(number).toLocaleString("en-US")}`;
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
    if (x + rect.width > window.innerWidth - 8) x = event.clientX - rect.width - 14;
    if (y + rect.height > window.innerHeight - 8) y = event.clientY - rect.height - 14;
    tip.style.left = `${Math.max(6, x)}px`;
    tip.style.top = `${Math.max(6, y)}px`;
  }
  document.addEventListener("mouseover", (event) => {
    const node = event.target.closest?.("[data-tip]");
    if (!node || !tip) return;
    tip.innerHTML = node.getAttribute("data-tip");
    tip.classList.add("show");
    moveTip(event);
  });
  document.addEventListener("mousemove", (event) => {
    if (tip?.classList.contains("show")) moveTip(event);
  });
  document.addEventListener("mouseout", (event) => {
    if (event.target.closest?.("[data-tip]")) tip?.classList.remove("show");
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

  const dataFor = (outcome) => (outcome === "visit" ? state.visit : state.conversion);
  const outcomeLabel = (outcome) => OUTCOME_CN[outcome] || outcome;
  const lensLabel = (lens) =>
    lens === "topk"
      ? "默认：验证集 top 5–30% 平均观测增量"
      : "整体 AUUC（验证集）视角";

  function policyRow(res, k, model) {
    return (res.policy || []).find((row) => row.model === model && Math.abs(row.k - k) < 1e-7) || null;
  }
  function lensWinner(res, lens) {
    if (lens === "topk") return res.best_model;
    let winner = MODELS[0];
    let best = -Infinity;
    for (const model of MODELS) {
      const value = Number(res.auuc_valid?.[model] ?? -Infinity);
      if (value > best) {
        best = value;
        winner = model;
      }
    }
    return winner;
  }
  function activeModel(res) {
    return state.userModel && MODELS.includes(state.userModel) ? state.userModel : lensWinner(res, state.lens);
  }
  function auucValidPer100k(res, model) {
    return Math.round(((Number(res.auuc_valid?.[model] || 0) / Number(res.n.valid || 1)) * 100000) * 10) / 10;
  }
  function conflictText(res) {
    const topkWin = lensWinner(res, "topk");
    const auucWin = lensWinner(res, "auuc");
    const hasCi = Boolean(res.policy_ci?.diffs?.length);
    const diffAtK = hasCi
      ? res.policy_ci.diffs.find(
          (d) =>
            Math.abs(d.k - state.k) < 1e-7 &&
            ((d.model_a === topkWin && d.model_b === auucWin) || (d.model_a === auucWin && d.model_b === topkWin))
        )
      : null;
    if (topkWin === auucWin) {
      return `验证集的头部平均增量与整体 AUUC 都选出${MC[topkWin]}。${res.outcome === "conversion" ? "转化事件较少，需同时查看各段的区间与事件数。" : ""}`;
    }
    const base = `验证集头部平均增量选出 ${MC[topkWin]}，整体 AUUC 选出${MC[auucWin]}。`;
    if (!diffAtK) return base;
    return base + `测试集前 ${Math.round(state.k * 100)}% 中，${MC[diffAtK.model_a]} 减去${MC[diffAtK.model_b]} 为 ${pp(diffAtK.diff)}，配对 95% 区间 ${pp(diffAtK.ci_low)} 至 ${pp(diffAtK.ci_high)}。${diffAtK.crosses_zero ? "区间包含零，两者差异尚不明确。" : ""}`;
  }

  /* ---------- Coverage and average uplift ---------- */

  function qiniSVG(res, markerK, highlightModel = null) {
    const W = 720;
    const H = 320;
    const L = 58;
    const R = 24;
    const T = 20;
    const B = 44;
    const xs = res.qini.x_learner.frac;
    const series = MODELS.map((model) => ({ model, values: res.qini[model].per100k }));
    const peak = Math.max(...series.flatMap(item => item.values), Number(res.test_ate) * 100000);
    const tick = Math.max(1, Math.ceil(peak / 5 / (peak > 3000 ? 500 : 50))) * (peak > 3000 ? 500 : 50);
    const ymax = tick * 5;
    const x = (fraction) => L + fraction * (W - L - R);
    const y = (value) => T + (1 - value / ymax) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="qini-svg" role="img" aria-label="各覆盖比例下每十万人平均增量">`;
    for (let index = 0; index <= 5; index += 1) {
      const value = (ymax * index) / 5;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" class="grid-line"/>`;
      svg += `<text x="${L - 8}" y="${(y(value) + 3).toFixed(1)}" text-anchor="end" class="axis-text">${fmtInt(value)}</text>`;
    }
    for (let index = 0; index <= 4; index += 1) {
      const fraction = index / 4;
      svg += `<text x="${x(fraction).toFixed(1)}" y="${H - B + 17}" text-anchor="middle" class="axis-text">${Math.round(fraction * 100)}%</text>`;
    }
    const randomLine = Number(res.test_ate) * 100000;
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(randomLine).toFixed(1)}" y2="${y(randomLine).toFixed(1)}" stroke="${COLORS.random}" stroke-width="1.5" stroke-dasharray="5 5"/>`;
    svg += `<text x="${L + 5}" y="${(y(randomLine) - 6).toFixed(1)}" font-size="10.5" fill="${COLORS.random}">随机投放 ${fmtInt(randomLine)} / 10 万</text>`;
    series.forEach(({ model, values }) => {
      const points = xs
        .map((fraction, index) => `${index ? "L" : "M"} ${x(fraction).toFixed(1)} ${y(values[index]).toFixed(1)}`)
        .join(" ");
      const isHighlight = model === highlightModel;
      svg += `<path d="${points}" fill="none" stroke="${COLORS[model]}" stroke-width="${isHighlight ? 3.1 : 1.9}" opacity="${isHighlight ? 1 : 0.72}" stroke-linejoin="round"/>`;
      xs.forEach((fraction, index) => {
        const tipHtml = `<b>${MC[model]}</b> · top-${Math.round(fraction * 100)}%<br>每 10 万触达增量 ${fmtInt(values[index])}<br>折算观测 uplift ${fmtNum(values[index] / 1000, 2)}pp`;
        svg += `<circle cx="${x(fraction).toFixed(1)}" cy="${y(values[index]).toFixed(1)}" r="2.7" fill="${COLORS[model]}" stroke="#fff" stroke-width="0.8" data-tip="${esc(tipHtml)}"/>`;
      });
    });
    if (markerK !== null) {
      const xx = x(markerK);
      svg += `<line x1="${xx.toFixed(1)}" x2="${xx.toFixed(1)}" y1="${T}" y2="${H - B}" stroke="rgba(30,25,49,.45)" stroke-dasharray="3 4"/>`;
      svg += `<text x="${(xx + 5).toFixed(1)}" y="${T + 12}" font-size="10.5" fill="#16212c">top-${Math.round(markerK * 100)}%</text>`;
    }
    svg += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/><line x1="${L}" x2="${L}" y1="${T}" y2="${H - B}" class="axis-line"/>`;
    svg += `<text x="${(L + W - R) / 2}" y="${H - 6}" text-anchor="middle" class="axis-title">按预测得分从高到低累计的人群占比</text>`;
    svg += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 14 ${(T + H - B) / 2})">每 10 万触达增量（处理等价）</text></svg>`;
    return svg;
  }
  function qiniLegend() {
    return (
      MODELS.map((model) => `<span><i style="background:${COLORS[model]}"></i>${MC[model]}</span>`).join("") +
      `<span><i style="background:${COLORS.random}"></i>随机投放（全量 ATE）</span>`
    );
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
    for (let index = 0; index <= 4; index += 1) {
      const value = (maxY * index) / 4;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" class="grid-line"/>`;
      svg += `<text x="${L - 7}" y="${(y(value) + 3).toFixed(1)}" text-anchor="end" class="axis-text">${fmtNum(value * 100, 2)}pp</text>`;
    }
    const ate = Number(res.test_ate || 0);
    svg += `<line x1="${L}" x2="${W - R}" y1="${y(ate).toFixed(1)}" y2="${y(ate).toFixed(1)}" stroke="#2d4868" stroke-width="1.5" stroke-dasharray="5 5"/>`;
    svg += `<text x="${W - R}" y="${(y(ate) - 6).toFixed(1)}" text-anchor="end" font-size="10.5" fill="#2d4868">全量 ATE ${pp(ate)}</text>`;
    dec.forEach((row, index) => {
      const cx = L + index * bw + bw / 2;
      const barWidth = bw * 0.54;
      const tipHtml = `第 ${row.decile} 组（1 = 最高增量）<br>实验组 ${pct(row.treated_rate)} · 对照组 ${pct(row.control_rate)}<br>观测 uplift ${pp(row.uplift)} · 95% CI [${pp(row.ci_low)}, ${pp(row.ci_high)}]<br>${fmtInt(row.orders)} 人`;
      svg += `<rect x="${(cx - barWidth / 2).toFixed(1)}" y="${y(row.uplift).toFixed(1)}" width="${barWidth.toFixed(1)}" height="${(H - B - y(row.uplift)).toFixed(1)}" fill="${index === 0 ? "#bd8127" : index === dec.length - 1 ? "#b9c6d4" : "#4c6b8e"}" data-tip="${esc(tipHtml)}"/>`;
      if (row.ci_low !== null && row.ci_low !== undefined) {
        const lowY = y(Math.max(0, row.ci_low));
        const highY = y(row.ci_high);
        svg += `<line x1="${cx.toFixed(1)}" x2="${cx.toFixed(1)}" y1="${highY.toFixed(1)}" y2="${lowY.toFixed(1)}" stroke="#16212c" stroke-width="1" opacity=".55"/>`;
        svg += `<line x1="${(cx - 4).toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y1="${highY.toFixed(1)}" y2="${highY.toFixed(1)}" stroke="#16212c" stroke-width="1" opacity=".55"/>`;
        svg += `<line x1="${(cx - 4).toFixed(1)}" x2="${(cx + 4).toFixed(1)}" y1="${lowY.toFixed(1)}" y2="${lowY.toFixed(1)}" stroke="#16212c" stroke-width="1" opacity=".55"/>`;
      }
      svg += `<text x="${cx.toFixed(1)}" y="${H - B + 16}" text-anchor="middle" class="axis-text">D${row.decile}</text>`;
      svg += `<text x="${cx.toFixed(1)}" y="${(y(row.uplift) - 6).toFixed(1)}" text-anchor="middle" font-size="10.5" font-weight="700" fill="#16212c">${fmtNum(row.uplift * 100, 2)}</text>`;
    });
    svg += `<line x1="${L}" x2="${W - R}" y1="${H - B}" y2="${H - B}" class="axis-line"/></svg>`;
    return svg;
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
    for (let index = -2; index <= 2; index += 1) {
      const value = (maxValue * index) / 2;
      svg += `<line x1="${x(value).toFixed(1)}" x2="${x(value).toFixed(1)}" y1="${T - 4}" y2="${H - 20}" class="grid-line"/>`;
      svg += `<text x="${x(value).toFixed(1)}" y="${H - 6}" text-anchor="middle" class="axis-text">${fmtNum(value, 3)}</text>`;
    }
    svg += `<line x1="${center}" x2="${center}" y1="${T - 4}" y2="${H - 20}" stroke="rgba(30,25,49,.35)" stroke-dasharray="4 4"/>`;
    rows.forEach((row, index) => {
      const yy = y(index);
      const xv = x(row.smd);
      const left = Math.min(center, xv);
      const width = Math.abs(xv - center);
      svg += `<text x="${L - 8}" y="${yy + 4}" text-anchor="end" font-size="10.5" fill="#2b3947">${esc(row.feature)}</text>`;
      svg += `<rect x="${left.toFixed(1)}" y="${yy - 6}" width="${Math.max(1, width).toFixed(1)}" height="12" fill="${row.smd >= 0 ? "#2d4868" : "#0d8a78"}" opacity="0.78"/>`;
      svg += `<text x="${(row.smd >= 0 ? xv + 6 : xv - 6).toFixed(1)}" y="${yy + 4}" text-anchor="${row.smd >= 0 ? "start" : "end"}" font-size="10" fill="#5d6c7b">${fmtNum(row.smd, 4)}</text>`;
    });
    svg += "</svg>";
    return svg;
  }

  /* ---------- Review view ---------- */

  function renderStrategyList(res) {
    const lensWin = lensWinner(res, state.lens);
    const active = activeModel(res);
    $("#strategyRailNote").textContent = state.lens === "topk" ? "验证集前 5%–30% 均值" : "验证集 AUUC / 10 万";
    $("#strategyList").innerHTML = MODELS.map((model) => {
      const valid = res.policy_valid?.[model]?.avg_5_30;
      const row = policyRow(res, state.k, model);
      const tags = [];
      if (model === res.best_model) tags.push('<span class="tag best">默认口径选中</span>');
      if (state.lens === "auuc" && model === lensWin) tags.push('<span class="tag good">AUUC 胜出</span>');
      return `
        <button type="button" class="strategy-item ${model === active ? "selected" : ""}" data-model="${model}" aria-pressed="${model === active}">
          <span class="strategy-item-top"><b>${MC[model]}</b>${tags.join("")}</span>
          <span class="strategy-item-main"><b>${state.lens === "auuc" ? fmtNum(auucValidPer100k(res, model), 1) : pp(valid)}</b><span>${state.lens === "auuc" ? "验证 AUUC / 10 万" : "验证集平均增量"}</span></span>
          <span class="strategy-item-sub"><span>测试 top-${Math.round(state.k * 100)}% ${pp(row?.uplift)}</span><span>每 10 万 ${fmtInt(row?.per100k)}</span></span>
        </button>`;
    }).join("");
    $("#strategyNote").textContent = "默认按验证集前 5%、10%、15%、20%、30% 的平均增量选模。测试集只用于复核。";
  }

  /* Disjoint rank bands. Cumulative rate differences cannot be subtracted
     to estimate the outcome of newly included users. */
  function selectedBand(res, model) {
    const bands = res.capacity.bands[model];
    const current = Math.round(state.k * 100);
    return bands.find(b => b.to_pct === state.band) ||
      bands.find(b => b.from_pct === current) || bands.at(-1);
  }

  function bandFindings(res, model) {
    const band = selectedBand(res, model);
    const { cost, value } = state.budget;
    const threshold = value > 0 ? cost / value : null;
    const net = band.uplift == null ? null : band.n * (band.uplift * value - cost);
    const label = `${band.from_pct}%–${band.to_pct}%`;
    const digits = res.outcome === "conversion" ? 3 : 2;
    const assessment = band.uplift == null ? "处理或对照组样本不足"
      : threshold === null ? "结果价值为零，无法推算所需提升"
      : band.ci_low > threshold ? "区间下限高于成本门槛"
      : band.ci_high < threshold ? "区间上限低于成本门槛"
      : "区间覆盖成本门槛，仍需复测";
    return { band, threshold, net, label, digits, assessment };
  }

  function renderBands(res, model) {
    const { band, threshold, net, label, digits, assessment } = bandFindings(res, model);
    const bands = res.capacity.bands[model];
    const pctK = Math.round(100 * state.k);
    const values = bands.flatMap(b => [b.ci_low, b.ci_high]).filter(Number.isFinite);
    const low = Math.min(0, ...values);
    const high = Math.max(0.0001, ...values);
    const pad = (high - low) * 0.06;
    const x = v => (100 * (v - low + pad) / (high - low + 2 * pad)).toFixed(3) + "%";
    const inScale = threshold != null && threshold >= low - pad && threshold <= high + pad;
    const active = band.from_pct === pctK ? "下一档新增人群" :
      band.to_pct <= pctK ? "已覆盖人群中的一段" : "当前覆盖外的一段";
    const rows = bands.map(b => {
      const title = `${b.from_pct}%–${b.to_pct}%`;
      const ci = b.uplift == null ? "样本不足" : `${pp(b.ci_low, digits)} 至 ${pp(b.ci_high, digits)}`;
      return `<button type="button" class="band-row" data-band-to="${b.to_pct}" aria-pressed="${b === band}"
        aria-label="${title} 排名段，观测增量 ${pp(b.uplift, digits)}，95% 区间 ${ci}" title="${title}，${fmtInt(b.n)} 人，${ci}">
        <span>${title}</span>
        <span class="band-plot" aria-hidden="true">
          <i class="band-zero" style="left:${x(0)}"></i>
          ${inScale ? `<i class="band-limit" style="left:${x(threshold)}"></i>` : ""}
          ${b.uplift == null ? "" : `<i class="band-ci" style="left:${x(b.ci_low)};right:calc(100% - ${x(b.ci_high)})"></i>
          <i class="band-point" style="left:${x(b.uplift)}"></i>`}
        </span><b>${pp(b.uplift, digits)}</b>
      </button>`;
    }).join("");
    const thresholdLabel = threshold == null ? "无法计算" : pp(threshold, digits);
    const value = state.budget.value;
    const cost = state.budget.cost;
    $("#expansionPanel").innerHTML = `
      <div class="panel-head">
        <h2>扩大覆盖后，新增人群表现如何？</h2>
        <button type="button" class="link-btn" data-bands-csv>导出分段 CSV</button>
      </div>
      <div class="band-layout">
        <div>
          <div class="band-caption"><span>得分排名</span><span>${inScale ? "虚线为成本门槛" : "各段独立计算"}</span><span>${outcomeLabel(res.outcome)}率差</span></div>
          <div class="band-chart">${rows}</div>
          <p class="band-foot">点为处理组与对照组之差，横线为逐段 95% 区间。选择一行查看两组计数。</p>
        </div>
        <div class="band-reading" aria-live="polite">
          <h3>${label} <span>${active}，${fmtInt(band.n)} 人</span></h3>
          <p class="band-headline">${pp(band.uplift,digits)} <span>95% 区间 ${pp(band.ci_low,digits)} 至 ${pp(band.ci_high,digits)}</span></p>
          <dl>
            <div><dt>处理组</dt><dd>${fmtInt(band.treated_events)} / ${fmtInt(band.treated_n)}　${band.treated_n ? pct(band.treated_events / band.treated_n, digits) : "—"}</dd></div>
            <div><dt>对照组</dt><dd>${fmtInt(band.control_events)} / ${fmtInt(band.control_n)}　${band.control_n ? pct(band.control_events / band.control_n, digits) : "—"}</dd></div>
          </dl>
          <p class="band-assumption">按每次触达 ${fmtNum(cost)} 元、每次${outcomeLabel(res.outcome)} ${fmtNum(value)} 元估算，本段情景净价值 <b>${signedInt(net)} 元</b>。</p>
          <b class="band-result">${assessment}${threshold == null ? "" : "（" + thresholdLabel + "）"}</b>
          <div class="band-actions"><button type="button" class="link-btn" data-band-budget>调整成本与价值</button>
          ${pctK !== band.to_pct ? `<button type="button" class="link-btn" data-band-use="${band.to_pct}">查看前 ${band.to_pct}% 整组</button>` : ""}</div>
        </div>
      </div>
      <details class="band-method"><summary>统计方法与限制</summary>
        <p>${esc(state.meta.method.marginal)} 分段与整组的处理占比可能不同，不能直接相减。图中数值的单位 pp 为百分点。成本门槛等于单次触达成本除以单次结果价值，所有金额仅作情景演算。测试结果未计入重新训练的波动，需独立复测。</p>
      </details>`;
  }

  function exportBands() {
    const res = dataFor(state.outcome);
    const { cost, value } = state.budget;
    const head = ["结果", "策略", "排名起点(%)", "排名终点(%)", "新增人数", "处理组人数", "处理组事件",
      "对照组人数", "对照组事件", "增量(pp)", "95%下限(pp)", "95%上限(pp)", "假设触达成本(元)",
      "假设结果价值(元)", "情景净价值(元)", "区间方法"];
    const points = n => n == null ? "" : (n * 100).toFixed(6);
    const body = MODELS.flatMap(m => res.capacity.bands[m].map(b => [
      outcomeLabel(res.outcome), MC[m], b.from_pct, b.to_pct, b.n, b.treated_n, b.treated_events, b.control_n, b.control_events,
      points(b.uplift), points(b.ci_low), points(b.ci_high), cost, value,
      b.uplift == null ? "" : (b.n * (b.uplift * value - cost)).toFixed(2), res.capacity.interval,
    ]));
    downloadFile(`incrementlab_bands_${state.outcome}.csv`, "\ufeff" + [head, ...body].map(r => r.join(",")).join("\r\n"), "text/csv;charset=utf-8");
  }

  function renderEvidence(res, model) {
    const row = policyRow(res, state.k, model);
    const randomRow = policyRow(res, state.k, "random");
    const multiple = row && randomRow && randomRow.uplift ? row.uplift / randomRow.uplift : null;
    const badges = [];
    if (model === res.best_model) badges.push('<span class="tag best">默认口径选中</span>');
    if (state.lens === "auuc" && model === lensWinner(res, "auuc")) badges.push('<span class="tag good">AUUC 视角胜出</span>');
    if (state.userModel) badges.push('<span class="tag warn">手动查看</span>');
    $("#evidenceHead").innerHTML = `
      <div>
        <h2>${MC[model]} ${badges.join("")}</h2>
        <span class="subtle">${res.outcome}（${outcomeLabel(res.outcome)}），top-${Math.round(state.k * 100)}%，${lensLabel(state.lens)}</span>
      </div>
      ${state.userModel ? '<button type="button" class="ghost-btn" data-reset-model>恢复口径默认</button>' : ""}`;
    const ciShort = row?.ci_low != null ? `95% CI [${pp(row.ci_low)}, ${pp(row.ci_high)}]` : "未含 CI";
    const relTag = row?.rel_ci_width != null ? ` · 相对宽度 ${fmtNum(row.rel_ci_width * 100, 0)}%` : "";
    $("#evidenceReadouts").innerHTML = `
      <div class="readout-cell"><b>${fmtInt(row?.n_target)}</b><span>本次目标人数</span><small>测试集 ${fmtInt(res.n.test)} × ${Math.round(state.k * 100)}%</small></div>
      <div class="readout-cell highlight"><b>${pp(row?.uplift)}</b><span>观测${outcomeLabel(res.outcome)}增量</span><small>${ciShort}${relTag}</small></div>
      <div class="readout-cell"><b>${fmtInt(row?.per100k)}</b><span>每 10 万触达增量（处理等价）</span><small>随机 ${pp(randomRow?.uplift)}${multiple ? `，${fmtNum(multiple, 1)}×` : ""}</small></div>
      <div class="readout-cell"><b>${fmtInt(row?.incremental_outcomes)}</b><span>整组增量${outcomeLabel(res.outcome)}（估算）</span><small>按整组进入处理分配估算</small></div>`;
    const note = $("#conflictNote");
    note.className = lensWinner(res, "topk") === lensWinner(res, "auuc") ? "callout alt" : "callout";
    note.textContent = conflictText(res);
    $("#reviewQini").innerHTML = qiniSVG(res, state.k, model);
    $("#reviewQiniLegend").innerHTML = qiniLegend();
    $("#qiniNote").textContent = `每 10 万人增量，当前为 ${MC[model]}`;

    const tableBody = KS.map((k) => {
      const rows = MODELS.map((candidate) => ({ model: candidate, row: policyRow(res, k, candidate) }));
      const bestValue = Math.max(...rows.filter((entry) => entry.row).map((entry) => entry.row.uplift));
      const bestAtK = rows.find((entry) => entry.row && Math.abs(entry.row.uplift - bestValue) < 1e-12)?.model;
      const random = policyRow(res, k, "random");
      const cell = (entry) => {
        const ci = entry.row?.ci_low != null ? `<br><small class="ci-sub">[${pp(entry.row.ci_low, 2)}, ${pp(entry.row.ci_high, 2)}]</small>` : "";
        return `<td class="num ${entry.model === bestAtK ? "best" : ""}">${entry.model === model ? `<b>${pp(entry.row?.uplift)}</b>` : pp(entry.row?.uplift)}${ci}</td>`;
      };
      return `<tr class="${Math.abs(k - state.k) < 1e-9 ? "selected" : ""}">
        <td><b>top-${Math.round(k * 100)}%</b></td>
        <td class="num">${fmtInt(rows[0]?.row?.n_target)}</td>
        ${rows.map(cell).join("")}
        <td class="num">${pp(random?.uplift)}</td>
        <td>${bestAtK ? MC[bestAtK] : "—"}</td>
      </tr>`;
    }).join("");
    $("#reviewPolicyTable").innerHTML = `
      <table class="data-table">
        <thead><tr><th>容量</th><th class="num">目标人数</th>${MODELS.map((candidate) => `<th class="num">${candidate === model ? "▸ " : ""}${MC[candidate]}</th>`).join("")}<th class="num">随机投放</th><th>该容量最高</th></tr></thead>
        <tbody>${tableBody}</tbody>
      </table>
      <p class="note">${res.policy_ci ? `95% CI 为测试集固定排序配对 bootstrap（Poisson(1)，B=${res.policy_ci.n_boot}），衡量给定模型得分下的测试抽样误差，不含重训方差。` : "观测增量为测试集点估计。"}</p>`;
    renderBands(res, model);
    renderModelDiffPanel(res);
  }

  function renderModelDiffPanel(res) {
    const panel = $("#modelDiffPanel");
    if (!panel) return;
    const diffs = res.policy_ci?.diffs || [];
    if (!diffs.length) {
      panel.innerHTML = `<div class="panel-head"><h2>模型配对差值 95% CI</h2><span>尚未生成 bootstrap 结果</span></div><p class="note">运行 <code>py -3 -m incrementlab.uplift --outcome ${esc(res.outcome)}</code> 后显示。</p>`;
      return;
    }
    const atK = diffs.filter((d) => Math.abs(d.k - state.k) < 1e-7);
    const W = 560;
    const rowH = 38;
    const T = 26;
    const L = 190;
    const R = 82;
    const H = T + atK.length * rowH + 22;
    const vals = atK.flatMap((d) => [d.ci_low, d.ci_high, 0]);
    const pad = Math.max(0.001, (Math.max(...vals) - Math.min(...vals)) * 0.12);
    const lo = Math.min(...vals) - pad;
    const hi = Math.max(...vals) + pad;
    const x = (v) => L + ((v - lo) / (hi - lo || 1)) * (W - L - R);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="diff-forest" role="img" aria-label="模型配对差值置信区间">`;
    for (let i = 0; i <= 4; i++) {
      const v = lo + ((hi - lo) * i) / 4;
      svg += `<line x1="${x(v).toFixed(1)}" x2="${x(v).toFixed(1)}" y1="${T - 6}" y2="${H - 20}" class="grid-line"/>`;
      svg += `<text x="${x(v).toFixed(1)}" y="${H - 5}" text-anchor="middle" class="axis-text">${pp(v, 2)}</text>`;
    }
    svg += `<line x1="${x(0).toFixed(1)}" x2="${x(0).toFixed(1)}" y1="${T - 6}" y2="${H - 20}" stroke="#bd8127" stroke-dasharray="3 4"/>`;
    atK.forEach((d, idx) => {
      const yy = T + idx * rowH + 17;
      const color = d.crosses_zero ? "#677787" : d.diff > 0 ? "#0d8a78" : "#b24a3f";
      const label = `${MC[d.model_a]} − ${MC[d.model_b]}`;
      svg += `<text x="${L - 10}" y="${yy + 4}" text-anchor="end" font-size="11.5" fill="#16212c">${esc(label)}</text>`;
      svg += `<line x1="${x(d.ci_low).toFixed(1)}" x2="${x(d.ci_high).toFixed(1)}" y1="${yy}" y2="${yy}" stroke="${color}" stroke-width="3.2" stroke-linecap="round"/>`;
      svg += `<circle cx="${x(d.diff).toFixed(1)}" cy="${yy}" r="4.5" fill="${color}" stroke="#fff" stroke-width="1.2"/>`;
      svg += `<text x="${W - R + 8}" y="${yy + 4}" font-size="11" font-weight="650" fill="${color}">${d.diff > 0 ? "+" : ""}${pp(d.diff, 2)}</text>`;
    });
    svg += `<text x="${(L + W - R) / 2}" y="14" text-anchor="middle" font-size="10.5" fill="#5d6c7b">top-${Math.round(state.k * 100)}% 配对 bootstrap 95% CI（B=${res.policy_ci.n_boot}）</text></svg>`;
    const rows = atK
      .map(
        (d) => `<tr>
          <td><b>${esc(MC[d.model_a])} − ${esc(MC[d.model_b])}</b></td>
          <td class="num">${d.diff > 0 ? "+" : ""}${pp(d.diff, 2)}</td>
          <td class="num">[${pp(d.ci_low, 2)}, ${pp(d.ci_high, 2)}]</td>
          <td class="num">${fmtNum(d.prob_positive * 100, 1)}%</td>
          <td><span class="tag ${d.crosses_zero ? "warn" : "good"}">${d.crosses_zero ? "CI 跨 0" : "CI 不跨 0"}</span></td>
        </tr>`
      )
      .join("");
    panel.innerHTML = `
      <div class="panel-head"><h2>模型配对差值 95% CI（top-${Math.round(state.k * 100)}%）</h2><span>固定排序配对 bootstrap · B=${res.policy_ci.n_boot}</span></div>
      <div class="evidence-grid diff-grid">
        <div class="chart-scroll">${svg}</div>
        <div class="table-scroll"><table class="data-table"><thead><tr><th>模型对比</th><th class="num">差值</th><th class="num">95% CI</th><th class="num">P(差值&gt;0)</th><th>判定</th></tr></thead><tbody>${rows}</tbody></table></div>
      </div>
      <p class="note">${esc(res.policy_ci.method)}。该区间反映给定已训练模型得分下的测试集抽样不确定性，不含重训随机性；${res.outcome === "conversion" ? "conversion 为稀疏事件，即使绝对 CI 窄，相对 CI 宽度仍显著大于 visit。" : "仍建议独立线上实验复测。"}</p>`;
  }

  function decileTable(res) {
    return `<table class="data-table">
      <thead><tr><th>十分位</th><th class="num">人数</th><th class="num">实验组</th><th class="num">对照组</th><th class="num">观测 uplift</th><th class="num">95% CI</th></tr></thead>
      <tbody>${(res.deciles || [])
        .map(
          (row) => `<tr><td>D${row.decile}</td><td class="num">${fmtInt(row.orders)}</td><td class="num">${pct(row.treated_rate)}</td><td class="num">${pct(row.control_rate)}</td><td class="num"><b>${pp(row.uplift)}</b></td><td class="num">[${pp(row.ci_low)}, ${pp(row.ci_high)}]</td></tr>`
        )
        .join("")}</tbody>
    </table>`;
  }

  function segmentRow(row, kind) {
    return `<tr>
      <td><b>${esc(row.feature)}</b> ∈ [${fmtNum(row.low, 2)}, ${fmtNum(row.high, 2)}] <span class="tag">Q${row.bin}</span></td>
      <td class="num">${fmtInt(row.n)}</td>
      <td class="num">${pct(row.treated_rate)}</td>
      <td class="num">${pct(row.control_rate)}</td>
      <td class="num"><b>${pp(row.uplift)}</b></td>
      <td class="num">[${pp(row.ci_low)}, ${pp(row.ci_high)}]</td>
      <td><span class="tag ${kind === "top" ? "good" : "warn"}">${kind === "top" ? "高增量候选" : "低增量候选"}</span></td>
    </tr>`;
  }

  function segmentsTable(res) {
    const top = (res.segments_top || []).slice(0, 8);
    const bottom = (res.segments_bottom || []).slice(0, 5);
    return `<table class="data-table">
      <thead><tr><th>特征区间</th><th class="num">样本数</th><th class="num">实验组</th><th class="num">对照组</th><th class="num">观测 uplift</th><th class="num">95% CI</th><th></th></tr></thead>
      <tbody>${top.map((row) => segmentRow(row, "top")).join("")}${bottom.map((row) => segmentRow(row, "bottom")).join("")}</tbody>
    </table>`;
  }

  function renderAudience(res) {
    const dec = res.deciles || [];
    const d1 = dec[0];
    const d10 = dec[dec.length - 1];
    $("#audienceContent").innerHTML = `
      <div class="audience-body">
        <p class="note" style="margin-top:10px">在实验组 / 对照组内分别按预测 uplift 排序后合成十分位，确保每组都有处理与对照样本。最高组 ${pp(d1?.uplift)}，最低组 ${pp(d10?.uplift)}；误差线为 95% CI。${res.outcome === "visit" ? "D10 的 CI 包含 0，当前数据没有统计上显著为负的“沉睡者”群体。" : "conversion 为稀疏事件，尾部置信区间噪声更大。"}</p>
        <div class="audience-grid">
          <div><h3>Uplift 十分位</h3><div class="chart-scroll">${decileSVG(res)}</div></div>
          <div><h3>十分位明细</h3><div class="table-scroll">${decileTable(res)}</div></div>
        </div>
        <h3 style="margin-top:14px">匿名特征区间候选</h3>
        <div class="table-scroll">${segmentsTable(res)}</div>
        <p class="note">十分位和特征区间是测试集内探索性证据，不是新数据外验证；f0–f11 是匿名数值，不能翻译成年龄、消费力等业务标签，只能作为下一轮实验假设。</p>
      </div>`;
  }

  /* ---------- Next validation design ---------- */

  function ensureValidationDefaults(outcome) {
    const ate = state.experiment.ate.test[outcome];
    if (state.validation.outcome !== outcome) {
      state.validation.outcome = outcome;
      state.validation.baseline = (Number(ate.control_rate) * 100).toFixed(2);
      state.validation.mde = (Number(ate.ate) * 100).toFixed(2);
    }
  }

  function computeValidation() {
    const validation = state.validation;
    const baselinePct = Number(validation.baseline);
    const mdePp = Number(validation.mde);
    const alpha = Number(validation.alpha);
    const power = Number(validation.power);
    const share = Number(validation.share);
    if (!(baselinePct > 0 && baselinePct < 100)) return { error: "基线结果率需在 0–100% 之间。" };
    if (!(mdePp > 0)) return { error: "MDE 需大于 0。" };
    if (baselinePct + mdePp >= 100) return { error: "基线率 + MDE 需小于 100%。" };
    const zAlpha = Z_ALPHA[String(alpha)] || Z_ALPHA[validation.alpha];
    const zPower = Z_POWER[String(power)] || Z_POWER[validation.power];
    if (!zAlpha || !zPower) return { error: "α 或功效取值不支持。" };
    if (!(share > 0 && share < 1)) return { error: "处理占比需在 0–1 之间。" };
    const baseline = baselinePct / 100;
    const mde = mdePp / 100;
    const treated = baseline + mde;
    const variance = (treated * (1 - treated)) / share + (baseline * (1 - baseline)) / (1 - share);
    const totalN = Math.ceil(((zAlpha + zPower) ** 2 * variance) / (mde ** 2));
    return {
      baselinePct,
      mdePp,
      alpha,
      power,
      share,
      baseline,
      mde,
      treated,
      totalN,
      treatmentN: Math.ceil(totalN * share),
      controlN: Math.ceil(totalN * (1 - share)),
    };
  }

  function updateValidationOutput() {
    if (!$("#vdCards")) return;
    const calc = computeValidation();
    const errorNode = $("#vdError");
    const noteNode = $("#vdNote");
    if (calc.error) {
      $("#vdCards").innerHTML = `<div class="calc-card"><b>—</b><span>总样本</span></div><div class="calc-card"><b>—</b><span>处理组</span></div><div class="calc-card"><b>—</b><span>对照组</span></div>`;
      errorNode.textContent = calc.error;
      noteNode.textContent = "";
      return;
    }
    errorNode.textContent = "";
    $("#vdCards").innerHTML = `
      <div class="calc-card"><b>${fmtInt(calc.totalN)}</b><span>所需总样本</span></div>
      <div class="calc-card"><b>${fmtInt(calc.treatmentN)}</b><span>处理组，${pct(calc.share, 0)}</span></div>
      <div class="calc-card"><b>${fmtInt(calc.controlN)}</b><span>对照组，${pct(1 - calc.share, 0)}</span></div>`;
    const res = dataFor(state.outcome);
    const scale = calc.totalN <= res.n.test ? "可由 Criteo 测试集量级覆盖" : `约为 Criteo 测试集规模的 ${fmtNum(calc.totalN / res.n.test, 1)} 倍`;
    noteNode.textContent =
      `二比例正态近似（双侧）：N = (z₁₋α/₂ + z₁₋β)² × [p₁(1−p₁)/r + p₀(1−p₀)/(1−r)] / δ²。` +
      `基线 ${fmtNum(calc.baselinePct, 2)}% → ${fmtNum(calc.treated * 100, 2)}%（MDE ${fmtNum(calc.mdePp, 2)}pp），处理占比 ${pct(calc.share, 0)}，α=${fmtNum(calc.alpha, 2)}，功效 ${pct(calc.power, 0)}。` +
      `对照组 ${fmtInt(calc.controlN)} 人即相当于 ${pct(1 - calc.share, 0)} 的随机 holdout；若实际只能留 10% holdout，请把处理占比改为 90% 重新估算。` +
      `相对 Criteo 测试集 ${fmtInt(res.n.test)} 人：${scale}。该计算是下一轮设计参考，不是当前测试集的推断。`;
  }

  function renderValidationPanel() {
    ensureValidationDefaults(state.outcome);
    const validation = state.validation;
    $("#validationPanel").innerHTML = `
      <div class="panel-head"><h2>下一轮验证设计</h2><span>二比例检验，设计参考</span></div>
      <div class="validation-grid">
        <div class="validation-form">
          <label>基线结果率（%）<input id="vdBaseline" type="number" min="0.01" max="99.99" step="0.01" value="${esc(validation.baseline)}"></label>
          <label>最小可检测提升 MDE（pp）<input id="vdMde" type="number" min="0.01" step="0.01" value="${esc(validation.mde)}"></label>
          <label>显著性 α（双侧）
            <select id="vdAlpha">
              <option value="0.05" ${validation.alpha === "0.05" ? "selected" : ""}>0.05</option>
              <option value="0.10" ${validation.alpha === "0.10" ? "selected" : ""}>0.10</option>
            </select>
          </label>
          <label>功效 power
            <select id="vdPower">
              <option value="0.80" ${validation.power === "0.80" ? "selected" : ""}>80%</option>
              <option value="0.90" ${validation.power === "0.90" ? "selected" : ""}>90%</option>
            </select>
          </label>
          <label>处理占比
            <select id="vdShare">
              <option value="0.50" ${validation.share === "0.50" ? "selected" : ""}>50% 处理 / 50% 对照</option>
              <option value="0.85" ${validation.share === "0.85" ? "selected" : ""}>85% 处理 / 15% 对照</option>
              <option value="0.15" ${validation.share === "0.15" ? "selected" : ""}>15% 处理 / 85% 对照</option>
            </select>
          </label>
        </div>
        <div class="validation-output">
          <div class="calc-cards" id="vdCards"></div>
          <p class="formula-note" id="vdNote"></p>
          <p class="form-error" id="vdError"></p>
        </div>
      </div>`;
    $("#validationPanel").dataset.outcome = state.outcome;
    updateValidationOutput();
  }

  function renderReview() {
    ensureBudgetDefaults();
    const res = dataFor(state.outcome);
    if (state.userModel && !MODELS.includes(state.userModel)) state.userModel = null;
    $$("#reviewOutcomeToggle button").forEach((button) => button.classList.toggle("active", button.dataset.outcome === state.outcome));
    $$("#lensToggle button").forEach((button) => button.classList.toggle("active", button.dataset.lens === state.lens));
    $("#reviewKValue").textContent = `top-${Math.round(state.k * 100)}%`;
    $$("#reviewCapacityButtons button").forEach((button) => button.classList.toggle("active", Math.abs(Number(button.dataset.k) - state.k) < 1e-9));
    renderStrategyList(res);
    renderEvidence(res, activeModel(res));
    renderScenarioBar();
    renderAudience(res);
    ensureValidationDefaults(state.outcome);
    if ($("#validationPanel").dataset.outcome !== state.outcome || $("#vdBaseline")?.value !== state.validation.baseline || $("#vdMde")?.value !== state.validation.mde) renderValidationPanel();
  }

  /* ---------- Health view ---------- */

  function renderHealth() {
    const experiment = state.experiment;
    const visit = experiment.ate.test.visit;
    const conversion = experiment.ate.test.conversion;
    $("#healthAte").innerHTML = `
      <div class="health-card">
        <span class="kicker">主结果：visit</span>
        <b>${pp(visit.ate)}</b>
        <span>处理分配组 ${pct(visit.treated_rate)} 对对照组 ${pct(visit.control_rate)}，相对 ${pct(visit.relative_lift, 1)}<br>95% CI [${pp(visit.ci_low)}, ${pp(visit.ci_high)}]</span>
      </div>
      <div class="health-card">
        <span class="kicker">次要结果：conversion（稀疏）</span>
        <b>${pp(conversion.ate, 3)}</b>
        <span>处理分配组 ${pct(conversion.treated_rate, 2)} 对对照组 ${pct(conversion.control_rate, 2)}，95% CI [${pp(conversion.ci_low, 3)}, ${pp(conversion.ci_high, 3)}]<br>绝对 CI 略窄于 visit，但正例稀疏、相对不确定性更大</span>
      </div>
      <div class="health-card">
        <span class="kicker">随机分组体检</span>
        <b>|SMD| ${fmtNum(experiment.max_abs_smd, 3)}</b>
        <span>${fmtInt(experiment.n_total)} 实验单元，12 个匿名特征，85% / 15% 处理分配，经验阈值 0.1<br>可观测特征未见明显失衡；不等于自动排除所有实现错误</span>
      </div>`;
    $("#balanceSummary").textContent = `|SMD| 最大 ${fmtNum(experiment.max_abs_smd, 4)}，12 个匿名特征`;
    $("#balanceChart").innerHTML = balanceSVG();
    $("#balanceNote").textContent =
      "SMD = (处理组均值 − 对照组均值) / 合并标准差。处理分配（treatment）是随机分配状态；实际曝光（exposure）只记录是否看到广告，不能替代处理分配。";

    const splitRows = ["train", "valid", "test"]
      .map((name) => {
        const split = experiment.by_split[name];
        const total = Number(split.treated_n || 0) + Number(split.control_n || 0);
        const label = { train: "训练", valid: "验证", test: "测试" }[name];
        return `<tr><td><b>${label}</b></td><td class="num">${fmtInt(total)}</td><td class="num">${fmtInt(split.treated_n)}</td><td class="num">${fmtInt(split.control_n)}</td><td class="num">${pct(split.treated_share, 1)}</td><td class="num">${pct(split.treated_visit_rate)} / ${pct(split.control_visit_rate)}</td></tr>`;
      })
      .join("");
    $("#healthSplit").innerHTML = `
      <div class="panel-head"><h2>切分与样本量</h2><span>固定种子 42，70 / 15 / 15</span></div>
      <div class="table-scroll">
        <table class="data-table">
          <thead><tr><th>切分</th><th class="num">总单元</th><th class="num">处理</th><th class="num">对照</th><th class="num">处理占比</th><th class="num">visit 处理/对照</th></tr></thead>
          <tbody>${splitRows}</tbody>
        </table>
      </div>`;
    $("#healthDefs").innerHTML = `
      <div class="panel-head"><h2>读法清单</h2><span>先口径，后结论</span></div>
      <ul class="kv-list">
        <li><span>主 estimand</span><b>处理分配效应</b></li>
        <li><span>随机切分</span><b>70 / 15 / 15</b></li>
        <li><span>默认选模口径</span><b>验证集 top 5–30% 均值</b></li>
        <li><span>测试集用途</span><b>最终报告一次</b></li>
        <li><span>实际曝光（exposure）</span><b>仅描述，不替代 treatment</b></li>
      </ul>
      <p class="note">${esc(state.meta.method.selection)}</p>`;
  }

  /* ---------- Budget view ---------- */

  function curvePoint(res, model, percent) {
    return res.capacity.curves[model][Math.round(percent) - 2];
  }

  function budgetDefaults(outcome) {
    return outcome === "visit" ? { cost: 0.5, value: 20 } : { cost: 0.5, value: 800 };
  }

  function budgetScenario(outcome, kFraction, cost, value) {
    const res = dataFor(outcome);
    const nTest = Number(res.n.test);
    const model = activeModel(res);
    const best = curvePoint(res, model, kFraction * 100);
    const response = curvePoint(res, "response", kFraction * 100);
    const nTarget = best?.n_target ?? kFraction * nTest;
    const ate = Number(res.test_ate || 0);
    const calc = (per100k) => {
      const inc = (per100k * nTarget) / 100000;
      const valueTotal = inc * value;
      const costTotal = nTarget * cost;
      return { inc, value: valueTotal, cost: costTotal, net: valueTotal - costTotal };
    };
    return {
      res,
      model,
      nTest,
      nTarget,
      best,
      response,
      bestCalc: best ? calc(best.per100k) : null,
      responseCalc: response ? calc(response.per100k) : null,
      randomCalc: { inc: ate * nTarget, value: ate * nTarget * value, cost: nTarget * cost, net: ate * nTarget * value - nTarget * cost },
    };
  }

  function budgetChartSVG(scenario, budget) {
    const res = scenario.res;
    const W = 700;
    const H = 280;
    const L = 66;
    const R = 20;
    const T = 18;
    const B = 40;
    const xs = [];
    const bestLine = [];
    const responseLine = [];
    const randomLine = [];
    const nTest = scenario.nTest;
    for (let kk = 2; kk <= 50; kk += 1) {
      const fraction = kk / 100;
      const bestAt = curvePoint(res, scenario.model, kk);
      const responseAt = curvePoint(res, "response", kk);
      if (!bestAt || !responseAt) continue;
      const nt = bestAt.n_target ?? fraction * nTest;
      xs.push(kk);
      bestLine.push(((bestAt.per100k * nt) / 100000) * budget.value - nt * budget.cost);
      responseLine.push(((responseAt.per100k * nt) / 100000) * budget.value - nt * budget.cost);
      randomLine.push(Number(res.test_ate || 0) * nt * budget.value - nt * budget.cost);
    }
    const all = [...bestLine, ...responseLine, ...randomLine];
    const ymax = Math.max(1, ...all) * 1.12;
    const ymin = Math.min(0, ...all) * 1.15;
    const x = (value) => L + ((value - 2) / 48) * (W - L - R);
    const y = (value) => T + (1 - (value - ymin) / Math.max(1, ymax - ymin)) * (H - T - B);
    let svg = `<svg viewBox="0 0 ${W} ${H}" class="sim-svg" role="img" aria-label="情景净价值 vs 可触达比例">`;
    for (let index = 0; index <= 4; index += 1) {
      const value = ymin + ((ymax - ymin) * index) / 4;
      svg += `<line x1="${L}" x2="${W - R}" y1="${y(value).toFixed(1)}" y2="${y(value).toFixed(1)}" class="grid-line"/>`;
      svg += `<text x="${L - 7}" y="${(y(value) + 3).toFixed(1)}" text-anchor="end" class="axis-text">${Math.abs(value) < 1000 ? fmtNum(value, ymax - ymin < 10 ? 2 : 0) : Math.round(value / 1000) + "k"}</text>`;
    }
    [2, 10, 20, 30, 40, 50].forEach((value) => {
      svg += `<text x="${x(value).toFixed(1)}" y="${H - B + 16}" text-anchor="middle" class="axis-text">${value}%</text>`;
    });
    if (ymin < 0) svg += `<line x1="${L}" x2="${W - R}" y1="${y(0).toFixed(1)}" y2="${y(0).toFixed(1)}" stroke="rgba(30,25,49,.35)" stroke-width="1"/>`;
    [
      ["best", bestLine, COLORS[scenario.model], 2.8],
      ...(scenario.model === "response" ? [] : [["response", responseLine, COLORS.response, 1.8]]),
      ["random", randomLine, COLORS.random, 1.7],
    ].forEach(([name, values, color, width]) => {
      const path = xs.map((kk, index) => `${index ? "L" : "M"} ${x(kk).toFixed(1)} ${y(values[index]).toFixed(1)}`).join(" ");
      svg += `<path d="${path}" fill="none" stroke="${color}" stroke-width="${width}" stroke-dasharray="${name === "best" ? "" : "5 4"}" stroke-linejoin="round"/>`;
    });
    svg += `<line x1="${x(budget.k).toFixed(1)}" x2="${x(budget.k).toFixed(1)}" y1="${T}" y2="${H - B}" stroke="rgba(30,25,49,.42)" stroke-dasharray="3 4"/>`;
    if (scenario.bestCalc) {
      svg += `<circle cx="${x(budget.k).toFixed(1)}" cy="${y(scenario.bestCalc.net).toFixed(1)}" r="5" fill="${COLORS[scenario.model]}" stroke="#fff" stroke-width="1.6"/>`;
    }
    svg += `<text x="${(L + W - R) / 2}" y="${H - 5}" text-anchor="middle" class="axis-title">可触达比例 K（测试集口径）</text>`;
    svg += `<text x="14" y="${(T + H - B) / 2}" text-anchor="middle" class="axis-title" transform="rotate(-90 14 ${(T + H - B) / 2})">情景净价值（元，示意）</text></svg>`;
    return svg;
  }

  function ensureBudgetDefaults() {
    if (state.budget._lastOutcome !== state.budget.outcome) {
      const defaults = budgetDefaults(state.budget.outcome);
      state.budget.cost = defaults.cost;
      state.budget.value = defaults.value;
      state.budget._lastOutcome = state.budget.outcome;
    }
  }

  function updateBudgetOutputs() {
    const budget = state.budget;
    const kFraction = budget.k / 100;
    const scenario = budgetScenario(budget.outcome, kFraction, budget.cost, budget.value);
    const res = scenario.res;
    $("#budgetKValue").textContent = `${budget.k}%`;
    $("#budgetReadouts").innerHTML = `
      <div class="readout-cell"><b>${fmtInt(scenario.nTarget)}</b><span>目标人数</span><small>测试集 ${fmtInt(scenario.nTest)} × ${budget.k}%</small></div>
      <div class="readout-cell highlight"><b>${fmtInt(scenario.bestCalc?.inc)}</b><span>预计增量${outcomeLabel(budget.outcome)}</span><small>${MC[scenario.model]}，每 10 万 ${fmtInt(scenario.best?.per100k)}</small></div>
      <div class="readout-cell"><b>${signedInt(scenario.bestCalc?.net)}</b><span>情景净价值（元，示意）</span><small>价值 ${fmtInt(scenario.bestCalc?.value)} − 成本 ${fmtInt(scenario.bestCalc?.cost)}</small></div>
      <div class="readout-cell"><b>${signedInt(scenario.randomCalc.net)}</b><span>随机投放净价值（元，示意）</span><small>同容量对照基准</small></div>`;
    $("#budgetChart").innerHTML = budgetChartSVG(scenario, budget);
    $("#budgetLegend").innerHTML =
      `<span><i style="background:${COLORS[scenario.model]}"></i>${MC[scenario.model]}（当前）</span>` +
      (scenario.model === "response" ? "" : `<span><i style="background:${COLORS.response}"></i>响应模型</span>`) +
      `<span><i style="background:${COLORS.random}"></i>随机投放</span>`;
    $("#budgetModelNote").textContent = `当前计算使用 ${MC[scenario.model]} 的${outcomeLabel(budget.outcome)}排序。拖动滑块可独立调整预算覆盖比例，评审台仍保留整组 ${Math.round(state.k * 100)}% 的对照。`;
    $("#budgetNote").textContent =
      `口径：per100k 是处理等价尺度，假设选中目标全部进入处理分配时每 10 万目标的增量${outcomeLabel(budget.outcome)}；` +
      `情景净价值 = 增量${outcomeLabel(budget.outcome)} × 每次${outcomeLabel(budget.outcome)}价值 − 目标人数 × 单次触达成本。` +
      `默认成本/价值只是示意假设，不是 Criteo 的真实商业参数，也不是收益预测。${budget.outcome === "conversion" ? " conversion 是稀疏事件，正例少、相对不确定性更大，预算结果只作参考。" : ""}`;
  }

  function renderBudget() {
    ensureBudgetDefaults();
    const budget = state.budget;
    $$("#budgetOutcomeToggle button").forEach((button) => button.classList.toggle("active", button.dataset.outcome === budget.outcome));
    $("#budgetK").value = budget.k;
    $("#budgetModel").value = activeModel(dataFor(budget.outcome));
    $("#budgetCost").value = budget.cost;
    $("#budgetValue").value = budget.value;
    $("#budgetValueLabelText").textContent = `单次${outcomeLabel(budget.outcome)}价值（元）`;
    updateBudgetOutputs();
  }

  /* ---------- Method view ---------- */

  function renderMethod() {
    const meta = state.meta;
    const experiment = state.experiment;
    $("#methodContent").innerHTML = `
      <div class="page-head">
        <h1>方法与数据</h1>
        <p>读数字前先确认口径：处理分配、增量、容量、成本价值与下一轮设计是五件不同的事。</p>
      </div>
      <div class="method-grid">
        <section class="method-card">
          <h2>这个评审台做什么</h2>
          <p>给定结果口径与触达容量，先检查随机实验，再比较响应模型、T-learner 与 X-learner 在当前容量下的观测增量；默认按验证集 top 5–30% 平均观测增量选择候选策略，测试集只作最终报告。</p>
          <p>主结果是 visit，conversion 是稀疏次要结果。exposure 仅记录实际曝光，不替代 treatment 分配。整体 AUUC 是可切换的审阅视角，不改变默认选择规则。</p>
          <p>评审台还提供下一轮验证设计（样本量/功效）与 Markdown 评审 memo；预算压力测试把策略结果与情景净价值分开。</p>
        </section>
        <section class="method-card">
          <h2>核心口径</h2>
          <ul>
            <li><b>ATE：</b>${esc(meta.method.ate)}</li>
            <li><b>Uplift：</b>${esc(meta.method.uplift)}</li>
            <li><b>Top-K：</b>${esc(meta.method.topk)}</li>
            <li><b>新增覆盖人群</b> ${esc(meta.method.marginal)}</li>
            <li><b>Qini / AUUC：</b>${esc(meta.method.qini)}</li>
            <li><b>选择：</b>${esc(meta.method.selection)}</li>
            <li><b>Conversion：</b>${esc(meta.method.conversion)}</li>
            <li><b>策略结果：</b>${esc(meta.method.policyResult)}</li>
            <li><b>情景净价值：</b>${esc(meta.method.netPolicyValue)}</li>
          </ul>
        </section>
        <section class="method-card">
          <h2>数据与实现</h2>
          <ul>
            <li>${fmtInt(experiment.n_total)} 行 Criteo 实验单元；固定 revision；随机切分 70% / 15% / 15%（种子 42）；测试集处理分配 85% / 15%。</li>
            <li>响应模型：只训练处理组的结果概率；T-learner：处理组/对照组各一个 LightGBM 分类器，差值即 uplift；X-learner：两个结果模型 → 插补效应 → 两个回归器，再按倾向加权。</li>
            <li>visit：验证集 top 5–30% 均值选中 ${MC[state.visit.best_model]}；conversion 验证集选中 ${MC[state.conversion.best_model]}（稀疏次要结果）。</li>
            <li>工作台只读取 <code>docs/data/{meta,experiment,visit,conversion}.json</code>；原始 gzip 与 Parquet 不入库，<code>python -m incrementlab all</code> 可复现。</li>
          </ul>
        </section>
        <section class="method-card">
          <h2>边界</h2>
          <ul>
            <li>f0–f11 是匿名特征，不能解释成年龄、消费力等业务字段；十分位与特征区间只是下一轮实验假设，不是可部署人群包。</li>
            <li><b>top-K 结果的 95% CI：</b>固定排序配对 bootstrap（Poisson(1)，B=500）给出每个容量下的 95% CI 与模型差值 CI，仅反映给定训练模型得分下的测试集抽样误差，不含重训方差；仍需独立实验复测。</li>
            <li>成本与价值参数是模拟器假设，不是 Criteo 的真实商业参数；情景净价值不是观察到的利润。</li>
            <li>随机化支持总体 ATE 的识别；Uplift 模型估计的 CATE 仍依赖模型设定。单一广告平台与历史时段限制外部效度。</li>
            <li>下一轮验证设计使用二比例正态近似，是样本量规划参考，不是当前实验的推断。</li>
          </ul>
        </section>
        <section class="method-card wide">
          <h2>数据来源与复现</h2>
          <p><code>${esc(meta.source.dataset)}</code> · <code>${esc(meta.source.file)}</code>，固定 revision <code>${esc(meta.source.revision)}</code>；${fmtInt(meta.source.bytes)} 字节；SHA256 <code>${esc(meta.source.sha256)}</code>。</p>
          <p>引用：${esc(meta.source.citation)}。许可：${esc(meta.source.license)}。原始 gzip 与 Parquet 不入库，<code>python -m incrementlab all</code> 可复现。</p>
          <p class="formula-note">术语与决策边界见 GLOSSARY.md、ADR 0001–0003 与 README；它们随仓库公开。</p>
          <div class="method-links">
            <a href="https://github.com/qq3505671095-coder/incrementlab/blob/main/GLOSSARY.md" target="_blank" rel="noopener">GLOSSARY.md</a>
            <a href="https://github.com/qq3505671095-coder/incrementlab/blob/main/docs/adr/0001-select-by-top-k-policy-value.md" target="_blank" rel="noopener">ADR 0001</a>
            <a href="https://github.com/qq3505671095-coder/incrementlab/blob/main/docs/adr/0003-candidate-strategy-review-workbench.md" target="_blank" rel="noopener">ADR 0003</a>
            <a href="https://github.com/qq3505671095-coder/incrementlab/blob/main/README.md" target="_blank" rel="noopener">README</a>
          </div>
        </section>
      </div>`;
  }

  /* ---------- Memo / export ---------- */

  function memoBudget() {
    const outcome = state.outcome;
    const defaults = budgetDefaults(outcome);
    const useCurrent = state.budget.outcome === outcome;
    const k = useCurrent ? state.budget.k : 10;
    const cost = useCurrent ? state.budget.cost : defaults.cost;
    const value = useCurrent ? state.budget.value : defaults.value;
    return { outcome, k, cost, value, scenario: budgetScenario(outcome, k / 100, cost, value) };
  }

  function memoMarkdown() {
    const res = dataFor(state.outcome);
    const model = activeModel(res);
    const row = policyRow(res, state.k, model) || {};
    const randomRow = policyRow(res, state.k, "random") || {};
    const multiple = row.uplift && randomRow.uplift ? row.uplift / randomRow.uplift : null;
    const validation = computeValidation();
    const budget = memoBudget();
    const scenario = budget.scenario;
    const { band, label, digits, threshold, assessment, net } = bandFindings(res, model);
    const candidates = MODELS.map(
      (candidate) =>
        `${MC[candidate]} 验证均值 ${pp(res.policy_valid?.[candidate]?.avg_5_30)} / 测试 top-${Math.round(state.k * 100)}% ${pp(policyRow(res, state.k, candidate)?.uplift)}`
    ).join("；");
    const validationLine = validation.error
      ? `验证设计参数待修正：${validation.error}`
      : `基线 ${fmtNum(validation.baselinePct, 2)}% → ${fmtNum(validation.treated * 100, 2)}%（MDE ${fmtNum(validation.mdePp, 2)}pp）· α=${fmtNum(validation.alpha, 2)} · 功效 ${pct(validation.power, 0)} · 处理占比 ${pct(validation.share, 0)} → 总样本 ${fmtInt(validation.totalN)}（处理 ${fmtInt(validation.treatmentN)} / 对照 ${fmtInt(validation.controlN)}）`;
    const lines = [
      "# IncrementLab 策略评审 memo",
      "",
      `> 生成时间：${new Date().toISOString().slice(0, 16).replace("T", " ")} UTC · 数据：Criteo Uplift v2.1（固定 revision，CC BY-NC-SA 4.0） · 在线工具：https://qq3505671095-coder.github.io/incrementlab/`,
      "",
      `重现本次评审 https://qq3505671095-coder.github.io/incrementlab/${buildShareHash("review")}`,
      "",
      "## 评审设置",
      "",
      `- 结果口径：${state.outcome}（${outcomeLabel(state.outcome)}）`,
      `- 触达容量：top-${Math.round(state.k * 100)}%（目标 ${fmtInt(row.n_target)} 测试单元）`,
      `- 选择口径视角：${lensLabel(state.lens)}`,
      `- 当前查看候选策略：${MC[model]}${state.userModel ? "（手动查看）" : "（视角默认）"}`,
      `- 默认口径选中：${MC[res.best_model]} · 整体 AUUC 视角胜出：${MC[lensWinner(res, "auuc")]}`,
      "",
      "## 证据读数",
      "",
      "- 观测" + outcomeLabel(state.outcome) + "增量：" + pp(row.uplift) + (row.ci_low != null ? `（95% CI [${pp(row.ci_low)}, ${pp(row.ci_high)}]${row.rel_ci_width != null ? `，相对宽度 ${fmtNum(row.rel_ci_width * 100, 0)}%` : ""}）` : "") + `；随机投放基线 ${pp(randomRow.uplift)}${multiple ? `（${fmtNum(multiple, 1)}×）` : ""}`,
      `- 每 10 万触达增量（处理等价）：${fmtInt(row.per100k)}；不含成本/价值，也不表示全员实际曝光`,
      `- 候选策略：${candidates}`,
      `- 口径与冲突：${conflictText(res)}`,
      "",
      "## 新增覆盖人群",
      "",
      `- ${MC[model]} 得分排名 ${label}，共 ${fmtInt(band.n)} 人。处理组 ${fmtInt(band.treated_events)} / ${fmtInt(band.treated_n)}，对照组 ${fmtInt(band.control_events)} / ${fmtInt(band.control_n)}。`,
      `- 分段${outcomeLabel(res.outcome)}率差 ${pp(band.uplift, digits)}（95% 区间 ${pp(band.ci_low, digits)} 至 ${pp(band.ci_high, digits)}）。`,
      `- 按以下假设，本段情景净价值 ${signedInt(net)} 元。${assessment}${threshold == null ? "" : "（" + pp(threshold, digits) + "）"}。`,
      "- Newcombe–Wilson 区间按段计算，未校正多重比较。各段分母不同，不能用两个整组增量直接相减。",
      "",
      "## 下一轮验证设计（二比例正态近似）",
      "",
      `- ${validationLine}`,
      "- 处理组与对照组人数按所选分配比例估算，仅用于下一轮独立验证。",
      "",
      "## 预算压力（示意假设）",
      "",
      `- ${MC[scenario.model]} 覆盖前 ${budget.k}% · 单次触达成本 ${fmtNum(budget.cost, 2)} 元 · 单次${outcomeLabel(budget.outcome)}价值 ${fmtNum(budget.value, 2)} 元`,
      `- 预计增量${outcomeLabel(budget.outcome)} ${fmtInt(scenario.bestCalc?.inc)} 次 · 情景净价值 ${signedInt(scenario.bestCalc?.net)} 元（示意）`,
      `- 随机投放净价值 ${signedInt(scenario.randomCalc.net)} 元（同容量基准，示意）`,
      "- 金额来自可调的成本/价值假设，不是 Criteo 商业参数、真实利润或收益预测。",
      "",
      "## 边界与提醒",
      "",
      "- 主 estimand 是 treatment 处理分配效应；exposure 仅记录实际曝光，不替代处理分配。",
      `- top-K 95% CI 与模型配对差值 CI 采用固定排序配对 bootstrap（Poisson(1)，B=${res.policy_ci?.n_boot || 500}），衡量给定已训练模型得分下的测试集抽样误差，不含重训方差；仍需独立实验复测。`,
      "- f0–f11 为匿名特征，十分位与特征区间是探索性证据，不能翻译成业务人群标签或部署规则。",
      "- 数据来自单一广告平台与历史时段，外部效度有限；conversion 是稀疏次要结果。",
      "",
    ];
    return lines.join("\n");
  }

  function markdownToHtml(markdown) {
    let html = "";
    let inList = false;
    for (const line of markdown.split("\n")) {
      if (line.startsWith("- ")) {
        if (!inList) {
          html += "<ul>";
          inList = true;
        }
        html += `<li>${esc(line.slice(2))}</li>`;
        continue;
      }
      if (inList) {
        html += "</ul>";
        inList = false;
      }
      if (line.startsWith("## ")) html += `<h2>${esc(line.slice(3))}</h2>`;
      else if (line.startsWith("# ")) html += `<h1>${esc(line.slice(2))}</h1>`;
      else if (line.startsWith("> ")) html += `<p class="memo-meta">${esc(line.slice(2))}</p>`;
      else if (line.trim()) html += `<p>${esc(line)}</p>`;
    }
    if (inList) html += "</ul>";
    return html;
  }

  function downloadFile(filename, content, mime) {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  function flashButton(button, text) {
    if (!button) return;
    if (!button.dataset.label) button.dataset.label = button.textContent;
    button.textContent = text;
    clearTimeout(button._flashTimer);
    button._flashTimer = setTimeout(() => {
      button.textContent = button.dataset.label;
    }, 1700);
  }

  /* ---------- Navigation / init ---------- */

  function showView(view, updateHash = true) {
    if (!["review", "health", "budget", "method"].includes(view)) view = "review";
    state.view = view;
    $$(".nav-tab").forEach((button) => button.classList.toggle("active", button.dataset.view === view));
    $$(".view").forEach((panel) => {
      const active = panel.dataset.viewPanel === view;
      panel.hidden = !active;
      panel.classList.toggle("active", active);
    });
    ensureBudgetDefaults();
    if (updateHash) {
      syncHash();
      window.scrollTo({ top: 0, behavior: "auto" });
    }
    if (view === "review") renderReview();
    if (view === "health") renderHealth();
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
    $("#expansionPanel").addEventListener("click", event => {
      const button = event.target.closest("button");
      if (!button) return;
      if (button.hasAttribute("data-bands-csv")) return exportBands();
      if (button.hasAttribute("data-band-budget")) return showView("budget");
      if (button.dataset.bandTo) {
        state.band = Number(button.dataset.bandTo);
        const res = dataFor(state.outcome);
        renderBands(res, activeModel(res));
        $(`[data-band-to="${state.band}"]`).focus({ preventScroll: true });
      } else if (button.dataset.bandUse) {
        state.budget.k = Number(button.dataset.bandUse);
        state.k = state.budget.k / 100;
        state.band = null;
        renderReview();
        $("#evidenceHead").scrollIntoView({ block: "nearest" });
      }
      syncHash();
    });
    $("#reviewOutcomeToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-outcome]");
      if (!button) return;
      state.outcome = button.dataset.outcome;
      state.band = null;
      state.userModel = null;
      state.budget.outcome = state.outcome;
      renderReview();
      syncHash();
    });
    $("#reviewCapacityButtons").addEventListener("click", (event) => {
      const button = event.target.closest("[data-k]");
      if (!button) return;
      state.k = Number(button.dataset.k);
      state.band = null;
      state.budget.k = Math.round(state.k * 100);
      renderReview();
      syncHash();
    });
    $("#lensToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-lens]");
      if (!button) return;
      state.lens = button.dataset.lens;
      state.userModel = null;
      renderReview();
      syncHash();
    });
    $("#strategyList").addEventListener("click", (event) => {
      const button = event.target.closest("[data-model]");
      if (!button) return;
      const model = button.dataset.model;
      const res = dataFor(state.outcome);
      const defaultModel = lensWinner(res, state.lens);
      state.userModel = model === defaultModel ? null : model;
      renderReview();
      $(`#strategyList [data-model="${model}"]`).focus({ preventScroll: true });
      syncHash();
    });
    $("#evidenceHead").addEventListener("click", (event) => {
      if (!event.target.closest("[data-reset-model]")) return;
      state.userModel = null;
      renderReview();
      syncHash();
    });
    $("#copyShareLinkBtn")?.addEventListener("click", async (event) => {
      const btn = event.currentTarget;
      const url = `${location.origin}${location.pathname}${buildShareHash(state.view)}`;
      try {
        await navigator.clipboard.writeText(url);
        flashButton(btn, "已复制链接");
      } catch {
        window.prompt("复制分享链接：", url);
      }
    });
    $("#saveScenarioBtn")?.addEventListener("click", (event) => {
      state.scenarios.unshift(currentScenarioSnapshot());
      state.scenarios = state.scenarios.slice(0, 20);
      saveScenarios();
      renderScenarioBar();
      flashButton(event.currentTarget, "已保存场景");
    });
    $("#scenarioBar")?.addEventListener("click", (event) => {
      const loadBtn = event.target.closest("[data-load-scenario]");
      if (loadBtn) {
        const sc = state.scenarios.find((item) => item.id === loadBtn.dataset.loadScenario);
        if (!sc) return;
        state.outcome = sc.outcome === "conversion" ? "conversion" : "visit";
        if (KS.some((x) => Math.abs(x - sc.k) < 1e-6)) state.k = KS.find((x) => Math.abs(x - sc.k) < 1e-6);
        state.lens = sc.lens === "auuc" ? "auuc" : "topk";
        state.userModel = sc.userModel && MODELS.includes(sc.userModel) ? sc.userModel : null;
        state.band = KS.includes(Number(sc.band) / 100) ? Number(sc.band) : null;
        state.budget.outcome = state.outcome;
        state.budget.k = Math.round(state.k * 100);
        ensureBudgetDefaults();
        if (sc.budget && sc.budget.outcome === state.outcome) {
          const { k, cost, value } = sc.budget;
          if (Number.isInteger(k) && k >= 2 && k <= 50) state.budget.k = k;
          if (Number.isFinite(cost) && cost >= 0) state.budget.cost = cost;
          if (Number.isFinite(value) && value >= 0) state.budget.value = value;
        }
        if (sc.validation) {
          state.validation.outcome = state.outcome;
          state.validation.baseline = String(sc.validation.baseline || "");
          state.validation.mde = String(sc.validation.mde || "");
          state.validation.alpha = sc.validation.alpha === "0.10" ? "0.10" : "0.05";
          state.validation.power = sc.validation.power === "0.90" ? "0.90" : "0.80";
          state.validation.share = ["0.50", "0.85", "0.15"].includes(sc.validation.share) ? sc.validation.share : "0.50";
        }
        renderValidationPanel();
        renderReview();
        syncHash();
        return;
      }
      const delBtn = event.target.closest("[data-del-scenario]");
      if (delBtn) {
        state.scenarios = state.scenarios.filter((item) => item.id !== delBtn.dataset.delScenario);
        saveScenarios();
        renderScenarioBar();
        return;
      }
      if (event.target.id === "exportScenariosBtn") {
        downloadFile(
          `incrementlab_scenarios_${new Date().toISOString().slice(0, 10)}.json`,
          JSON.stringify({ schema: "incrementlab.scenarios.v1", exportedAt: new Date().toISOString(), items: state.scenarios }, null, 2),
          "application/json;charset=utf-8"
        );
        flashButton(event.target, "已导出");
        return;
      }
      if (event.target.id === "clearScenariosBtn") {
        state.scenarios = [];
        saveScenarios();
        renderScenarioBar();
      }
    });
    $("#scenarioBar")?.addEventListener("change", (event) => {
      if (event.target.id !== "importScenariosInput") return;
      const file = event.target.files?.[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const parsed = JSON.parse(String(reader.result || "{}"));
          const list = Array.isArray(parsed) ? parsed : parsed.items;
          if (!Array.isArray(list)) throw new Error("JSON 格式不正确");
          const existing = new Map(state.scenarios.map((item) => [item.id, item]));
          for (const raw of list) {
            if (!raw || typeof raw.id !== "string" || !["visit", "conversion"].includes(raw.outcome)) continue;
            existing.set(raw.id, raw);
          }
          state.scenarios = Array.from(existing.values()).slice(0, 20);
          saveScenarios();
          renderScenarioBar();
        } catch (err) {
          alert(`导入失败：${err.message}`);
        } finally {
          event.target.value = "";
        }
      };
      reader.readAsText(file, "utf-8");
    });
    $("#validationPanel").addEventListener("input", (event) => {
      if (event.target.id === "vdBaseline") state.validation.baseline = event.target.value;
      if (event.target.id === "vdMde") state.validation.mde = event.target.value;
      if (event.target.id === "vdBaseline" || event.target.id === "vdMde") { updateValidationOutput(); syncHash(); }
    });
    $("#validationPanel").addEventListener("change", (event) => {
      if (event.target.id === "vdAlpha") state.validation.alpha = event.target.value;
      if (event.target.id === "vdPower") state.validation.power = event.target.value;
      if (event.target.id === "vdShare") state.validation.share = event.target.value;
      if (["vdAlpha", "vdPower", "vdShare"].includes(event.target.id)) { updateValidationOutput(); syncHash(); }
    });
    $("#budgetOutcomeToggle").addEventListener("click", (event) => {
      const button = event.target.closest("[data-outcome]");
      if (!button) return;
      state.outcome = state.budget.outcome = button.dataset.outcome;
      state.band = null;
      state.userModel = null;
      ensureValidationDefaults(state.outcome);
      renderBudget();
      syncHash();
    });
    $("#budgetModel").addEventListener("change", event => {
      const value = event.target.value;
      state.userModel = value === lensWinner(dataFor(state.outcome), state.lens) ? null : value;
      updateBudgetOutputs();
      syncHash();
    });
    $("#budgetK").addEventListener("input", (event) => {
      state.budget.k = Number(event.target.value);
      updateBudgetOutputs();
      syncHash();
    });
    $("#budgetCost").addEventListener("input", (event) => {
      state.budget.cost = Math.max(0, Number(event.target.value) || 0);
      updateBudgetOutputs();
      syncHash();
    });
    $("#budgetValue").addEventListener("input", (event) => {
      state.budget.value = Math.max(0, Number(event.target.value) || 0);
      updateBudgetOutputs();
      syncHash();
    });
    $("#budgetReset").addEventListener("click", () => {
      const defaults = budgetDefaults(state.budget.outcome);
      state.budget.cost = defaults.cost;
      state.budget.value = defaults.value;
      renderBudget();
      syncHash();
    });
    $("#exportMemoBtn").addEventListener("click", (event) => {
      downloadFile(`incrementlab_review_memo_${state.outcome}_top${Math.round(state.k * 100)}.md`, memoMarkdown(), "text/markdown;charset=utf-8");
      flashButton(event.currentTarget, "已导出 memo");
    });
    $("#printMemoBtn").addEventListener("click", () => {
      $("#printMemo").innerHTML = markdownToHtml(memoMarkdown());
      window.print();
    });
    window.addEventListener("hashchange", () => {
      const view = applyHashState();
      renderValidationPanel();
      showView(view, false);
    });
  }

  async function init() {
    try {
      await loadData();
    } catch (error) {
      $("#view-review .review-wrap").innerHTML = `<div class="error-box">数据加载失败：${esc(error.message)}</div>`;
      return;
    }
    state.scenarios = loadScenarios();
    $("#reviewCapacityButtons").innerHTML = KS.map(
      (k) => `<button type="button" data-k="${k}">${Math.round(k * 100)}%</button>`
    ).join("");
    const initialView = applyHashState();
    attachEvents();
    ensureValidationDefaults(state.outcome);
    renderValidationPanel();
    showView(initialView, false);
    document.documentElement.dataset.ready = "1";
  }

  init();
})();
