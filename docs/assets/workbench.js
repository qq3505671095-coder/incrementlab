(function () {
  const app = document.body.dataset.app;
  const nav = Array.from(document.querySelectorAll(".side-nav [data-tab]"));
  if (!nav.length || document.querySelector(".wb-command-backdrop")) return;
  const appMeta = {
    incrementlab: { name: "IncrementLab", placeholder: "搜索模型、策略、特征分段或方法口径…", quick: ["X-learner", "top-10%", "conversion", "净价值"] },
    shopops: { name: "ShopOps", placeholder: "搜索卖家 ID、品类、州、风险订单、指标…", quick: ["重点治理", "housewares", "SP", "风险模型"] },
    goalscope: { name: "GoalScope", placeholder: "搜索球员、球队、比赛、场馆或指标…", quick: ["Kai Havertz", "西班牙", "决赛", "Brier"] },
    gamepulse: { name: "GamePulse", placeholder: "搜索游戏、公告、指标口径…", quick: ["Counter-Strike 2", "版本更新", "当前在线"] },
  }[app];
  if (!appMeta) return;
  const escapeHtml = (value) => String(value ?? "").replace(/[&<>"']/g, (char) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[char]));
  const normalize = (value) => String(value ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const termsOf = (query) => normalize(query).split(/\s+/).filter(Boolean);
  const regexEscape = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const detail = (label, value) => ({ label, value: String(value ?? "—") });
  function viewRecords() {
    const hints = {
      overview: "项目总览与当前证据", experiment: "样本、随机分组与平衡体检", models: "模型选择、Qini 与 top-K 对比",
      audience: "Uplift 十分位与特征分段", budget: "触达容量、成本与价值情景", method: "方法、口径与限制",
      structure: "品类、州与卖家履约结构", users: "队列留存与 RFM 分层", delivery: "迟到关联与口碑",
      risk: "模型容量、误报与行动清单", matches: "射门图、累计 xG 与比赛简报", players: "球员球探、区间、相似球员与对比",
      teams: "球队 xG 与风格", model: "模型证据与不确定性", data: "数据质量与对账", games: "游戏快照、周榜与公告",
    };
    return nav.map((button) => {
      const tab = button.dataset.tab;
      const title = button.textContent.trim();
      return {
        id: `view:${tab}`, view: "view", kind: "视图", type: "分析视图", title, subtitle: hints[tab] || "打开分析视图", tab,
        details: [detail("视图", title), detail("所属项目", appMeta.name)],
        note: "视图是分析入口；也可以搜索具体球员、卖家、游戏、指标或策略记录。",
        search: normalize(`${title} ${hints[tab] || ""} 分析视图 ${appMeta.name}`), ctx: {},
      };
    });
  }
  const backdrop = document.createElement("div");
  backdrop.className = "wb-command-backdrop";
  backdrop.innerHTML = `
    <section class="wb-command" role="dialog" aria-modal="true" aria-label="搜索数据与视图">
      <div class="wb-search-head">
        <svg viewBox="0 0 20 20" aria-hidden="true"><circle cx="8.5" cy="8.5" r="5.5" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="m13 13 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>
        <input class="wb-command-input" type="search" autocomplete="off" placeholder="${escapeHtml(appMeta.placeholder)}" aria-label="搜索数据与视图">
        <button class="wb-search-close" type="button">关闭</button>
      </div>
      <div class="wb-search-tools"><div class="wb-search-kinds" role="group" aria-label="按资料类型筛选"></div><span class="wb-search-count"></span></div>
      <div class="wb-search-list" role="listbox"></div>
      <div class="wb-command-foot"><span>↑↓ 选择</span><span>Enter 查看详情</span><span>Ctrl/Cmd K 打开搜索</span><span>Esc 关闭</span></div>
    </section>`;
  const explorerHost = document.querySelector("#wbExplorer");
  const inlineExplorer = Boolean(explorerHost);
  if (inlineExplorer) {
    backdrop.classList.add("inline", "open");
    explorerHost.appendChild(backdrop);
  } else {
    document.body.appendChild(backdrop);
  }
  const recordBackdrop = document.createElement("div");
  recordBackdrop.className = "wb-record-backdrop";
  recordBackdrop.innerHTML = '<aside class="wb-record-panel" role="dialog" aria-modal="true" aria-label="资料详情"></aside>';
  document.body.appendChild(recordBackdrop);
  const input = backdrop.querySelector(".wb-command-input");
  const kindsEl = backdrop.querySelector(".wb-search-kinds");
  const countEl = backdrop.querySelector(".wb-search-count");
  const listEl = backdrop.querySelector(".wb-search-list");
  const panelEl = recordBackdrop.querySelector(".wb-record-panel");
  const views = viewRecords();
  let records = [], kind = "全部", results = [], active = -1, selectedRecord = null, loading = false;
  function highlight(value, terms) {
    const safe = escapeHtml(value);
    const usable = terms.filter(Boolean).sort((a, b) => b.length - a.length);
    if (!usable.length) return safe;
    return safe.replace(new RegExp(`(${usable.map((term) => regexEscape(escapeHtml(term))).join("|")})`, "ig"), "<mark>$1</mark>");
  }
  function score(item, terms) {
    if (item.view === "view") {
      if (!terms.length) return 1;
      if (!terms.every((term) => normalize(`${item.title} ${item.subtitle} ${item.type}`).includes(term))) return -1;
      return 40 + terms.reduce((total, term) => total + (normalize(item.title).includes(term) ? 30 : 5), 0);
    }
    if (!terms.length) return 0;
    const title = normalize(item.title), meta = normalize(`${item.type} ${item.subtitle}`), body = normalize(item.search);
    if (!terms.every((term) => body.includes(term))) return -1;
    const full = terms.join(" ");
    let value = title === full ? 420 : title.startsWith(full) ? 240 : 0;
    terms.forEach((term) => {
      if (title === term) value += 180; else if (title.startsWith(term)) value += 110; else if (title.includes(term)) value += 70;
      if (meta.includes(term)) value += 18;
      value += Math.min(body.split(term).length - 1, 4) * 3;
    });
    return value;
  }
  function renderKinds() {
    const present = new Set(records.map((item) => item.kind));
    const ordered = ["全部", "视图", ...["球员", "比赛", "球队", "卖家", "品类", "州", "订单", "游戏", "公告", "策略", "特征", "指标", "主题"].filter((item) => present.has(item))];
    kindsEl.innerHTML = ordered.map((item) => `<button class="wb-search-kind${item === kind ? " active" : ""}" type="button" data-kind="${item}">${item}</button>`).join("");
  }
  function itemMarkup(item, position, terms) {
    const type = item.view === "view" ? "视图" : item.kind;
    return `<button class="wb-search-item" type="button" role="option" data-position="${position}" aria-selected="${position === active}">
      <span class="wb-search-type">${escapeHtml(type)}</span>
      <span class="wb-search-main"><b>${highlight(item.title, terms)}</b><small>${escapeHtml(item.view === "view" ? item.subtitle : `${item.type} · ${item.subtitle}`)}</small></span>
      <span class="wb-search-arrow">→</span></button>`;
  }
  function render() {
    const query = input.value.trim(), terms = termsOf(query);
    if (!query && kind === "全部") {
      results = views;
      listEl.innerHTML = `<div class="wb-search-suggest"><span>常用查询</span>${appMeta.quick.map((value) => `<button type="button" data-query="${escapeHtml(value)}">${escapeHtml(value)}</button>`).join("")}</div>${results.map((item, index) => itemMarkup(item, index, terms)).join("")}`;
      countEl.textContent = `${records.length.toLocaleString("en-US")} 条数据 · ${views.length} 个视图`;
      active = results.length ? 0 : -1;
      return;
    }
    const candidates = kind === "视图"
      ? views.map((item) => ({ item, value: score(item, terms) })).filter((entry) => entry.value >= 0)
      : kind === "全部"
        ? [...views.map((item) => ({ item, value: score(item, terms) })), ...records.map((item) => ({ item, value: score(item, terms) }))].filter((entry) => entry.value >= 0)
        : records.filter((item) => item.kind === kind).map((item) => ({ item, value: score(item, terms) })).filter((entry) => entry.value >= 0);
    candidates.sort((a, b) => b.value - a.value || a.item.title.localeCompare(b.item.title));
    results = candidates.slice(0, 60).map((entry) => entry.item);
    countEl.textContent = `${candidates.length.toLocaleString("en-US")} 条匹配`;
    listEl.innerHTML = results.length ? results.map((item, index) => itemMarkup(item, index, terms)).join("") : `<div class="wb-command-empty">没有找到“${escapeHtml(query)}”。试试更短的关键词，或切换左侧资料类型。</div>`;
    active = results.length ? 0 : -1;
  }
  function closeSearch() {
    if (inlineExplorer) {
      input.value = "";
      kind = "全部";
      renderKinds();
      render();
      return;
    }
    backdrop.classList.remove("open");
    document.documentElement.style.overflow = "";
  }
  async function openSearch(query = "") {
    if (!inlineExplorer) {
      backdrop.classList.add("open");
      document.documentElement.style.overflow = "hidden";
    }
    input.value = query;
    requestAnimationFrame(() => input.focus());
    if (records.length || loading) { render(); return; }
    loading = true; listEl.innerHTML = '<div class="wb-command-empty">正在载入项目数据索引…</div>';
    try {
      const response = await fetch("data/search-index.json", { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const payload = await response.json();
      records = (payload.records || []).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title));
      renderKinds(); render();
    } catch (error) { listEl.innerHTML = `<div class="wb-command-empty">数据索引加载失败：${escapeHtml(error.message)}</div>`; }
    finally { loading = false; }
  }
  function showRecord(item) {
    selectedRecord = item;
    const actionLabel = nav.find((button) => button.dataset.tab === item.tab)?.textContent.trim() || "对应视图";
    panelEl.innerHTML = `<button class="wb-record-close" type="button" aria-label="关闭详情">×</button>
      <div class="wb-record-meta"><span>${escapeHtml(appMeta.name)}</span><i></i><small>${escapeHtml(item.type)}</small></div>
      <h2 class="wb-record-title">${escapeHtml(item.title)}</h2><p class="wb-record-sub">${escapeHtml(item.subtitle)}</p>
      <dl class="wb-record-grid">${(item.details || []).map((entry) => `<div><dt>${escapeHtml(entry.label)}</dt><dd>${escapeHtml(entry.value || "—")}</dd></div>`).join("")}</dl>
      <p class="wb-record-note"><b>口径与边界</b>　${escapeHtml(item.note)}</p>
      <button class="wb-record-action" type="button">在“${escapeHtml(item.view === "view" ? item.title : actionLabel)}”中打开</button>`;
    recordBackdrop.classList.add("open"); document.documentElement.style.overflow = "hidden";
  }
  function closeRecord() { recordBackdrop.classList.remove("open"); if (!backdrop.classList.contains("open")) document.documentElement.style.overflow = ""; }
  function selectPosition(position, show = false) {
    if (!results.length) return;
    active = Math.max(0, Math.min(position, results.length - 1));
    listEl.querySelectorAll(".wb-search-item").forEach((button, index) => button.setAttribute("aria-selected", String(index === active)));
    listEl.querySelector(`[data-position="${active}"]`)?.scrollIntoView({ block: "nearest" });
    if (!show) return;
    const item = results[active]; closeSearch();
    if (item.view === "view") nav.find((button) => button.dataset.tab === item.tab)?.click(); else showRecord(item);
  }
  async function waitForAppReady(item) {
    if (!["goalscope", "gamepulse"].includes(app)) return;
    const deadline = Date.now() + 6000;
    while (Date.now() < deadline) {
      const ready = app === "goalscope"
        ? (item.kind === "球员" && document.querySelectorAll("#playerComp option").length > 0)
          || (item.kind === "比赛" && document.querySelectorAll("#matchComp option").length > 0)
          || (item.kind === "球队" && document.querySelectorAll("#teamComp option").length > 0)
          || !["球员", "比赛", "球队"].includes(item.kind)
        : (item.kind === "游戏" && document.querySelectorAll("#gameTabs .game-tab").length > 0)
          || (item.kind === "公告" && document.querySelectorAll("#newsGame option").length > 0)
          || !["游戏", "公告"].includes(item.kind);
      if (ready) return;
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  async function applyContext(item) {
    const context = item.ctx || {};
    if (app === "goalscope") {
      if (item.kind === "球员") {
        const comp = document.querySelector("#playerComp"), toggle = document.querySelector("#minMinToggle"), search = document.querySelector("#playerSearch");
        if (comp) { comp.value = context.comp; comp.dispatchEvent(new Event("change", { bubbles: true })); }
        if (toggle) { toggle.checked = false; toggle.dispatchEvent(new Event("change", { bubbles: true })); }
        if (search) { search.value = context.name; search.dispatchEvent(new Event("input", { bubbles: true })); }
        await new Promise((resolve) => setTimeout(resolve, 120));
        document.querySelector(`#playerTable tr[data-id="${CSS.escape(context.playerId)}"]`)?.click();
      } else if (item.kind === "比赛") {
        const comp = document.querySelector("#matchComp");
        if (comp) { comp.value = context.comp; comp.dispatchEvent(new Event("change", { bubbles: true })); }
        await new Promise((resolve) => setTimeout(resolve, 80));
        const match = document.querySelector("#matchSelect");
        if (match) { match.value = String(context.matchId); match.dispatchEvent(new Event("change", { bubbles: true })); }
      } else if (item.kind === "球队") {
        const comp = document.querySelector("#teamComp");
        if (comp) { comp.value = context.comp; comp.dispatchEvent(new Event("change", { bubbles: true })); }
        await new Promise((resolve) => setTimeout(resolve, 80));
        document.querySelector(`#teamScatter [data-team="${CSS.escape(context.team)}"]`)?.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      }
    } else if (app === "gamepulse") {
      if (item.kind === "游戏") {
        await new Promise((resolve) => setTimeout(resolve, 100));
        document.querySelector(`#gameTabs .game-tab[data-game="${CSS.escape(context.slug)}"]`)?.click();
      } else if (item.kind === "公告") {
        await new Promise((resolve) => setTimeout(resolve, 100));
        const game = document.querySelector("#newsGame"), category = document.querySelector("#newsCat");
        if (game) { game.value = context.slug; game.dispatchEvent(new Event("change", { bubbles: true })); }
        if (category) { category.value = context.category; category.dispatchEvent(new Event("change", { bubbles: true })); }
      }
    } else if (app === "incrementlab" && item.kind === "策略" && item.id.startsWith("incrementlab:policy:")) {
      await new Promise((resolve) => setTimeout(resolve, 80));
      const outcome = document.querySelector(`#simOutcome [data-outcome="${CSS.escape(context.outcome)}"]`), slider = document.querySelector("#simK");
      if (outcome) outcome.click(); if (slider) { slider.value = String(context.k); slider.dispatchEvent(new Event("input", { bubbles: true })); }
    }
  }
  function openRecordInApp(item) { closeRecord(); nav.find((button) => button.dataset.tab === item.tab)?.click(); applyContext(item); }
  backdrop.querySelector(".wb-search-close").addEventListener("click", closeSearch);
  backdrop.addEventListener("click", (event) => { if (event.target === backdrop) closeSearch(); });
  recordBackdrop.addEventListener("click", (event) => { if (event.target === recordBackdrop || event.target.closest(".wb-record-close")) closeRecord(); });
  panelEl.addEventListener("click", (event) => { if (event.target.closest(".wb-record-action") && selectedRecord) openRecordInApp(selectedRecord); });
  kindsEl.addEventListener("click", (event) => { const button = event.target.closest("[data-kind]"); if (!button) return; kind = button.dataset.kind; renderKinds(); render(); });
  listEl.addEventListener("click", (event) => {
    const query = event.target.closest("[data-query]");
    if (query) { input.value = query.dataset.query; kind = "全部"; renderKinds(); render(); input.focus(); return; }
    const item = event.target.closest(".wb-search-item"); if (item) selectPosition(Number(item.dataset.position), true);
  });
  input.addEventListener("input", render);
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") { event.preventDefault(); selectPosition(active + 1); }
    else if (event.key === "ArrowUp") { event.preventDefault(); selectPosition(active - 1); }
    else if (event.key === "Enter") { event.preventDefault(); selectPosition(active >= 0 ? active : 0, true); }
    else if (event.key === "Escape") closeSearch();
  });
  document.addEventListener("click", (event) => { if (event.target.closest(".cmd-trigger")) { event.preventDefault(); openSearch(""); } });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") { event.preventDefault(); backdrop.classList.contains("open") ? closeSearch() : openSearch(""); }
    else if (event.key === "Escape") { if (recordBackdrop.classList.contains("open")) closeRecord(); else if (backdrop.classList.contains("open")) closeSearch(); }
  });
  fetch("data/search-index.json", { cache: "no-store" }).then((response) => { if (!response.ok) throw new Error(String(response.status)); return response.json(); }).then((payload) => {
    records = (payload.records || []).sort((a, b) => a.kind.localeCompare(b.kind) || a.title.localeCompare(b.title)); renderKinds(); render();
    const focus = new URLSearchParams(location.search).get("focus"); if (!focus) return;
    const item = records.find((entry) => entry.id === focus); if (!item) return;
    showRecord(item);
    (async () => {
      await waitForAppReady(item);
      nav.find((button) => button.dataset.tab === item.tab)?.click();
      setTimeout(() => applyContext(item), 60);
    })();
  }).catch(() => {});
})();
