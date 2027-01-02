/* Package detail: persistent release headers, file lists only for open versions. */
import { copyText } from "../components/clipboard.js";
import { createCommandDock } from "../components/CommandDock.js";
import { createPin } from "../components/Shortcuts.js";
import FileName from "../components/FileName.js";
import { iconCheck, iconChevronDown, iconCopy, iconDownload, iconFile } from "../components/icons.js";
import { errorKey } from "../lib/api.js";
import { appendParts } from "../lib/dom.js";
import { bytes, day } from "../lib/format.js";
import { filterFiles, fileTags } from "../lib/file_filters.js";
import { t } from "../lib/i18n.js";
import { installProblem } from "../lib/install.js";
import { versionLabel } from "../lib/release_files.js";
import { parseHash, publicUrl, releaseHash } from "../lib/release_url.js";
import { say } from "../lib/say.js";
import { hist, host, loc, project, simple, untrusted } from "../lib/site.js";
import { ref, watchEffect } from "../lib/state.js";
import { pageButtons } from "./PageButtons.js";

const nextFrame = () => new Promise((resolve) => requestAnimationFrame(resolve));

function translateAction(action) {
  if (action.matches(".btn-dl")) {
    action.title = t("downloadWhat", action.download);
    action.setAttribute("aria-label", action.title);
  } else if (action.matches(".file-details")) {
    action.textContent = t("fileDetails");
    action.setAttribute("aria-label", action.textContent + ": " + action.nextElementSibling.download);
  } else {
    const label = action.dataset.label;
    action.setAttribute("aria-label", label ? t(label) : t("copyHash", action.name, action.nextElementSibling.nextElementSibling.download));
    action.lastElementChild.textContent = action.classList.contains("copied") ? t("copied") : label ? t(label) : action.name;
  }
}

function toggleDetails(button, file) {
  const row = button.closest(".file-row");
  const previous = row.querySelector(".file-info");
  button.setAttribute("aria-expanded", String(!previous));
  if (previous) return previous.remove();
  const info = document.createElement("div");
  info.className = "file-info mono";
  const add = (value) => {
    const line = document.createElement("div");
    line.textContent = value;
    info.append(line);
  };
  add(file.name);
  add([file.size != null && file.size + " B", file.upload_time_iso_8601 || file.date?.toISOString()].filter(Boolean).join(" · "));
  if (file.name.endsWith(".whl")) {
    const [python, abi, platform] = file.name.slice(0, -4).split("-").slice(-3);
    add("Python: " + python + " · ABI: " + abi + " · " + platform);
  }
  if (file.hash) add((file.algorithm || "sha256").toUpperCase() + ": " + file.hash);
  for (const [label, value] of [["copyFileName", file.name], ["copyFileUrl", publicUrl(file.href, loc().href).href]]) {
    const copy = document.createElement("button");
    copy.type = "button";
    copy.className = "btn-hash";
    copy.dataset.label = label;
    copy.value = value;
    copy.innerHTML = iconCopy(12) + "<span></span>";
    translateAction(copy);
    info.append(copy);
  }
  row.append(info);
}

function createRowRenderer() {
  // Parse the static icons once. File names and URLs are never interpolated into markup.
  const template = document.createElement("div");
  template.className = "file-row";
  template.innerHTML = `<div class="file-main">
    <span class="file-icon">${iconFile(15)}</span><a class="file-name-link mono"></a>
  </div><div class="file-actions tabular">
    <span class="file-meta mono"><span></span><span></span></span>
    <button type="button" class="btn-hash mono">${iconCopy(12)}<span></span></button>
    <button type="button" class="link-btn file-details" aria-expanded="false"></button>
    <a class="btn-dl">${iconDownload(17)}</a>
  </div>`;

  return (file) => {
    const row = template.cloneNode(true);
    const link = row.querySelector(".file-name-link");
    const [meta, hash, details, download] = row.lastElementChild.children;
    details.onclick = () => toggleDetails(details, file);
    const [size, date] = meta.children;
    link.href = download.href = file.href;
    link.download = download.download = file.name;
    translateAction(details);
    appendParts(link, FileName({ name: file.name }));
    if (file.yanked != null) {
      const note = document.createElement("span");
      note.className = "file-yanked";
      note.append(t("yanked"), file.yanked ? ": " + file.yanked : "");
      link.after(note);
    }
    if (file.size != null) size.textContent = bytes(file.size);
    else size.remove();
    if (file.date) date.textContent = day(file.date);
    else date.remove();
    if (file.hash) {
      hash.name = (file.algorithm || "sha256").toUpperCase();
      hash.value = file.hash;
      hash.title = `${hash.name}: ${file.hash}`;
      hash.lastElementChild.textContent = hash.name;
      translateAction(hash);
    } else {
      hash.remove();
    }
    translateAction(download);
    return row;
  };
}

