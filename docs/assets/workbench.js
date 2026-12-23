(function () {
  const nav = Array.from(document.querySelectorAll(".side-nav [data-tab]"));
  if (!nav.length || document.querySelector(".wb-command-backdrop")) return;

  const backdrop = document.createElement("div");
  backdrop.className = "wb-command-backdrop";
  backdrop.innerHTML = `
    <section class="wb-command" role="dialog" aria-modal="true" aria-label="快速跳转">
      <input class="wb-command-input" type="search" autocomplete="off" placeholder="跳转到分析视图…" aria-label="搜索分析视图">
      <div class="wb-command-list" role="listbox"></div>
      <div class="wb-command-foot"><span>↑↓ 选择</span><span>Enter 打开</span><span>Esc 关闭</span></div>
    </section>`;
  document.body.appendChild(backdrop);
  const input = backdrop.querySelector(".wb-command-input");
  const list = backdrop.querySelector(".wb-command-list");
  let active = 0;
  let matches = [];

  function render(query = "") {
    const q = query.trim().toLowerCase();
    matches = nav.filter((button) => button.textContent.toLowerCase().includes(q));
    active = Math.min(active, Math.max(0, matches.length - 1));
    list.innerHTML = matches.length
      ? matches.map((button, index) => `
        <button class="wb-command-item${index === active ? " selected" : ""}" data-index="${index}" role="option">
          <span>${button.textContent.trim()}</span>
          <small>${index === active ? "ENTER" : ""}</small>
        </button>`).join("")
      : '<div class="wb-command-empty">没有匹配的视图</div>';
  }

  function open() {
    render("");
    input.value = "";
    backdrop.classList.add("open");
    requestAnimationFrame(() => input.focus());
  }

  function close() {
    backdrop.classList.remove("open");
  }

  function go(index) {
    const button = matches[index];
    if (!button) return;
    close();
    button.click();
  }

  document.querySelectorAll(".cmd-trigger").forEach((button) => button.addEventListener("click", open));
  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) close();
    const item = event.target.closest(".wb-command-item");
    if (item) go(Number(item.dataset.index));
  });
  input.addEventListener("input", () => {
    active = 0;
    render(input.value);
  });
  input.addEventListener("keydown", (event) => {
    if (event.key === "ArrowDown") {
      event.preventDefault();
      active = Math.min(active + 1, matches.length - 1);
      render(input.value);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      active = Math.max(active - 1, 0);
      render(input.value);
    } else if (event.key === "Enter") {
      event.preventDefault();
      go(active);
    } else if (event.key === "Escape") {
      close();
    }
  });
  document.addEventListener("keydown", (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
      event.preventDefault();
      backdrop.classList.contains("open") ? close() : open();
    } else if (event.key === "Escape" && backdrop.classList.contains("open")) {
      close();
    }
  });
})();
