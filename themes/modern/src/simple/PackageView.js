/* Package detail: persistent release headers, file lists only for open versions. */
import { createCommandDock } from "../components/CommandDock.js";
import { createPin } from "../components/Shortcuts.js";
import { iconChevronDown, iconCopy } from "../components/icons.js";
import { errorKey } from "../lib/api.js";
import { day } from "../lib/format.js";
import { t } from "../lib/i18n.js";
import { installProblem } from "../lib/install.js";
import { versionLabel } from "../lib/release_files.js";
import { parseHash, releaseHash } from "../lib/release_url.js";
import { say } from "../lib/say.js";
import { hist, host, loc, project, simple, untrusted } from "../lib/site.js";
import { ref, watchEffect } from "../lib/state.js";
import { pageButtons } from "./PageButtons.js";
import { mountFileList, translateAction } from "./FileList.js";
import { releaseCopy } from "./ReleaseCopy.js";
import { releaseQueue } from "./ReleaseQueue.js";

export function mountPackageView(ctx, { latest, versions, loadFiles }) {
  const { mainContent } = ctx;
  const cards = new Map();
  const releases = new Map();
  const pageSize = 20;
  let pageStart = 0;
  const initial = latest || versions[0]?.version;
  const expanded = new Set(initial ? [initial] : []);
  const { copy, clearCopy, clearIfInside, translateCopy } = releaseCopy();

  const crumb = document.createElement("nav");
  crumb.className = "breadcrumb";
  const crumbAll = document.createElement("a");
  crumbAll.href = simple;
  crumb.appendChild(crumbAll);

  const header = document.createElement("header");
  header.className = "pkg-header";
  const titleRow = document.createElement("div");
  titleRow.className = "pkg-title-row";
  const h1 = document.createElement("h1");
  h1.className = "pkg-h1";
  h1.textContent = project;
  const latestBadge = document.createElement("span");
  const latestStable = versions.find((row) => row.status === "stable")?.version;
  titleRow.append(h1, createPin(project, ctx.refreshShortcuts));

  const factsRow = document.createElement("div");
  factsRow.className = "pkg-facts tabular";
  const counts = document.createElement("span");
  const updatedFactSpan = document.createElement("span");
  factsRow.append(counts);
  const target = document.createElement("strong");
  target.className = "install-target";
  const warning = document.createElement("div");
  warning.className = "ver-warning";
  warning.setAttribute("role", "alert");
  const unknown = ref(false);
  header.append(titleRow, warning, target, factsRow);

  const toolbar = document.createElement("div");
  toolbar.className = "ver-toolbar";
  toolbar.style.display = versions.length > 1 ? "" : "none";
  const tbLeft = document.createElement("div");
  tbLeft.className = "ver-toolbar-left";
  const search = document.createElement("input");
  search.className = "ver-search";
  search.autocomplete = "off";
  search.spellcheck = false;
  search.addEventListener("input", () => setVersionFilter(""));
  search.addEventListener("keydown", (event) => {
    if (event.isComposing) return;
    if (event.key === "Enter") {
      const item = releases.get(search.value.trim());
      if (item && (!stableOnly.checked || item.status === "stable")) setVersionFilter(item.version);
    } else if (event.key === "Escape" && search.value) {
      event.stopPropagation();
      search.value = "";
      setVersionFilter("");
    }
  });
  if (versions.length >= 10) tbLeft.appendChild(search);

  const verSelect = document.createElement("select");
  verSelect.className = "ctrl-select mono";
  const allOpt = document.createElement("option");
  allOpt.value = "";
  verSelect.appendChild(allOpt);
  verSelect.addEventListener("change", () => setVersionFilter(verSelect.value));

  tbLeft.appendChild(verSelect);

  const stableLabel = document.createElement("label");
  stableLabel.className = "ver-stable";
  const stableOnly = document.createElement("input");
  stableOnly.type = "checkbox";
  stableOnly.addEventListener("change", () => {
    const selected = releases.get(verSelect.value);
    setVersionFilter(stableOnly.checked && selected?.status !== "stable" ? "" : verSelect.value);
  });
  const stableText = document.createElement("span");
  stableLabel.append(stableOnly, stableText);
  if (versions.some((row) => row.status !== "stable")) tbLeft.appendChild(stableLabel);

  const resetVerBtn = document.createElement("button");
  resetVerBtn.type = "button";
  resetVerBtn.className = "link-btn";
  resetVerBtn.addEventListener("click", () => {
    search.value = "";
    stableOnly.checked = false;
    setVersionFilter("");
    verSelect.focus();
  });
  tbLeft.appendChild(resetVerBtn);

  const expandAllBtn = document.createElement("button");
  expandAllBtn.type = "button";
  expandAllBtn.className = "btn-ghost";
  const stop = document.createElement("button");
  stop.type = "button";
  stop.className = "link-btn";
  stop.hidden = true;
  toolbar.append(tbLeft, stop, expandAllBtn);

  const pages = pageButtons(delta => {
    pageStart += pageSize * delta;
    applyFilter("");
    stack.firstElementChild.querySelector("button").focus();
  });
  const stack = document.createElement("div");
  stack.className = "ver-list-stack";
  const noMatches = document.createElement("div");
  noMatches.className = "ver-empty";
  noMatches.setAttribute("role", "status");
  let matches = 0;
  let openMatches = 0;
  let fileCount = 0;
  let newest = null;
  const chevron = document.createElement("span");
  chevron.className = "ver-chevron";
  chevron.setAttribute("aria-hidden", "true");
  chevron.innerHTML = iconChevronDown(14);
  const copyLink = document.createElement("button");
  copyLink.type = "button";
  copyLink.className = "ver-copy-link";
  copyLink.innerHTML = iconCopy(15);

  function badgeFor({ version, status }) {
    const current = version === latest && version !== "其他文件";
    if (status === "yanked") return "yanked";
    if (status === "prerelease") return current ? "latestPrerelease" : "prerelease";
    if (version === latestStable) return "latestStable";
    return current ? "latest" : "";
  }
  for (const row of versions) {
    releases.set(row.version, row);
    fileCount += row.files;
    if (row.updated && (!newest || row.updated > newest)) newest = row.updated;
  }
  // Keep a recommended stable release reachable above a long run of prereleases.
  const latestIndex = latest ? versions.indexOf(releases.get(latest)) : -1;
  if (latestIndex >= pageSize) versions.unshift(...versions.splice(latestIndex, 1));
  const latestKey = latest && badgeFor(releases.get(latest));
  if (latestKey) {
    latestBadge.className = "ver-badge badge-latest mono badge-" + releases.get(latest).status;
    factsRow.prepend(latestBadge);
  }

  function makeCard(row) {
    const { version, files, updated, status } = row;
    const opt = document.createElement("option");
    opt.value = version;
    const card = document.createElement("section");
    card.className = "ver-card collapsed";
    card.dataset.version = version;

    const head = document.createElement("button");
    head.type = "button";
    head.className = "ver-card-head";
    head.setAttribute("aria-expanded", "false");
    const headLeft = document.createElement("span");
    headLeft.className = "ver-card-title";
    const verNumber = document.createElement("span");
    verNumber.className = "ver-number mono";
    headLeft.appendChild(verNumber);

    const badgeKey = badgeFor(row);
    let badge;
    if (badgeKey) {
      badge = document.createElement("span");
      badge.className = "ver-badge";
      if (version === latest) badge.classList.add("badge-latest");
      if (status) badge.classList.add("badge-" + status);
      headLeft.appendChild(badge);
    }

    const headRight = document.createElement("span");
    headRight.className = "ver-card-meta tabular";

    if (updated) {
      const date = new Date(updated);
      const dateSpan = document.createElement("span");
      dateSpan.className = "mono";
      dateSpan.textContent = day(date);
      headRight.appendChild(dateSpan);
    }
    const count = document.createElement("span");
    headRight.append(count, chevron.cloneNode(true));
    head.append(headLeft, headRight);
    const bar = document.createElement("div");
    bar.className = "ver-card-bar";
    const link = copyLink.cloneNode(true);
    bar.append(head, link);
    card.appendChild(bar);
    return { version, files, opt, card, head, link, verNumber, badge, badgeKey, count, problem: installProblem(row) };
  }

  let filters;
  const selectedVer = ref(readHash());
  const dock = createCommandDock({
    storageKey: "pypi_pkg_tool",
    getChoices: () => {
      const item = releases.get(selectedVer.value || initial);
      if (installProblem(item)) return { pip: "", uv: "" };
      const spec = `${project}==${item.release}`;
      return {
        pip: `pip install --extra-index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""} ${spec}`,
        uv: `uv pip install --extra-index-url ${simple}${untrusted ? ` --allow-insecure-host ${host}` : ""} ${spec}`,
      };
    },
  });
  if (newest) factsRow.append(updatedFactSpan);
  mainContent.append(crumb, header, dock, toolbar, noMatches, stack, pages.root);

  function translateChoice(item) {
    const active = item.version === (selectedVer.value || initial);
    item.choose.textContent = t("useVersion", versionLabel(item.version));
    item.choose.hidden = active || Boolean(item.problem);
  }

  function translateStatus(box) {
    const retry = box.querySelector("button");
    box.firstChild.data = t(box.dataset.message);
    if (retry) retry.textContent = t("retry");
  }

  async function showFiles(item, signal) {
    const { box, version } = item;
    box.setAttribute("role", "status");
    let files;
    try {
      files = await loadFiles(version, signal);
    } catch (err) {
      if (signal.aborted) return;
      box.dataset.message = errorKey(err);
      const retry = document.createElement("button");
      retry.type = "button";
      retry.className = "link-btn";
      box.appendChild(retry);
      translateStatus(box);
      return;
    }
    if (signal.aborted) return;
    mountFileList(item, files, (next, typing) => {
      clearCopy();
      filters = next;
      writeHash(typing);
      for (const row of cards.values()) row.filter?.(filters, row === item);
    }, clearIfInside);
    item.filter(filters);
  }

  const { enqueue, pending } = releaseQueue(showFiles, updateStop);

  function setOpen(item, open) {
    if (Boolean(item.box) === open) return;
    item.head.setAttribute("aria-expanded", String(open));
    item.card.classList.toggle("collapsed", !open);
    if (open) {
      item.choose = document.createElement("button");
      item.choose.type = "button";
      item.choose.className = "link-btn ver-use";
      translateChoice(item);
      item.card.append(item.choose);
      item.box = document.createElement("div");
      enqueue(item);
      item.card.appendChild(item.box);
    } else {
      pending.delete(item);
      item.controller?.abort();
      item.controller = null;
      clearIfInside(item.card);
      item.choose.remove();
      item.box.remove();
      item.box = null;
      item.translateFilters = null;
      item.filter = null;
    }
  }

  function updateStop() {
    stop.hidden = true;
    if (selectedVer.value || cards.size < 2) return;
    for (const item of cards.values()) {
      if (item.controller || pending.has(item)) {
        stop.hidden = false;
        break;
      }
    }
  }

  stop.addEventListener("click", () => {
    for (const item of cards.values()) {
      if (!pending.has(item) && !item.controller) continue;
      expanded.delete(item.version);
      setOpen(item, false);
      openMatches--;
    }
    updateBulkLabel();
    expandAllBtn.focus();
  });

  function updateBulkLabel() {
    const keepLatest = cards.has(latest);
    updateStop();
    stop.textContent = t("stopLoading");
    expandAllBtn.textContent = cards.size === openMatches
      ? t(keepLatest ? "collapseOld" : "collapseAll") : t(matches > cards.size ? "expandBatch" : "expandAll", cards.size);
  }

  function translateFilter() {
    const filtered = stableOnly.checked || search.value.trim();
    allOpt.textContent = t(filtered ? "matchingVersions" : "allVersions", matches);
    noMatches.textContent = matches ? "" : t("noVersions");
    pages.translate();
    updateBulkLabel();
  }

  stack.addEventListener("click", (event) => {
    const action = event.target.closest("button, a");
    if (!action) return;
    const item = cards.get(action.closest(".ver-card").dataset.version);
    if (action.matches(".ver-card-head")) {
      const open = !item.box;
      if (!selectedVer.value) {
        if (open) expanded.add(item.version);
        else expanded.delete(item.version);
        openMatches += open ? 1 : -1;
      }
      setOpen(item, open);
      updateBulkLabel();
    } else if (action.matches(".ver-copy-link, .btn-hash")) {
      copy(action, item, filters);
    } else if (action.matches(".ver-use")) {
      setVersionFilter(item.version);
      verSelect.focus();
    } else if (action.matches(".ver-files-status .link-btn")) {
      item.head.focus({ preventScroll: true });
      enqueue(item);
    } else if (action.matches("a[download]")) {
      say(t("downloading", action.download));
    }
  });

  expandAllBtn.addEventListener("click", () => {
    const all = openMatches !== cards.size;
    openMatches = 0;
    for (const item of cards.values()) {
      if (item.card.hidden) continue;
      const open = all || item.version === latest;
      if (open) {
        expanded.add(item.version);
        openMatches++;
      } else expanded.delete(item.version);
      setOpen(item, open);
    }
    updateBulkLabel();
  });

  function applyFilter(version, preserveOpen = false) {
    clearCopy();
    let query = search.value.trim().toLowerCase();
    // A shared link or browser history entry takes priority over local filters.
    if (version) {
      if (!version.toLowerCase().includes(query)) query = search.value = "";
      if (releases.get(version).status !== "stable") stableOnly.checked = false;
    }
    const stable = stableOnly.checked;
    selectedVer.value = version;
    const rows = !query && !stable ? versions : versions.filter(row =>
      (!stable || row.status === "stable") && (!query || row.version.toLowerCase().includes(query)));
    matches = rows.length;
    if (version) pageStart = Math.floor(rows.indexOf(releases.get(version)) / pageSize) * pageSize;
    if (pageStart >= matches) pageStart = 0;
    const shown = rows.slice(pageStart, pageStart + pageSize);
    for (const [key, item] of cards) {
      if (!shown.includes(releases.get(key))) {
        setOpen(item, false);
        item.card.remove();
        cards.delete(key);
      }
    }
    openMatches = 0;
    verSelect.replaceChildren(allOpt);
    for (const row of shown) {
      const item = cards.get(row.version) || makeCard(row);
      cards.set(row.version, item);
      item.card.hidden = Boolean(version && item.version !== version);
      if (!preserveOpen) setOpen(item, !item.card.hidden && (Boolean(version) || expanded.has(item.version)));
      if (item.box) openMatches++;
      translateCard(item);
      stack.append(item.card);
      verSelect.append(item.opt);
    }
    pages.update(pageStart, pageStart + shown.length, matches);
    if (version) pages.root.hidden = true;
    verSelect.value = version;
    verSelect.disabled = !matches;
    resetVerBtn.style.display = version || query || stable ? "" : "none";
    expandAllBtn.style.display = version || cards.size < 2 ? "none" : "";
    translateFilter();
  }

  function readHash() {
    const state = parseHash(loc().hash);
    filters = state.filters;
    unknown.value = state.version !== "" && !releases.has(state.version);
    return unknown.value ? "" : state.version;
  }

  function writeHash(replace = false) {
    const url = new URL(loc().href);
    url.hash = releaseHash(selectedVer.value, filters);
    if (url.href === loc().href) return;
    const history = hist();
    if (replace) history.replaceState(history.state, "", url);
    else history.pushState(history.state, "", url);
  }

  function setVersionFilter(version) {
    const changed = version !== selectedVer.value || unknown.value;
    if (!version && !selectedVer.value) pageStart = 0;
    unknown.value = false;
    applyFilter(version, !changed && Boolean(version));
    if (!changed) return;
    writeHash();
    if (version) say(t("switched", versionLabel(version)));
  }

  window.addEventListener("hashchange", () => {
    const version = readHash();
    applyFilter(version);
    for (const item of cards.values()) item.filter?.(filters);
  });
  applyFilter(selectedVer.value);

  watchEffect(() => {
    crumbAll.textContent = t("backToPackages");
    const version = selectedVer.value || initial;
    const problem = installProblem(releases.get(version));
    dock.hidden = Boolean(problem);
    const label = version ? versionLabel(version) : "";
    warning.textContent = unknown.value ? t("unknownVersion") : "";
    target.textContent = problem ? [label, t(problem)].filter(Boolean).join(" · ") : t("installTarget", label);
    document.title = [project, label, t("site")].filter(Boolean).join(" - ");
    if (latestBadge.parentNode) {
      const key = latestKey;
      latestBadge.textContent = key === "latest" ? t("latestVersion", latest) : `${t(key)} ${latest}`;
    }
    counts.textContent = t("versions", versions.length) + " · " + t("files", fileCount);
    if (newest) updatedFactSpan.textContent = t("updatedAt", day(new Date(newest)));
    verSelect.setAttribute("aria-label", t("chooseVersion"));
    search.placeholder = t("findVersion");
    search.setAttribute("aria-label", search.placeholder);
    stableText.textContent = t("stableOnly");
    resetVerBtn.textContent = t("showAllVersions");
    translateFilter();
    translateCopy();
    for (const item of cards.values()) translateCard(item);
  });

  function translateCard(item) {
    const label = versionLabel(item.version);
    item.card.classList.toggle("is-target", !item.problem && item.version === (selectedVer.value || initial));
    item.link.title = t("copyVersionLink", label);
    item.link.setAttribute("aria-label", item.link.title);
    if (item.badge) item.badge.textContent = t(item.badgeKey);
    const option = item.badge ? `${label} (${item.badge.textContent})` : label;
    if (item.opt.textContent !== option) item.opt.textContent = option;
    if (item.verNumber.textContent !== label) item.verNumber.textContent = label;
    item.count.textContent = t("files", item.files);
    if (!item.box) return;
    translateChoice(item);
    if (item.box.classList.contains("ver-files-status")) translateStatus(item.box);
    else {
      item.box.querySelectorAll(".btn-dl, .btn-hash, .file-details").forEach(translateAction);
      item.translateFilters?.();
      for (const note of item.box.querySelectorAll(".file-yanked")) note.firstChild.data = t("yanked");
    }
  }
}