const filterSelects = [
  ["format", "fileFormat"],
  ["os", "fileOs"],
  ["architecture", "fileArchitecture"],
  ["python", "filePython"],
  ["abi", "fileAbi"],
  ["platform", "filePlatform"],
];

function createFileFilters(files, tags, state, onChange) {
  const wrap = document.createElement("div");
  wrap.className = "file-filter-toolbar";
  const name = document.createElement("input");
  name.type = "text";
  name.setAttribute("role", "searchbox");
  name.autocomplete = "off";
  name.spellcheck = false;
  name.className = "file-filter-name";
  name.value = state.name || "";
  name.addEventListener("input", () => onChange({ ...state, name: name.value }, true));
  wrap.appendChild(name);
  const selects = [];
  const advanced = document.createElement("details");
  const summary = document.createElement("summary");
  advanced.append(summary);
  for (const [key, labelKey] of filterSelects) {
    const values = [...new Set(tags.flatMap(tag => tag[key] ?? tag.platforms.map(p => p[key])))].sort();
    if (values.length < 2 && !state[key]) continue;
    if (state[key] && !values.includes(state[key])) values.push(state[key]);
    const select = document.createElement("select");
    select.className = "file-filter-select mono";
    select.dataset.filter = key;
    const all = document.createElement("option");
    all.value = "";
    select.appendChild(all);
    for (const value of values) {
      const option = document.createElement("option");
      option.value = value;
      option.textContent = value;
      select.appendChild(option);
    }
    select.value = state[key] || "";
    select.addEventListener("change", () => onChange({ ...state, [key]: select.value }));
    (key === "abi" || key === "platform" ? advanced : wrap).appendChild(select);
    selects.push([select, labelKey]);
  }
  const universal = document.createElement("input");
  universal.type = "checkbox";
  advanced.open = Boolean(state.universal || state.platform || state.abi);
  universal.checked = Boolean(state.universal);
  universal.addEventListener("change", () => onChange({ ...state, universal: universal.checked }));
  const text = document.createElement("span");
  if (state.universal || selects.some(([select]) => [...select.options].some(opt => opt.value === "any"))) {
    const label = document.createElement("label");
    label.className = "ver-stable";
    label.append(universal, text);
    advanced.append(label);
  }
  if (advanced.childElementCount > 1) wrap.append(advanced);
  const reset = document.createElement("button");
  reset.type = "button";
  reset.className = "btn-ghost file-filter-reset";
  reset.addEventListener("click", () => onChange({}));
  wrap.appendChild(reset);
  const count = document.createElement("span");
  count.className = "file-filter-count tabular";
  count.setAttribute("role", "status");
  wrap.appendChild(count);
  return {
    wrap,
    set(next) {
      state = next;
      if (name.value !== (state.name || "")) name.value = state.name || "";
      universal.checked = Boolean(state.universal);
      for (const [select] of selects) select.value = state[select.dataset.filter] || "";
    },
    translate(total, matched) {
      summary.textContent = t("advancedFiles");
      text.textContent = t("includeUniversal");
      name.placeholder = t("fileNameFilter");
      name.setAttribute("aria-label", t("fileNameFilter"));
      for (const [select, labelKey] of selects) {
        select.setAttribute("aria-label", t(labelKey));
        select.firstElementChild.textContent = t(labelKey);
        for (const opt of select.options) {
          if (["source", "other", "any"].includes(opt.value)) opt.textContent = t(opt.value);
        }
      }
      reset.textContent = t("fileFilterReset");
      count.textContent = t("filteredFiles", matched, total);
    },
  };
}

