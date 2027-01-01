/* Package Detail Workspace (/simple/<project>/):
   - Uses --extra-index-url for pip and uv install commands.
   - Builds version cards and file rows ONCE at mount; performs O(N) in-place updates
     for async JSON size/date hydration, language switches and version filtering. */
import { copyText } from "../components/clipboard.js";
import { createCommandDock } from "../components/CommandDock.js";
import FileName from "../components/FileName.js";
import { iconCheck, iconChevronDown, iconCopy, iconDownload, iconFile } from "../components/icons.js";
import { loadWeights, weigh, weights } from "../lib/api.js";
import { appendParts } from "../lib/dom.js";
import { bytes, day } from "../lib/format.js";
import { language, t } from "../lib/i18n.js";
import { readVersions, stable, versionLabel } from "../lib/release_files.js";
import { say } from "../lib/say.js";
import { hist, host, loc, project, simple, untrusted } from "../lib/site.js";
import { ref, watchEffect } from "../lib/state.js";

export function mountPackageView(ctx, links) {
  const { mainContent } = ctx;
  loadWeights().catch(() => {});

  const versionsMap = readVersions(links);
  const versionKeys = [...versionsMap.keys()];
  const latestVer = versionKeys.find(stable) || versionKeys[0] || "";

  const readHashVer = () => {
    const raw = (loc().hash || "").slice(1);
    if (!raw) return "";
    try {
      const decoded = decodeURIComponent(raw);
      return versionsMap.has(decoded) ? decoded : "";
    } catch {
      return "";
    }
  };

  const selectedVer = ref(readHashVer());
  const expanded = ref(new Set([latestVer]));
  const filteredCollapsed = ref(false);

  window.addEventListener("hashchange", () => {
    filteredCollapsed.value = false;
    selectedVer.value = readHashVer();
  });

  const setVersionFilter = (ver) => {
    filteredCollapsed.value = false;
    selectedVer.value = ver;
    if (ver) {
      loc().hash = encodeURIComponent(ver);
      say(t("switched", versionLabel(ver)));
    } else {
      try {
        const u = new URL(loc().href);
        u.hash = "";
        hist().replaceState(hist().state, "", u);
      } catch {}
    }
  };

  const crumb = document.createElement("nav");
  crumb.className = "breadcrumb";
  const crumbAll = document.createElement("a");
  crumbAll.href = simple;
  const crumbSep = document.createElement("span");
  crumbSep.textContent = "/";
  const crumbCur = document.createElement("span");
  crumbCur.textContent = project;
  crumb.append(crumbAll, crumbSep, crumbCur);

  const header = document.createElement("header");
  header.className = "pkg-header";
  const titleRow = document.createElement("div");
  titleRow.className = "pkg-title-row";
  const h1 = document.createElement("h1");
  h1.className = "pkg-h1";
  h1.textContent = project;
  const latestBadge = document.createElement("span");
  latestBadge.className = "badge-latest mono";
  if (!latestVer || latestVer === "其他文件") latestBadge.style.display = "none";
  titleRow.append(h1, latestBadge);

  const factsRow = document.createElement("div");
  factsRow.className = "pkg-facts tabular";
  const versionsFactSpan = document.createElement("span");
  const factDot1 = document.createElement("span");
  factDot1.className = "fact-dot";
  factDot1.textContent = "·";
  const filesFactSpan = document.createElement("span");
  const factDot2 = document.createElement("span");
  factDot2.className = "fact-dot";
  factDot2.textContent = "·";
  factDot2.hidden = true;
  const updatedFactSpan = document.createElement("span");
  updatedFactSpan.hidden = true;
  factsRow.append(versionsFactSpan, factDot1, filesFactSpan, factDot2, updatedFactSpan);
  header.append(titleRow, factsRow);

  // Install CommandDock using --extra-index-url (never overriding public PyPI)
  const dock = createCommandDock({
    storageKey: "pypi_pkg_tool",
    getChoices: () => {
      const targetKey = selectedVer.value || latestVer;
      const targetFiles = versionsMap.get(targetKey) || [];
      const release = targetFiles[0]?.release;
      const spec = release && targetKey !== "其他文件" && /^[\da-z.!_+-]+$/i.test(release)
        ? `${project}==${release}`
        : project;
      return {
        pip: `pip install --extra-index-url ${simple}${untrusted ? ` --trusted-host ${host}` : ""} ${spec}`,
        uv: `uv pip install --extra-index-url ${simple}${untrusted ? ` --allow-insecure-host ${host}` : ""} ${spec}`,
      };
    },
  });

  const toolbar = document.createElement("div");
  toolbar.className = "ver-toolbar";
  toolbar.style.display = versionKeys.length > 1 ? "" : "none";
  const tbLeft = document.createElement("div");
  tbLeft.className = "ver-toolbar-left";
  const verSelect = document.createElement("select");
  verSelect.className = "ctrl-select mono";
  const allOpt = document.createElement("option");
  allOpt.value = "";
  verSelect.appendChild(allOpt);
  const verOptionRefs = versionKeys.map((ver) => {
    const opt = document.createElement("option");
    opt.value = ver;
    verSelect.appendChild(opt);
    return { ver, opt };
  });
  verSelect.addEventListener("change", () => setVersionFilter(verSelect.value));

  const resetVerBtn = document.createElement("button");
  resetVerBtn.type = "button";
  resetVerBtn.className = "link-btn";
  resetVerBtn.addEventListener("click", () => setVersionFilter(""));
  tbLeft.append(verSelect, resetVerBtn);

  const expandAllBtn = document.createElement("button");
  expandAllBtn.type = "button";
  expandAllBtn.className = "btn-ghost";
  expandAllBtn.addEventListener("click", () => {
    expanded.value = new Set(expanded.value.size === versionKeys.length ? [latestVer] : versionKeys);
  });

  toolbar.append(tbLeft, expandAllBtn);

  const stack = document.createElement("div");
  stack.className = "ver-list-stack";

  const toggleCollapse = (ver) => {
    if (selectedVer.value) {
      filteredCollapsed.value = !filteredCollapsed.value;
      return;
    }
    const next = new Set(expanded.value);
    if (next.has(ver)) next.delete(ver);
    else next.add(ver);
    expanded.value = next;
  };

  // Build all version cards & file rows ONCE for zero-teardown reactive updates
  const cardRefs = [];
  const stackFrag = document.createDocumentFragment();

  for (const ver of versionKeys) {
    const verFiles = versionsMap.get(ver) || [];
    const card = document.createElement("section");
    card.className = "ver-card";

    const head = document.createElement("button");
    head.type = "button";
    head.className = "ver-card-head";
    head.addEventListener("click", () => toggleCollapse(ver));
    const headLeft = document.createElement("span");
    headLeft.className = "ver-card-title";
    const verNumber = document.createElement("span");
    verNumber.className = "ver-number mono";
    headLeft.appendChild(verNumber);

    let cardLatestBadge = null;
    if (ver === latestVer && ver !== "其他文件") {
      cardLatestBadge = document.createElement("span");
      cardLatestBadge.className = "badge-latest";
      headLeft.appendChild(cardLatestBadge);
    }

    const headRight = document.createElement("span");
    headRight.className = "ver-card-meta tabular";

    const verDateSpan = document.createElement("span");
    verDateSpan.className = "mono";
    verDateSpan.hidden = true;
    headRight.appendChild(verDateSpan);

    const fileCountSpan = document.createElement("span");
    headRight.appendChild(fileCountSpan);

    const chevron = document.createElement("span");
    chevron.className = "ver-chevron";
    chevron.setAttribute("aria-hidden", "true");
    chevron.innerHTML = iconChevronDown(14);
    headRight.appendChild(chevron);

    head.append(headLeft, headRight);
    card.appendChild(head);

    const collapseWrap = document.createElement("div");
    collapseWrap.className = "ver-files-collapse";
    const filesBox = document.createElement("div");
    filesBox.className = "ver-files";

    const rows = [];
    for (const file of verFiles) {
      const row = document.createElement("div");
      row.className = "file-row";

      const fMain = document.createElement("div");
      fMain.className = "file-main";

      const fIcon = document.createElement("span");
      fIcon.className = "file-icon";
      fIcon.innerHTML = iconFile(15);
      fMain.appendChild(fIcon);

      const nameLink = document.createElement("a");
      nameLink.className = "file-name-link mono";
      nameLink.href = file.href;
      nameLink.download = file.name;
      appendParts(nameLink, FileName({ name: file.name }));
      nameLink.addEventListener("click", () => say(t("downloading", file.name)));
      fMain.appendChild(nameLink);

      const fActions = document.createElement("div");
      fActions.className = "file-actions tabular";

      const szSpan = document.createElement("span");
      szSpan.className = "file-stat mono";
      szSpan.hidden = true;
      fActions.appendChild(szSpan);

      const dtSpan = document.createElement("span");
      dtSpan.className = "file-stat mono hide-sm";
      dtSpan.hidden = true;
      fActions.appendChild(dtSpan);

      let hashBtn = null;
      let hashLabelSpan = null;
      const alg = file.hash ? (file.algorithm || "sha256").toUpperCase() : "";
      if (file.hash) {
        hashBtn = document.createElement("button");
        hashBtn.type = "button";
        hashBtn.className = "btn-hash mono";
        hashBtn.title = `${alg}: ${file.hash}`;
        const hashIconSpan = document.createElement("span");
        hashIconSpan.style.display = "inline-flex";
        hashIconSpan.innerHTML = iconCopy(12);
        hashLabelSpan = document.createElement("span");
        hashLabelSpan.textContent = alg;
        hashBtn.append(hashIconSpan, hashLabelSpan);
        let timer = null;
        hashBtn.addEventListener("click", async () => {
          if (await copyText(file.hash)) {
            hashBtn.classList.add("copied");
            hashIconSpan.innerHTML = iconCheck(12);
            hashLabelSpan.textContent = t("copied");
            say(t("copiedWhat", alg));
            clearTimeout(timer);
            timer = setTimeout(() => {
              hashBtn.classList.remove("copied");
              hashIconSpan.innerHTML = iconCopy(12);
              hashLabelSpan.textContent = alg;
            }, 1600);
          }
        });
        fActions.appendChild(hashBtn);
      }

      const dlLink = document.createElement("a");
      dlLink.className = "btn-dl";
      dlLink.href = file.href;
      dlLink.download = file.name;
      dlLink.innerHTML = iconDownload(17);
      dlLink.addEventListener("click", () => say(t("downloading", file.name)));
      fActions.appendChild(dlLink);

      row.append(fMain, fActions);
      filesBox.appendChild(row);
      rows.push({ file, szSpan, dtSpan, hashBtn, hashLabelSpan, alg, dlLink });
    }

    collapseWrap.appendChild(filesBox);
    card.appendChild(collapseWrap);
    stackFrag.appendChild(card);
    cardRefs.push({
      ver,
      verFiles,
      card,
      head,
      verNumber,
      cardLatestBadge,
      verDateSpan,
      fileCountSpan,
      collapseWrap,
      rows,
    });
  }

  stack.appendChild(stackFrag);
  mainContent.append(crumb, header, dock, toolbar, stack);

  let newestReleaseDate = null;

  // Effect 1: O(N) in-place async JSON weights hydration (zero DOM node recreation!)
  watchEffect(() => {
    void weights.value;
    let newest = null;
    for (const item of cardRefs) {
      let verDate = null;
      for (const r of item.rows) {
        const fw = weigh(r.file);
        if (fw.date && (!verDate || fw.date > verDate)) verDate = fw.date;
        if (fw.date && (!newest || fw.date > newest)) newest = fw.date;
        if (fw.size != null) {
          r.szSpan.textContent = bytes(fw.size);
          r.szSpan.hidden = false;
        } else {
          r.szSpan.hidden = true;
        }
        if (fw.date) {
          r.dtSpan.textContent = day(fw.date);
          r.dtSpan.hidden = false;
        } else {
          r.dtSpan.hidden = true;
        }
      }
      if (verDate) {
        item.verDateSpan.textContent = day(verDate);
        item.verDateSpan.hidden = false;
      } else {
        item.verDateSpan.hidden = true;
      }
    }
    newestReleaseDate = newest;
    if (newest) {
      updatedFactSpan.textContent = t("updatedAt", day(newest));
      updatedFactSpan.hidden = false;
      factDot2.hidden = false;
    } else {
      updatedFactSpan.hidden = true;
      factDot2.hidden = true;
    }
  });

  // Effect 2: O(N) in-place i18n text & ARIA label sync
  watchEffect(() => {
    void language.value;
    crumbAll.textContent = t("pkgList");
    if (latestVer && latestVer !== "其他文件") {
      latestBadge.textContent = t("latestVersion", latestVer);
    }
    versionsFactSpan.textContent = t("versions", versionKeys.length);
    filesFactSpan.textContent = t("files", links.length);
    if (newestReleaseDate) {
      updatedFactSpan.textContent = t("updatedAt", day(newestReleaseDate));
    }

    verSelect.setAttribute("aria-label", t("chooseVersion"));
    allOpt.textContent = t("allVersions", versionKeys.length);
    for (const { ver, opt } of verOptionRefs) {
      const lbl = versionLabel(ver);
      opt.textContent = ver === latestVer && ver !== "其他文件" ? `${lbl} (${t("latest")})` : lbl;
    }
    resetVerBtn.textContent = t("showAllVersions");
    for (const item of cardRefs) {
      const vLbl = versionLabel(item.ver);
      item.verNumber.textContent = vLbl;
      if (item.cardLatestBadge) item.cardLatestBadge.textContent = t("latest");
      item.fileCountSpan.textContent = t("files", item.verFiles.length);

      for (const r of item.rows) {
        if (r.hashBtn) {
          r.hashBtn.setAttribute("aria-label", t("copyHash", r.alg));
          if (r.hashBtn.classList.contains("copied") && r.hashLabelSpan) {
            r.hashLabelSpan.textContent = t("copied");
          }
        }
        r.dlLink.title = t("downloadWhat", r.file.name);
        r.dlLink.setAttribute("aria-label", r.dlLink.title);
      }
    }
  });

  // Effect 3: Version filter & accordion collapse sync
  watchEffect(() => {
    void language.value;
    const curFilter = selectedVer.value;
    const open = expanded.value;

    verSelect.value = curFilter;
    resetVerBtn.style.display = curFilter ? "" : "none";

    if (!curFilter && versionKeys.length > 1) {
      expandAllBtn.style.display = "";
      expandAllBtn.textContent = open.size === versionKeys.length ? t("collapseOld") : t("expandAll", versionKeys.length);
    } else {
      expandAllBtn.style.display = "none";
    }

    for (const item of cardRefs) {
      const isHidden = Boolean(curFilter && item.ver !== curFilter);
      item.card.hidden = isHidden;
      const isCollapsed = curFilter ? filteredCollapsed.value : !open.has(item.ver);
      item.head.setAttribute("aria-expanded", String(!isCollapsed));
      item.card.classList.toggle("collapsed", isCollapsed);
      item.collapseWrap.inert = isCollapsed || isHidden;
    }
  });
}
