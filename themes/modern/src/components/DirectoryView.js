/* Directory workspace shared by Home (/) and Simple Index (/simple/).
   Shares pre-indexed search results from AppShell
   and keeps <table>/<thead> persistent so sorting preserves keyboard focus. */
import { directoryRows } from "../lib/directory.js";
import { appendParts, node } from "../lib/dom.js";
import { bytes } from "../lib/format.js";
import { language, t } from "../lib/i18n.js";
import { relativeTime } from "../lib/relative_time.js";
import { say } from "../lib/say.js";
import { loc, pageOf, simple } from "../lib/site.js";
import { ref, watchEffect } from "../lib/state.js";
import MarkedName from "./MarkedName.js";
import { iconChevronDown, iconLock, iconRetry, iconSort } from "./icons.js";

const PAGE_SIZE = 100;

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
  try {
    const saved = JSON.parse(localStorage.getItem("pypi_directory_sort"));
    if (COLUMNS.some((c) => c.sortable && c.key === saved?.key) && [1, -1].includes(saved.way)) {
      sortBy.value = saved;
    }
  } catch {}

  const setSort = (col, way = col.firstWay) => {
    sortBy.value = { key: col.key, way };
    try {
      localStorage.setItem("pypi_directory_sort", JSON.stringify(sortBy.value));
    } catch {}
    say(t(way > 0 ? "sortedUp" : "sortedDown", t(col.label)));
  };
  const toggleSort = (col) => {
    const cur = sortBy.value;
    setSort(col, cur.key === col.key ? -cur.way : col.firstWay);
  };

  const toolbar = node("div", "sec-toolbar");
  const titleGroup = node("div", "sec-title-group");
  const titleEl = node("h1", "sec-title");
  const countPill = node("span", "count-pill tabular");
  const clearFilterBtn = node("button");
  clearFilterBtn.type = "button";
  clearFilterBtn.className = "link-btn";
  clearFilterBtn.addEventListener("click", clearQuery);
  titleGroup.append(titleEl, countPill, clearFilterBtn);

  const controls = node("div", "directory-controls");
  const mobileSort = node("div", "mobile-sort");
  const sortSelect = node("select", "ctrl-select");
  const sortOptions = COLUMNS.filter((c) => c.sortable).map((col) => {
    const opt = node("option");
    opt.value = col.key;
    sortSelect.appendChild(opt);
    return { col, opt };
  });
  sortSelect.addEventListener("change", () => {
    const col = COLUMNS.find((c) => c.key === sortSelect.value);
    setSort(col);
  });

  const sortDirBtn = node("button");
  sortDirBtn.type = "button";
  sortDirBtn.className = "btn-ghost";
  sortDirBtn.addEventListener("click", () => {
    toggleSort(COLUMNS.find((c) => c.key === sortBy.value.key));
  });
  mobileSort.append(sortSelect, sortDirBtn);
  controls.append(mobileSort);
  toolbar.append(titleGroup, controls);

  const bodyArea = node("div");
  bodyArea.addEventListener("click", (e) => {
    if (e.target.closest("a, button") || e.metaKey || e.ctrlKey || e.shiftKey) return;
    const tr = e.target.closest("tr[data-pkg]");
    if (tr) loc().href = tr.querySelector("a").href;
  });

  // Persistent table shell preserves focus on sort header buttons
  const tableWrap = node("div", "table-card");
  const table = node("table", "reg-table");
  const thead = node("thead");
  const hr = node("tr");
  const headerRefs = COLUMNS.map((col) => {
    const th = node("th");
    th.scope = "col";
    if (col.alignRight) th.classList.add("r");
    if (col.cls) th.classList.add(col.cls);
    let btn = null;
    let labelSpan = null;
    let iconSpan = null;
    if (col.sortable) {
      btn = node("button");
      btn.type = "button";
      btn.className = "th-sort-btn";
      labelSpan = node("span");
      iconSpan = node("span");
      iconSpan.style.display = "inline-flex";
      btn.append(labelSpan, iconSpan);
      btn.addEventListener("click", () => toggleSort(col));
      th.appendChild(btn);
    }
    hr.appendChild(th);
    return { col, th, btn, labelSpan, iconSpan };
  });
  thead.appendChild(hr);
  const tbody = node("tbody");
  table.append(thead, tbody);
  tableWrap.appendChild(table);

  const compact = node("label", "directory-compact");
  const check = node("input");
  check.type = "checkbox";
  const compactText = node("span");
  compact.append(check, compactText);
  controls.appendChild(compact);
  try {
    check.checked = localStorage.getItem("pypi_directory_compact") === "true";
  } catch {}
  table.classList.toggle("compact", check.checked);
  check.addEventListener("change", () => {
    table.classList.toggle("compact", check.checked);
    try {
      localStorage.setItem("pypi_directory_compact", String(check.checked));
    } catch {}
  });

  let offset = 0;
  const pagers = [controls, bodyArea].map((parent) => {
    const nav = node("nav", "directory-pages tabular");
    const range = node("span");
    const step = (delta) => {
      const button = node("button", "btn-ghost");
      button.type = "button";
      button.innerHTML = iconChevronDown(14);
      button.addEventListener("click", () => {
        offset += delta * PAGE_SIZE;
        renderPage();
        toolbar.scrollIntoView({ block: "start" });
        tbody.querySelector("a").focus({ preventScroll: true });
        say(range.textContent);
      });
      return button;
    };
    const prev = step(-1);
    const next = step(1);
    nav.append(prev, range, next);
    parent.appendChild(nav);
    return { nav, prev, range, next };
  });

  const dates = [];
  let relative, exact;
  const updateDates = () => {
    const now = Date.now();
    for (const { time, stamp } of dates) {
      const text = relativeTime(relative, (stamp - now) / 1000);
      if (time.textContent !== text) time.textContent = text;
    }
  };
  watchEffect(() => {
    relative = new Intl.RelativeTimeFormat(language.value, { style: "short", numeric: "always" });
    exact = new Intl.DateTimeFormat(language.value, { dateStyle: "medium", timeStyle: "medium" });
    for (const { time, stamp } of dates) time.title = exact.format(stamp);
    updateDates();
    compactText.textContent = t("compactRows");
  });
  const refreshDates = () => {
    if (!document.hidden && dates.length) updateDates();
  };
  setInterval(refreshDates, 60000);
  document.addEventListener("visibilitychange", refreshDates);

  mainContent.append(toolbar, bodyArea);

  // Search and paging leave header controls and their focus intact.
  watchEffect(() => {
    const { key, way } = sortBy.value;

    titleEl.textContent = t("pkgList");
    clearFilterBtn.textContent = t("clearFilter");

    sortSelect.setAttribute("aria-label", t("sort"));
    for (const { col, opt } of sortOptions) {
      opt.textContent = t(col.label);
      opt.selected = col.key === key;
    }
    sortDirBtn.title = t(way > 0 ? "orderDesc" : "orderAsc");
    sortDirBtn.setAttribute("aria-label", sortDirBtn.title);
    sortDirBtn.innerHTML = iconSort(way, 13);
    for (const { nav, prev, next } of pagers) {
      nav.setAttribute("aria-label", t("pkgList"));
      prev.title = t("previousPage");
      next.title = t("nextPage");
      prev.setAttribute("aria-label", prev.title);
      next.setAttribute("aria-label", next.title);
    }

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

  let state, entries, order, words, rowAt, cardLocale, map;
  watchEffect(() => {
    const st = indexState.value;
    const allCount = st.names.length;
    const query = normalizedQuery.value.key;
    const baseEntries = filteredEntries.value;
    const sort = sortBy.value;
    // The API publishes metadata before the corresponding names arrive in the shell.
    const facts = st.loading ? null : projects.value;
    // Both source and derived search results notify synchronously. Refresh a card
    // on language change, but leave the table's links and focus alone.
    const unchanged = state === st && entries === baseEntries && order === sort && map === facts;
    if (unchanged && (rowAt || cardLocale === language.value)) return;
    const reset = query !== words || sort !== order;
    if (reset && order) toolbar.scrollIntoView({ block: "nearest" });
    offset = reset || offset >= baseEntries.length ? 0 : offset;
    state = st;
    map = facts;
    entries = baseEntries;
    order = sort;
    words = query;
    cardLocale = language.value;
    rowAt = null;
    dates.length = 0;

    countPill.textContent = words ? `${entries.length} / ${allCount}` : String(allCount);
    clearFilterBtn.style.display = words ? "" : "none";
    for (const { nav } of pagers) nav.hidden = entries.length <= PAGE_SIZE;
    if (st.loading && (sort.key !== "name" || !entries.length)) {
      for (const { nav } of pagers) nav.hidden = true;
      const loading = node("p", "dir-note");
      loading.setAttribute("role", "status");
      loading.textContent = t("loading");
      bodyArea.replaceChildren(loading);
      return;
    }

    if (st.locked) {
      toolbar.style.display = "none";
      const card = node("div", "state-card notice");
      card.innerHTML = `<div style="color:var(--accent)">${iconLock(24)}</div>`;
      const h2 = node("h2", "state-title");
      h2.textContent = t("signInToSee");
      const signInLink = node("a", "btn-primary");
      signInLink.href = simple;
      signInLink.textContent = t("signIn");
      card.append(h2, signInLink);
      bodyArea.replaceChildren(card);
      return;
    }

    if (st.failed && !allCount) {
      toolbar.style.display = "none";
      const card = node("div", "state-card");
      const h2 = node("h2", "state-title");
      h2.textContent = t(st.message || "indexFailed");
      const retryBtn = node("button");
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
      const card = node("div", "state-card");
      const h2 = node("h2", "state-title");
      h2.textContent = t("empty");
      card.appendChild(h2);
      bodyArea.replaceChildren(card);
      return;
    }

    toolbar.style.display = "";

    if (!st.loading && baseEntries.length === 0) {
      const card = node("div", "state-card");
      const h2 = node("h2", "state-title");
      h2.textContent = t("noMatch");
      const btn = node("button");
      btn.type = "button";
      btn.className = "btn-ghost";
      btn.textContent = t("clearFilter");
      btn.addEventListener("click", clearQuery);
      card.append(h2, btn);
      bodyArea.replaceChildren(card);
      return;
    }

    rowAt = directoryRows(entries, map, order);
    renderPage();
    if (bodyArea.firstChild !== tableWrap) {
      bodyArea.replaceChildren(tableWrap, pagers[1].nav);
    }
  });

  function renderPage() {
    const focused = tbody.contains(document.activeElement) ? document.activeElement.closest("tr").dataset.pkg : null;
    let restoreFocus;
    const end = Math.min(offset + PAGE_SIZE, entries.length);
    for (const { prev, range, next } of pagers) {
      prev.disabled = !offset;
      next.disabled = end === entries.length;
      range.textContent = `${offset + 1}–${end} / ${entries.length}`;
    }
    dates.length = 0;
    const frag = document.createDocumentFragment();
    for (let i = offset; i < end; i += 1) {
      const { name: pkgName, key: normKey, version } = rowAt(i);
      const facts = map?.get(pkgName);
      const tr = node("tr");
      tr.dataset.pkg = pkgName;

      const tdName = node("td");
      const a = node("a", "pkg-name-link");
      if (pkgName === focused) restoreFocus = a;
      a.href = pageOf(pkgName, version);
      a.setAttribute("data-project-link", "");
      appendParts(a, MarkedName({ name: pkgName, key: normKey, words }));
      tdName.appendChild(a);

      const tdVer = node("td");
      if (facts?.version) {
        const badge = node("span", "badge-ver mono");
        badge.textContent = facts.version;
        tdVer.appendChild(badge);
      } else {
        tdVer.textContent = "—";
        tdVer.className = "cell-muted";
      }

      const tdCount = node("td", "r mono cell-muted");
      tdCount.textContent = facts?.versions != null ? String(facts.versions) : "—";

      const tdSize = node("td", "r mono cell-muted hide-md");
      tdSize.textContent = facts?.size != null ? bytes(facts.size) : "—";

      const tdDate = node("td", "r tabular cell-muted hide-sm");
      const stamp = facts?.time && Date.parse(facts.time);
      if (Number.isFinite(stamp)) {
        const time = node("time");
        time.dateTime = facts.time;
        time.title = exact.format(stamp);
        tdDate.appendChild(time);
        dates.push({ time, stamp });
      } else {
        tdDate.textContent = "—";
      }

      tr.append(tdName, tdVer, tdCount, tdSize, tdDate);
      frag.appendChild(tr);
    }

    updateDates();
    tbody.replaceChildren(frag);
    restoreFocus?.focus({ preventScroll: true });
  }
}