export function mountPackageView(ctx, { latest, versions, loadFiles }) {
  const { mainContent } = ctx;
  const cards = new Map();
  const releases = new Map();
  const pageSize = 20;
  let pageStart = 0;
  const initial = latest || versions[0]?.version;
  const expanded = new Set(initial ? [initial] : []);
  let renderRow;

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

  let manual, copied, copyTimer, copyId = 0;
  function clearCopy() {
    copyId++;
    manual?.remove();
    manual = null;
    if (!copied) return;
    clearTimeout(copyTimer);
    copied.classList.remove("copied");
    if (copied.matches(".ver-copy-link")) copied.innerHTML = iconCopy(15);
    else {
      copied.innerHTML = iconCopy(12) + "<span></span>";
      translateAction(copied);
    }
    copied = null;
  }

  async function copy(action, item) {
    clearCopy();
    const id = copyId;
    const link = action === item.link;
    let value = action.value;
    if (link) {
      const url = publicUrl(loc().href);
      url.hash = releaseHash(item.version, filters);
      value = url.href;
    }
    const ok = await copyText(value);
    if (id !== copyId || !action.isConnected || item.card.hidden) return;
    if (!ok) {
      manual = document.createElement("label");
      manual.className = link ? "ver-link-manual" : "hash-manual";
      manual.dataset.message = link ? "copyLinkFailed" : action.dataset.label ? "manualFile" : "copyFailed";
      const input = document.createElement("input");
      input.className = "mono";
      input.readOnly = true;
      input.value = value;
      const message = t(manual.dataset.message);
      manual.append(message, input);
      if (link) action.parentNode.after(manual);
      else action.closest(".file-row").append(manual);
      input.focus();
      input.select();
      say(message);
      return;
    }
    copied = action;
    action.classList.add("copied");
    action.innerHTML = iconCheck(14) + "<span>" + t("copied") + "</span>";
    say(link ? t("copiedVersionLink", versionLabel(item.version)) : t("copiedWhat", action.name || t(action.dataset.label)));
    copyTimer = setTimeout(clearCopy, 1600);
  }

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
    renderRow ??= createRowRenderer();
    box.classList.remove("ver-files-status");
    box.removeAttribute("role");
    box.replaceChildren();
    const results = document.createElement("div");
    results.className = "file-filter-results";
    const limit = 50;
    let offset, matches;
    const filePages = pageButtons(delta => {
      offset += delta * limit;
      draw();
      results.querySelector("a").focus();
    });
    function draw() {
      if (results.contains(copied || manual || null)) clearCopy();
      const batch = document.createDocumentFragment();
      const end = Math.min(offset + limit, matches.length);
      for (let i = offset; i < end; i++) batch.appendChild(renderRow(matches[i]));
      results.replaceChildren(batch);
      box.style.setProperty("--rows", end - offset);
      filePages.update(offset, end, matches.length);
    }
    item.translateFilters = () => {
      controls?.translate(files.length, matches.length);
      filePages.translate();
    };
    box.append(results, filePages.root);
    let controls, tags;
    item.filter = (keep) => {
      const active = Object.values(filters).some(Boolean);
      if (keep && controls) controls.set(filters);
      else {
        controls?.wrap.remove();
        controls = null;
        if (files.length > 1 || active) {
          tags ??= files.map(fileTags);
          controls = createFileFilters(files, tags, filters, (next, typing) => {
            clearCopy();
            filters = next;
            writeHash(typing);
            for (const row of cards.values()) row.filter?.(row === item);
          });
          box.prepend(controls.wrap);
        }
      }
      matches = active ? filterFiles(files, filters, tags) : files;
      offset = 0;
      draw();
      item.translateFilters();
    };
    item.filter();
  }

  // Bound concurrent requests and yield even when every response is cached.
  const pending = new Set();
  let workers = 0;
  async function drain() {
    workers++;
    while (pending.size) {
      const item = pending.values().next().value;
      pending.delete(item);
      const controller = new AbortController();
      item.controller = controller;
      await showFiles(item, controller.signal);
      if (item.controller === controller) item.controller = null;
      updateStop();
      if (pending.size) await nextFrame();
    }
    workers--;
  }

  function enqueue(item) {
    item.box.className = "ver-files ver-files-status";
    item.box.dataset.message = "loading";
    item.box.textContent = t("loading");
    pending.add(item);
    if (workers < 3) drain();
  }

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
      if (item.card.contains(copied || manual || null)) clearCopy();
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
      copy(action, item);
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
    for (const item of cards.values()) item.filter?.();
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
    if (manual) manual.firstChild.data = t(manual.dataset.message);
    if (copied) copied.lastElementChild.textContent = t("copied");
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
