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
      const item = cards.get(search.value.trim());
      if (item && !item.opt.disabled) setVersionFilter(item.version);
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
    const selected = cards.get(verSelect.value);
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
  toolbar.append(tbLeft, expandAllBtn);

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

  for (const row of versions) {
    const { version, release, files, updated, status } = row;
    fileCount += files;
    const opt = document.createElement("option");
    opt.value = version;
    verSelect.appendChild(opt);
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

    const isLatest = version === latest && version !== "其他文件";
    let badgeKey = isLatest ? "latest" : null;
    if (status === "yanked") badgeKey = "yanked";
    else if (status === "prerelease") badgeKey = isLatest ? "latestPrerelease" : "prerelease";
    else if (version === latestStable) badgeKey = "latestStable";
    let badge;
    if (badgeKey) {
      badge = document.createElement("span");
      badge.className = "ver-badge";
      if (isLatest) badge.classList.add("badge-latest");
      if (status) badge.classList.add(`badge-${status}`);
      headLeft.appendChild(badge);
      if (isLatest) {
        latestBadge.className = `${badge.className} mono`;
        factsRow.prepend(latestBadge);
      }
    }

    const headRight = document.createElement("span");
    headRight.className = "ver-card-meta tabular";

    if (updated) {
      const date = new Date(updated);
      const dateSpan = document.createElement("span");
      dateSpan.className = "mono";
      dateSpan.textContent = day(date);
      headRight.appendChild(dateSpan);
      if (!newest || date > newest) newest = date;
    }
    const count = document.createElement("span");
    headRight.append(count, chevron.cloneNode(true));
    head.append(headLeft, headRight);
    const bar = document.createElement("div");
    bar.className = "ver-card-bar";
    const link = copyLink.cloneNode(true);
    bar.append(head, link);
    card.appendChild(bar);
    stack.appendChild(card);
    cards.set(version, { version, release, status, files, opt, card, head, link, verNumber, badge, badgeKey, count, problem: installProblem(row) });
  }

  let filters;
  const selectedVer = ref(readHash());
  const dock = createCommandDock({
    storageKey: "pypi_pkg_tool",
    getChoices: () => {
      const release = cards.get(selectedVer.value || latest)?.release;
      const spec = release && /^[\da-z.!_+-]+$/i.test(release) ? `${project}==${release}` : project;
      return {
        pip: `pip install --extra-index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""} ${spec}`,
        uv: `uv pip install --extra-index-url ${simple}${untrusted ? ` --allow-insecure-host ${host}` : ""} ${spec}`,
      };
    },
  });
  if (newest) factsRow.append(updatedFactSpan);
  mainContent.append(crumb, header, dock, toolbar, noMatches, stack);

  let manualLink;
  async function copyVersionLink(item) {
    const url = publicUrl(loc().href);
    url.hash = releaseHash(item.version, filters);
    const ok = await copyText(url.href);
    if (!item.link.isConnected || item.card.hidden) return;
    manualLink?.remove();
    manualLink = null;
    clearTimeout(item.linkTimer);
    if (!ok) {
      item.link.innerHTML = iconCopy(15);
      manualLink = document.createElement("label");
      manualLink.className = "ver-link-manual";
      const input = document.createElement("input");
      input.className = "mono";
      input.readOnly = true;
      input.value = url.href;
      manualLink.append(t("copyLinkFailed"), input);
      item.link.parentNode.after(manualLink);
      input.focus();
      input.select();
      return;
    }
    item.link.innerHTML = iconCheck(15);
    say(t("copiedVersionLink", versionLabel(item.version)));
    item.linkTimer = setTimeout(() => { item.link.innerHTML = iconCopy(15); }, 1600);
  }

  let copied = null;
  let copyTimer;
  function clearCopy() {
    if (!copied) return;
    clearTimeout(copyTimer);
    copied.classList.remove("copied");
    copied.innerHTML = `${iconCopy(12)}<span></span>`;
    translateAction(copied);
    copied = null;
  }

  async function copyHash(action) {
    const ok = await copyText(action.value);
    if (!action.isConnected) return;
    clearCopy();
    const row = action.closest(".file-row");
    row.querySelector(".hash-manual")?.remove();
    if (!ok) {
      const label = document.createElement("label");
      label.className = "hash-manual";
      const input = document.createElement("input");
      input.className = "mono";
      input.readOnly = true;
      input.value = action.value;
      label.dataset.message = action.dataset.label ? "manualFile" : "copyFailed";
      label.append(t(label.dataset.message), input);
      row.appendChild(label);
      input.focus();
      input.select();
      return;
    }
    copied = action;
    action.classList.add("copied");
    action.innerHTML = `${iconCheck(12)}<span>${t("copied")}</span>`;
    say(t("copiedWhat", action.name || t(action.dataset.label)));
    copyTimer = setTimeout(clearCopy, 1600);
  }

  function translateChoice(item) {
    const active = item.version === (selectedVer.value || initial);
    item.choose.textContent = t(item.problem || (active ? "installTarget" : "useVersion"), versionLabel(item.version));
    item.choose.disabled = active || Boolean(item.problem);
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
    box.style.setProperty("--rows", files.length);
    box.classList.remove("ver-files-status");
    box.removeAttribute("role");
    box.replaceChildren();
    let generation = 0;
    const results = document.createElement("div");
    results.className = "file-filter-results";
    async function render(visible) {
      const current = ++generation;
      if (copied && results.contains(copied)) clearCopy();
      results.replaceChildren();
      item.translateFilters = controls && (() => controls.translate(files.length, visible.length));
      item.translateFilters?.();
      for (let i = 0; i < visible.length;) {
        const batch = document.createDocumentFragment();
        const end = Math.min(i + 64, visible.length);
        while (i < end) batch.appendChild(renderRow(visible[i++]));
        results.appendChild(batch);
        if (i < visible.length) {
          await nextFrame();
          if (current !== generation || item.box !== box) return;
        }
      }
    }
    box.append(results);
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
            filters = next;
            writeHash(typing);
            for (const row of cards.values()) row.filter?.(row === item);
          });
          box.prepend(controls.wrap);
        }
      }
      return render(active ? filterFiles(files, filters, tags) : files);
    };
    await item.filter();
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
      if (copied && item.box.contains(copied)) clearCopy();
      item.choose.remove();
      item.box.remove();
      item.box = null;
      item.translateFilters = null;
      item.filter = null;
    }
  }

  function updateBulkLabel() {
    const keepLatest = latest && !cards.get(latest).card.hidden;
    expandAllBtn.textContent = matches === openMatches
      ? t(keepLatest ? "collapseOld" : "collapseAll") : t("expandAll", matches);
  }

  function translateFilter() {
    const filtered = stableOnly.checked || search.value.trim();
    allOpt.textContent = t(filtered ? "matchingVersions" : "allVersions", matches);
    noMatches.textContent = matches ? "" : t("noVersions");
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
        updateBulkLabel();
      }
      setOpen(item, open);
    } else if (action.matches(".ver-copy-link")) {
      copyVersionLink(item);
    } else if (action.matches(".ver-use")) {
      setVersionFilter(item.version);
      verSelect.focus();
    } else if (action.matches(".ver-files-status .link-btn")) {
      item.head.focus({ preventScroll: true });
      enqueue(item);
    } else if (action.matches(".btn-hash")) {
      copyHash(action);
    } else if (action.matches("a[download]")) {
      say(t("downloading", action.download));
    }
  });

  expandAllBtn.addEventListener("click", () => {
    const all = openMatches !== matches;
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
    let query = search.value.trim().toLowerCase();
    // A shared link or browser history entry takes priority over local filters.
    if (version) {
      if (!version.toLowerCase().includes(query)) query = search.value = "";
      if (cards.get(version).status !== "stable") stableOnly.checked = false;
    }
    const stable = stableOnly.checked;
    selectedVer.value = version;
    matches = openMatches = 0;
    for (const item of cards.values()) {
      const excluded = (stable && item.status !== "stable")
        || (query !== "" && !item.version.toLowerCase().includes(query));
      if (item.opt.disabled !== excluded) item.opt.hidden = item.opt.disabled = excluded;
      const hidden = excluded || (version !== "" && item.version !== version);
      if (item.card.hidden !== hidden) item.card.hidden = hidden;
      if (!excluded) matches++;
      if (!preserveOpen) setOpen(item, !hidden && (Boolean(version) || expanded.has(item.version)));
      if (item.box) openMatches++;
    }
    verSelect.value = version;
    verSelect.disabled = !matches;
    resetVerBtn.style.display = version || query || stable ? "" : "none";
    expandAllBtn.style.display = version || matches < 2 ? "none" : "";
    translateFilter();
  }

  function readHash() {
    const state = parseHash(loc().hash);
    filters = state.filters;
    unknown.value = state.version !== "" && !cards.has(state.version);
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
    const problem = version ? cards.get(version).problem : "noInstall";
    dock.hidden = Boolean(problem);
    const label = version ? versionLabel(version) : "";
    warning.textContent = unknown.value ? t("unknownVersion") : "";
    target.textContent = problem ? [label, t(problem)].filter(Boolean).join(" · ") : t("installTarget", label);
    document.title = [project, label, t("site")].filter(Boolean).join(" - ");
    if (latestBadge.parentNode) {
      const key = cards.get(latest).badgeKey;
      latestBadge.textContent = key === "latest" ? t("latestVersion", latest) : `${t(key)} ${latest}`;
    }
    counts.textContent = `${t("versions", cards.size)} · ${t("files", fileCount)}`;
    if (newest) updatedFactSpan.textContent = t("updatedAt", day(newest));
    verSelect.setAttribute("aria-label", t("chooseVersion"));
    search.placeholder = t("findVersion");
    search.setAttribute("aria-label", search.placeholder);
    stableText.textContent = t("stableOnly");
    resetVerBtn.textContent = t("showAllVersions");
    translateFilter();
    if (manualLink) manualLink.firstChild.data = t("copyLinkFailed");
    for (const item of cards.values()) {
      const label = versionLabel(item.version);
      item.card.classList.toggle("is-target", !problem && item.version === version);
      item.link.title = t("copyVersionLink", label);
      item.link.setAttribute("aria-label", item.link.title);
      if (item.badge) item.badge.textContent = t(item.badgeKey);
      const option = item.badge ? `${label} (${item.badge.textContent})` : label;
      if (item.opt.textContent !== option) item.opt.textContent = option;
      if (item.verNumber.textContent !== label) item.verNumber.textContent = label;
      item.count.textContent = t("files", item.files);
      if (!item.box) continue;
      translateChoice(item);
      if (item.box.classList.contains("ver-files-status")) translateStatus(item.box);
      else {
        item.box.querySelectorAll(".btn-dl, .btn-hash, .file-details").forEach(translateAction);
        item.translateFilters?.();
        for (const note of item.box.querySelectorAll(".file-yanked")) note.firstChild.data = t("yanked");
        for (const label of item.box.querySelectorAll(".hash-manual")) label.firstChild.data = t(label.dataset.message);
      }
    }
  });
}
