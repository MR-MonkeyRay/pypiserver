/* Directory workspace shared by Home (/) and Simple Index (/simple/).
   Shares pre-indexed search results from AppShell
   and keeps <table>/<thead> persistent so sorting preserves keyboard focus. */
import { errorKey, loadPage } from "../lib/api.js";
import { directoryPage, directoryRows, directoryUrl, pageSize } from "../lib/directory.js";
import { appendParts, node } from "../lib/dom.js";
import { bytes } from "../lib/format.js";
import { language, t } from "../lib/i18n.js";
import { relativeTime } from "../lib/relative_time.js";
import { say } from "../lib/say.js";
import { hist, loc, pageOf, parseSearch, simple } from "../lib/site.js";
import { ref, watchEffect } from "../lib/state.js";
import MarkedName from "./MarkedName.js";
import { copyText } from "./clipboard.js";
import { iconChevronDown, iconCopy, iconLock, iconRetry, iconSort } from "./icons.js";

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
    favorites,
    normalizedQuery,
    filteredEntries,
    indexState,
    projects,
    refreshIndex,
    clearQuery,
  } = ctx;
  const readScope = () => hist().state?.directory?.scope || "all";
  const scope = ref(readScope());
  const newest = { key: "time", way: -1 };
  const sortBy = ref({ key: "name", way: 1 });
  try {
    const saved = JSON.parse(localStorage.getItem("pypi_directory_sort"));
    if (COLUMNS.some((c) => c.sortable && c.key === saved?.key) && [1, -1].includes(saved.way)) {
      sortBy.value = saved;
    }
  } catch {}

  const setSort = (col, way = col.firstWay) => {
    if (scope.value === "updated") scope.value = "all";
    sortBy.value = { key: col.key, way };
    try {
      localStorage.setItem("pypi_directory_sort", JSON.stringify(sortBy.value));
    } catch {}
    say(t(way > 0 ? "sortedUp" : "sortedDown", t(col.label)));
  };
  const toggleSort = (col) => {
    const cur = activeSort();
    setSort(col, cur.key === col.key ? -cur.way : col.firstWay);
  };

  const activeSort = () => scope.value === "updated" ? newest : sortBy.value;
  const needsAll = () => scope.value === "favorites" || activeSort().key !== "name";
  refreshIndex(false, needsAll());
  const resetFilters = () => {
    scope.value = "all";
    clearQuery();
  };

  const toolbar = node("div", "sec-toolbar");
  const titleGroup = node("div", "sec-title-group");
  const titleEl = node("h1", "sec-title");
  const countPill = node("span", "count-pill tabular");
  const clearFilterBtn = node("button", "link-btn");
  clearFilterBtn.addEventListener("click", resetFilters);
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

  const sortDirBtn = node("button", "btn-ghost");
  sortDirBtn.addEventListener("click", () => {
    toggleSort(COLUMNS.find((c) => c.key === activeSort().key));
  });
  mobileSort.append(sortSelect, sortDirBtn);
  controls.append(mobileSort);
  const views = node("div", "directory-views");
  const buttons = ["all", "favorites", "updated"].map(id => {
    const btn = node("button", "btn-ghost");
    btn.dataset.view = id;
    btn.onclick = () => { scope.value = id; };
    views.append(btn);
    return btn;
  });
  const copy = node("button", "btn-ghost copy-index");
  copy.innerHTML = iconCopy(14);
  const copyLabel = node("span");
  copy.append(copyLabel);
  const manual = node("label", "cmd-manual");
  const url = node("input");
  url.readOnly = true;
  url.value = simple;
  let timer;
  copy.onclick = async () => {
    const ok = await copyText(simple);
    manual.remove();
    clearTimeout(timer);
    if (!ok) {
      manual.replaceChildren(t("copyLinkFailed"), url);
      toolbar.append(manual);
      url.select();
      return;
    }
    say(t("copiedWhat", copy.title));
    copyLabel.textContent = t("copied");
    timer = setTimeout(() => { copyLabel.textContent = copy.title; }, 1600);
  };
  views.append(copy);
  toolbar.append(titleGroup, controls, views);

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
      btn = node("button", "th-sort-btn");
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
  const caption = table.createCaption();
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

  const params = () => new URLSearchParams(loc().search);
  const narrow = matchMedia("(max-width: 879px)");
  const scroller = () => narrow.matches ? document.scrollingElement : ctx.mainPane;
  let text = ctx.query.value;
  let requested = params().get("page");
  let offset = 0;
  let returning = false;
  let top = hist().state?.directory?.top;
  const save = (push, url, top) => {
    const directory = { top, scope: scope.value };
    try {
      hist()[push ? "pushState" : "replaceState"]({ ...hist().state, directory }, "", url);
    } catch { /* History can be unavailable in an embedded preview. */ }
  };
  const remember = () => save(false, loc().href, scroller().scrollTop);
  const navigate = (page, push = false) => {
    requested = page;
    top = null;
    const url = directoryUrl(loc().href, text, page);
    if (push) remember();
    save(push, url);
  };
  hist().scrollRestoration = "manual";
  window.addEventListener("pagehide", remember);
  document.addEventListener("scrollend", remember);
  ctx.mainPane.addEventListener("scrollend", remember);
  watchEffect(() => {
    const value = ctx.query.value;
    if (text === value) return;
    const before = parseSearch(text);
    const after = parseSearch(value);
    text = value;
    if (returning) return;
    if (before.key === after.key && before.version === after.version) {
      save(false, directoryUrl(loc().href, text, offset / pageSize + 1), scroller().scrollTop);
    } else navigate(1, offset > 0);
  });
  const jump = (value) => {
    const page = directoryPage(value, entries.length);
    if (page !== offset / pageSize + 1) {
      navigate(page, true);
      offset = (page - 1) * pageSize;
      renderPage();
      toolbar.scrollIntoView({ block: "start" });
      tbody.querySelector("a").focus({ preventScroll: true });
      say(pagers[0].range.textContent);
    }
    for (const pager of pagers) pager.input.value = page;
  };
  const pagers = [controls, bodyArea].map((parent) => {
    const nav = node("nav", "directory-pages tabular");
    const range = node("span");
    const form = node("form");
    form.noValidate = true;
    const input = node("input", "ctrl-select page-number");
    input.type = "number";
    input.inputMode = "numeric";
    input.autocomplete = "off";
    input.min = 1;
    const pages = node("span");
    const go = node("button", "link-btn");
    go.type = "submit";
    form.append(input, pages, go);
    form.onsubmit = (event) => {
      event.preventDefault();
      jump(input.value || offset / pageSize + 1);
    };
    const step = (delta) => {
      const button = node("button", "btn-ghost");
      button.innerHTML = iconChevronDown(14);
      button.addEventListener("click", () => jump(offset / pageSize + 1 + delta));
      return button;
    };
    const prev = step(-1);
    const next = step(1);
    nav.append(prev, form, range, next);
    parent.appendChild(nav);
    return { nav, prev, range, next, input, pages, go };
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
    const { key, way } = activeSort();
    for (const btn of buttons) {
      const id = btn.dataset.view;
      btn.textContent = t(id === "favorites" ? id : `view_${id}`);
      btn.setAttribute("aria-pressed", String(scope.value === id));
    }
    copyLabel.textContent = copy.title = t("copyIndex");
    copy.setAttribute("aria-label", copy.title);
    for (const cell of tbody.querySelectorAll("[data-label]")) cell.dataset.label = t("versions", Number(cell.textContent));
    if (manual.isConnected) manual.firstChild.data = t("copyLinkFailed");
    caption.textContent = t("fileFacts");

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
    for (const { nav, prev, next, input, go } of pagers) {
      input.setAttribute("aria-label", t("pageNumber"));
      go.textContent = t("pageGo");
      nav.setAttribute("aria-label", t(nav === pagers[0].nav ? "pagesTop" : "pagesBottom"));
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

  let controller;
  let state, source, pins, entries, order, words, rowAt, cardLocale, map;
  const refresh = watchEffect(() => {
    if (returning) return;
    const st = indexState.value;
    const allCount = st.names.length;
    const query = normalizedQuery.value.key;
    const baseEntries = filteredEntries.value;
    const sort = activeSort();
    const selected = scope.value === "favorites" ? favorites.value : null;
    if (st.paged && !st.loading && needsAll()) {
      refreshIndex(true, true);
      return;
    }
    // The API publishes metadata before the corresponding names arrive in the shell.
    const facts = st.loading || st.paged ? null : projects.value;
    // Both source and derived search results notify synchronously. Refresh a card
    // on language change, but leave the table's links and focus alone.
    const unchanged = state === st && source === baseEntries && order === sort && (st.paged || map === facts) && selected === pins;
    if (unchanged && (rowAt || cardLocale === language.value)) return;
    controller?.abort();
    const reset = order && (query !== words || sort !== order || Boolean(selected) !== Boolean(pins));
    if (reset) {
      if (query === words) navigate(1);
      toolbar.scrollIntoView({ block: "nearest" });
    }
    state = st;
    map = facts;
    source = baseEntries;
    pins = selected;
    entries = pins ? source.filter(item => pins.has(item.name)) : source;
    const page = directoryPage(requested, entries.length);
    offset = (page - 1) * pageSize;
    if (!st.loading && !st.failed && !st.locked && requested != null && String(requested) !== String(page)) navigate(page);
    order = sort;
    words = query;
    cardLocale = language.value;
    rowAt = null;
    dates.length = 0;

    countPill.textContent = words || pins ? `${entries.length} / ${allCount}` : String(allCount);
    clearFilterBtn.style.display = words || pins ? "" : "none";
    for (const { nav } of pagers) nav.hidden = entries.length <= pageSize;
    if (st.loading) {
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

    if (st.failed) {
      toolbar.style.display = "none";
      const card = node("div", "state-card");
      const h2 = node("h2", "state-title");
      h2.textContent = t(st.message || "indexFailed");
      const retryBtn = node("button", "btn-primary");
      retryBtn.innerHTML = `${iconRetry(14)}<span>${t("retry")}</span>`;
      retryBtn.addEventListener("click", () => refreshIndex(true, needsAll()));
      const full = node("a", "link-btn");
      full.href = simple + "?full=1";
      full.textContent = t("pkgList");
      card.append(h2, retryBtn, full);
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

    if (!st.loading && entries.length === 0) {
      const card = node("div", "state-card");
      const h2 = node("h2", "state-title");
      h2.textContent = t(pins && !words ? "noPins" : "noMatch");
      const btn = node("button", "btn-ghost");
      btn.textContent = t("clearFilter");
      btn.addEventListener("click", resetFilters);
      card.append(h2, btn);
      bodyArea.replaceChildren(card);
      return;
    }

    rowAt = directoryRows(entries, map, order);
    renderPage();
    if (bodyArea.firstChild !== tableWrap) {
      bodyArea.replaceChildren(tableWrap, pagers[1].nav);
    }
    if (!st.loading && top != null) {
      scroller().scrollTop = top;
      top = null;
    }
  });

  window.addEventListener("popstate", () => {
    returning = true;
    scope.value = readScope();
    const search = params();
    requested = search.get("page");
    top = hist().state?.directory?.top ?? 0;
    ctx.setQueryValue(search.get("q") || "");
    returning = false;
    order = null;
    refresh();
  });

  function renderPage(loaded = false) {
    if (state.paged && !loaded) {
      controller?.abort();
      controller = new AbortController();
      const { signal } = controller;
      map = null;
      const fail = error => {
        if (!signal.aborted) indexState.value = { ...state, failed: true, message: errorKey(error, "indexFailed") };
      };
      // A pin selects just the exact hit, ranked first in ascending order.
      const pin = entries[0]?.version;
      loadPage(words, offset, pin ? 1 : pageSize, pin ? 1 : order.way, signal).then(rows => {
        if (signal.aborted) return;
        map = new Map(Object.entries(rows));
        for (let i = offset; i < Math.min(offset + pageSize, entries.length); i++) {
          if (!map.has(rowAt(i).name)) return fail();
        }
        renderPage(true);
      }, fail);
    }
    const focused = tbody.contains(document.activeElement) ? document.activeElement.closest("tr").dataset.pkg : null;
    let restoreFocus;
    const end = Math.min(offset + pageSize, entries.length);
    for (const { prev, range, next, input, pages } of pagers) {
      if (!loaded) input.value = offset / pageSize + 1;
      input.max = Math.ceil(entries.length / pageSize);
      pages.textContent = `/ ${input.max}`;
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
      if (facts?.versions != null) tdCount.dataset.label = t("versions", facts.versions);
      tdCount.textContent = facts?.versions != null ? String(facts.versions) : "—";

      const tdSize = node("td", "r mono cell-muted hide-md");
      tdSize.textContent = facts?.size != null ? bytes(facts.size) : "—";

      const tdDate = node("td", "r tabular cell-muted hide-sm");
      const stamp = facts?.upload_time_iso_8601 && Date.parse(facts.upload_time_iso_8601);
      if (Number.isFinite(stamp)) {
        const time = node("time");
        time.dateTime = facts.upload_time_iso_8601;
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
