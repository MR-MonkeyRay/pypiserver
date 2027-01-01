/* Directory workspace shared by Home (/) and Simple Index (/simple/).
   Uses --extra-index-url for pip and uv, shares pre-indexed search results from AppShell,
   and keeps <table>/<thead> persistent so sorting preserves keyboard focus. */
import { appendParts } from "../lib/dom.js";
import { bytes } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { host, loc, pageOf, simple, untrusted } from "../lib/site.js";
import { ref, watchEffect } from "../lib/state.js";
import { createCommandDock } from "./CommandDock.js";
import MarkedName from "./MarkedName.js";
import { iconLock, iconRetry, iconSort } from "./icons.js";

const COLUMNS = [
  { key: "name", label: "project", sortable: true, firstWay: 1, alignRight: false },
  { key: "version", label: "version", sortable: false, firstWay: 1, alignRight: false },
  { key: "versions", label: "releases", sortable: true, firstWay: -1, alignRight: true },
  { key: "size", label: "size", sortable: true, firstWay: -1, alignRight: true, cls: "hide-md" },
  { key: "time", label: "date", sortable: true, firstWay: -1, alignRight: true, cls: "hide-sm" },
];

export function mountDirectoryView(ctx) {
  const {
    mainContent,
    normalizedQuery,
    filteredEntries,
    indexState,
    projects,
    refreshIndex,
    clearQuery,
  } = ctx;
  const sortBy = ref({ key: "name", way: 1 });

  const dock = createCommandDock({
    storageKey: "pypi_setup_tool",
    getChoices: () => ({
      pip: `pip install --extra-index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""} <package>`,
      uv: `uv pip install --extra-index-url ${simple}${untrusted ? ` --allow-insecure-host ${host}` : ""} <package>`,
    }),
  });

  const toolbar = document.createElement("div");
  toolbar.className = "sec-toolbar";
  const titleGroup = document.createElement("div");
  titleGroup.className = "sec-title-group";
  const titleEl = document.createElement("h1");
  titleEl.className = "sec-title";
  const countPill = document.createElement("span");
  countPill.className = "count-pill tabular";
  const clearFilterBtn = document.createElement("button");
  clearFilterBtn.type = "button";
  clearFilterBtn.className = "link-btn";
  clearFilterBtn.addEventListener("click", clearQuery);
  titleGroup.append(titleEl, countPill, clearFilterBtn);

  const mobileSort = document.createElement("div");
  mobileSort.className = "mobile-sort";
  const sortSelect = document.createElement("select");
  sortSelect.className = "ctrl-select";
  const sortOptions = COLUMNS.filter((c) => c.sortable).map((col) => {
    const opt = document.createElement("option");
    opt.value = col.key;
    sortSelect.appendChild(opt);
    return { col, opt };
  });
  sortSelect.addEventListener("change", () => {
    const col = COLUMNS.find((c) => c.key === sortSelect.value);
    if (col) sortBy.value = { key: col.key, way: col.firstWay };
  });

  const sortDirBtn = document.createElement("button");
  sortDirBtn.type = "button";
  sortDirBtn.className = "btn-ghost";
  sortDirBtn.addEventListener("click", () => {
    sortBy.value = { key: sortBy.value.key, way: -sortBy.value.way };
  });
  mobileSort.append(sortSelect, sortDirBtn);
  toolbar.append(titleGroup, mobileSort);

  const bodyArea = document.createElement("div");
  bodyArea.addEventListener("click", (e) => {
    if (e.target.closest("a, button") || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const tr = e.target.closest("tr[data-pkg]");
    if (tr) loc().href = pageOf(tr.dataset.pkg);
  });

  const toggleSort = (col) => {
    const cur = sortBy.value;
    const way = cur.key === col.key ? -cur.way : col.firstWay;
    sortBy.value = { key: col.key, way };
    say(t(way > 0 ? "sortedUp" : "sortedDown", t(col.label)));
  };

  // Persistent table shell preserves focus on sort header buttons
  const tableWrap = document.createElement("div");
  tableWrap.className = "table-card";
  const table = document.createElement("table");
  table.className = "reg-table";
  const thead = document.createElement("thead");
  const hr = document.createElement("tr");
  const headerRefs = COLUMNS.map((col) => {
    const th = document.createElement("th");
    th.scope = "col";
    if (col.alignRight) th.classList.add("r");
    if (col.cls) th.classList.add(col.cls);
    let btn = null;
    let labelSpan = null;
    let iconSpan = null;
    if (col.sortable) {
      btn = document.createElement("button");
      btn.type = "button";
      btn.className = "th-sort-btn";
      labelSpan = document.createElement("span");
      iconSpan = document.createElement("span");
      iconSpan.style.display = "inline-flex";
      btn.append(labelSpan, iconSpan);
      btn.addEventListener("click", () => toggleSort(col));
      th.appendChild(btn);
    }
    hr.appendChild(th);
    return { col, th, btn, labelSpan, iconSpan };
  });
  thead.appendChild(hr);
  const tbody = document.createElement("tbody");
  table.append(thead, tbody);
  tableWrap.appendChild(table);

  mainContent.append(dock, toolbar, bodyArea);

  // Effect 1: Toolbar, mobile sort, and persistent table header labels/icons
  watchEffect(() => {
    const totalCount = indexState.value.names.length;
    const matchedCount = filteredEntries.value.length;
    const words = normalizedQuery.value;
    const { key, way } = sortBy.value;

    titleEl.textContent = t("pkgList");
    countPill.textContent = words ? `${matchedCount} / ${totalCount}` : String(totalCount);
    clearFilterBtn.textContent = t("clearFilter");
    clearFilterBtn.style.display = words ? "" : "none";

    sortSelect.setAttribute("aria-label", t("sort"));
    for (const { col, opt } of sortOptions) {
      opt.textContent = t(col.label);
      opt.selected = col.key === key;
    }
    sortDirBtn.setAttribute("aria-label", t("sort"));
    sortDirBtn.innerHTML = iconSort(way, 13);

    table.setAttribute("aria-label", t("pkgList"));
    for (const hRef of headerRefs) {
      const { col, th, btn, labelSpan, iconSpan } = hRef;
      if (col.sortable) {
        const isSorted = key === col.key;
        if (isSorted) th.setAttribute("aria-sort", way > 0 ? "ascending" : "descending");
        else th.removeAttribute("aria-sort");
        btn.classList.toggle("active", isSorted);
        labelSpan.textContent = t(col.label);
        iconSpan.innerHTML = iconSort(isSorted ? way : 0, 12);
      } else {
        th.textContent = t(col.label);
      }
    }
  });

  // Effect 2: Empty/auth state cards vs table tbody rows
  watchEffect(() => {
    const st = indexState.value;
    const map = projects.value;
    const allCount = st.names.length;
    const words = normalizedQuery.value;
    const baseEntries = filteredEntries.value;
    const { key, way } = sortBy.value;

    if (st.locked) {
      toolbar.style.display = "none";
      const card = document.createElement("div");
      card.className = "state-card notice";
      card.innerHTML = `<div style="color:var(--accent)">${iconLock(24)}</div>`;
      const h2 = document.createElement("h2");
      h2.className = "state-title";
      h2.textContent = t("signInToSee");
      const signInLink = document.createElement("a");
      signInLink.className = "btn-primary";
      signInLink.href = simple;
      signInLink.textContent = t("signIn");
      card.append(h2, signInLink);
      bodyArea.replaceChildren(card);
      return;
    }

    if (st.failed && !allCount) {
      toolbar.style.display = "none";
      const card = document.createElement("div");
      card.className = "state-card";
      const h2 = document.createElement("h2");
      h2.className = "state-title";
      h2.textContent = t("indexFailed");
      const retryBtn = document.createElement("button");
      retryBtn.type = "button";
      retryBtn.className = "btn-primary";
      retryBtn.innerHTML = `${iconRetry(14)}<span>${t("retry")}</span>`;
      retryBtn.addEventListener("click", () => refreshIndex(true));
      card.append(h2, retryBtn);
      bodyArea.replaceChildren(card);
      return;
    }

    if (!st.loading && allCount === 0) {
      toolbar.style.display = "none";
      const card = document.createElement("div");
      card.className = "state-card";
      const h2 = document.createElement("h2");
      h2.className = "state-title";
      h2.textContent = t("empty");
      card.appendChild(h2);
      bodyArea.replaceChildren(card);
      return;
    }

    toolbar.style.display = "";

    if (!st.loading && baseEntries.length === 0) {
      const card = document.createElement("div");
      card.className = "state-card";
      const h2 = document.createElement("h2");
      h2.className = "state-title";
      h2.textContent = t("noMatch");
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = "btn-ghost";
      btn.textContent = t("clearFilter");
      btn.addEventListener("click", clearQuery);
      card.append(h2, btn);
      bodyArea.replaceChildren(card);
      return;
    }

    const ordered = baseEntries.slice();
    if (key !== "name") {
      ordered.sort((a, b) => {
        const va = map.get(a.name)?.[key] ?? "";
        const vb = map.get(b.name)?.[key] ?? "";
        if (va === vb) return a.name.localeCompare(b.name);
        if (va === "") return 1;
        if (vb === "") return -1;
        return va < vb ? -way : way;
      });
    } else if (way < 0) {
      ordered.reverse();
    }

    const frag = document.createDocumentFragment();
    for (let i = 0; i < ordered.length; i += 1) {
      const { name: pkgName, key: normKey } = ordered[i];
      const facts = map.get(pkgName);
      const tr = document.createElement("tr");
      tr.dataset.pkg = pkgName;

      const tdName = document.createElement("td");
      const a = document.createElement("a");
      a.className = "pkg-name-link";
      a.href = pageOf(pkgName);
      a.setAttribute("data-project-link", "");
      appendParts(a, MarkedName({ name: pkgName, key: normKey, words }));
      tdName.appendChild(a);

      const tdVer = document.createElement("td");
      if (facts?.version) {
        const badge = document.createElement("span");
        badge.className = "badge-ver mono";
        badge.textContent = facts.version;
        tdVer.appendChild(badge);
      } else {
        tdVer.textContent = "—";
        tdVer.className = "cell-muted";
      }

      const tdCount = document.createElement("td");
      tdCount.className = "r mono cell-muted";
      tdCount.textContent = facts?.versions != null ? String(facts.versions) : "—";

      const tdSize = document.createElement("td");
      tdSize.className = "r mono cell-muted hide-md";
      tdSize.textContent = facts?.size != null ? bytes(facts.size) : "—";

      const tdDate = document.createElement("td");
      tdDate.className = "r mono cell-muted hide-sm";
      tdDate.textContent = facts?.day || "—";

      tr.append(tdName, tdVer, tdCount, tdSize, tdDate);
      frag.appendChild(tr);
    }

    tbody.replaceChildren(frag);
    if (bodyArea.firstChild !== tableWrap) {
      bodyArea.replaceChildren(tableWrap);
    }
  });
}
