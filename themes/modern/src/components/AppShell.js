import { loadIndex, projects } from "../lib/api.js";
import { appendParts } from "../lib/dom.js";
import { language, languages, speak, t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { buildSearchIndex, hist, home, loc, normal, pageOf, project, searchIndexed, simple } from "../lib/site.js";
import { ref, shallowRef, watchEffect } from "../lib/state.js";
import { effectiveTheme, toggleAdaptiveTheme } from "../lib/theme.js";
import MarkedName from "./MarkedName.js";
import { createSiteFooter } from "./SiteFooter.js";
import {
  iconCheck,
  iconChevronDown,
  iconCube,
  iconMenu,
  iconMoon,
  iconSearch,
  iconSun,
  iconTranslate,
  iconX,
} from "./icons.js";

export function createAppShell({ initialNames = [] }) {
  const currentLoc = loc();
  const initialQ = new URLSearchParams(currentLoc.search || "").get("q") || "";
  const query = ref(initialQ);
  const normalizedQuery = ref(normal(initialQ));
  const drawerOpen = ref(false);
  const langMenuOpen = ref(false);
  const indexState = ref({
    loading: true,
    locked: false,
    failed: false,
    names: initialNames,
    indexed: buildSearchIndex(initialNames),
  });
  const filteredEntries = shallowRef(
    normalizedQuery.value
      ? searchIndexed(indexState.value.indexed, normalizedQuery.value)
      : indexState.value.indexed
  );

  const refreshIndex = async (again = false) => {
    indexState.value = { ...indexState.value, loading: true, failed: false };
    const res = await loadIndex(again);
    if (res.names) {
      indexState.value = {
        loading: false,
        locked: false,
        failed: false,
        names: res.names,
        indexed: buildSearchIndex(res.names),
      };
    } else if (res.locked) {
      indexState.value = {
        loading: false,
        locked: true,
        failed: false,
        names: initialNames,
        indexed: buildSearchIndex(initialNames),
      };
    } else {
      indexState.value = {
        loading: false,
        locked: false,
        failed: true,
        names: initialNames,
        indexed: buildSearchIndex(initialNames),
      };
    }
  };
  refreshIndex(false);

  // Single pre-indexed search computation shared by sidebar rail and DirectoryView
  watchEffect(() => {
    const idx = indexState.value.indexed;
    const words = normalizedQuery.value;
    filteredEntries.value = words ? searchIndexed(idx, words) : idx;
  });

  const shell = document.createElement("div");
  shell.className = "app-shell";

  const mobileBar = document.createElement("header");
  mobileBar.className = "mobile-topbar";
  const mobileBrand = document.createElement("a");
  mobileBrand.className = "rail-brand";
  mobileBrand.href = home;
  const mobileBrandMark = document.createElement("span");
  mobileBrandMark.className = "brand-mark";
  mobileBrandMark.innerHTML = iconCube(15);
  const mobileBrandTitle = document.createElement("span");
  mobileBrandTitle.className = "brand-title";
  mobileBrand.append(mobileBrandMark, mobileBrandTitle);

  const mobileMenuBtn = document.createElement("button");
  mobileMenuBtn.type = "button";
  mobileMenuBtn.className = "mobile-menu-btn";
  const mobileMenuIcon = document.createElement("span");
  mobileMenuIcon.style.display = "inline-flex";
  mobileMenuIcon.innerHTML = iconMenu(15);
  const mobileMenuText = document.createElement("span");
  mobileMenuBtn.append(mobileMenuIcon, mobileMenuText);
  mobileMenuBtn.addEventListener("click", () => { drawerOpen.value = true; });
  mobileBar.append(mobileBrand, mobileMenuBtn);

  const backdrop = document.createElement("div");
  backdrop.className = "rail-backdrop";
  backdrop.addEventListener("click", () => {
    drawerOpen.value = false;
    langMenuOpen.value = false;
  });

  const rail = document.createElement("aside");
  rail.className = "rail";

  const brandRow = document.createElement("div");
  brandRow.className = "rail-brand-row";
  const brandLink = document.createElement("a");
  brandLink.className = "rail-brand";
  brandLink.href = home;
  const brandMark = document.createElement("span");
  brandMark.className = "brand-mark";
  brandMark.innerHTML = iconCube(16);
  const brandTitle = document.createElement("span");
  brandTitle.className = "brand-title";
  brandLink.append(brandMark, brandTitle);

  const closeBtn = document.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "rail-close-btn";
  closeBtn.innerHTML = iconX(15);
  closeBtn.addEventListener("click", () => { drawerOpen.value = false; });
  brandRow.append(brandLink, closeBtn);

  // Search Box (type="text" + role="searchbox" prevents duplicate native clear button)
  const searchForm = document.createElement("form");
  searchForm.className = "rail-search";
  searchForm.setAttribute("role", "search");
  const searchIcon = document.createElement("span");
  searchIcon.className = "rail-search-icon";
  searchIcon.innerHTML = iconSearch(14);
  const searchInput = document.createElement("input");
  searchInput.type = "text";
  searchInput.inputMode = "search";
  searchInput.enterKeyHint = "search";
  searchInput.setAttribute("role", "searchbox");
  searchInput.name = "q";
  searchInput.className = "rail-search-input";
  searchInput.autocomplete = "off";
  searchInput.autocapitalize = "off";
  searchInput.spellcheck = false;
  searchInput.value = initialQ;

  const kbd = document.createElement("kbd");
  kbd.className = "rail-kbd mono";
  kbd.textContent = "/";

  const clearBtn = document.createElement("button");
  clearBtn.type = "button";
  clearBtn.className = "rail-clear-btn";
  clearBtn.innerHTML = iconX(14);

  const syncUrlQuery = (val) => {
    if (!project) {
      try {
        const u = new URL(loc().href);
        const trimmed = val.trim();
        if (trimmed) u.searchParams.set("q", trimmed);
        else u.searchParams.delete("q");
        hist().replaceState(hist().state, "", u);
      } catch {}
    }
  };

  const setQueryValue = (val) => {
    query.value = val;
    normalizedQuery.value = normal(val);
    syncUrlQuery(val);
  };

  searchInput.addEventListener("input", () => setQueryValue(searchInput.value));

  clearBtn.addEventListener("click", () => {
    searchInput.value = "";
    setQueryValue("");
    searchInput.focus();
  });

  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const w = normalizedQuery.value;
    const matches = filteredEntries.value;
    if (project && matches.length > 0) {
      loc().href = pageOf(matches[0].name);
    } else if (project && w) {
      loc().href = `${simple}?q=${encodeURIComponent(query.value.trim())}`;
    } else if (!project && matches.length === 1) {
      loc().href = pageOf(matches[0].name);
    }
  });

  searchForm.append(searchIcon, searchInput, kbd, clearBtn);

  // Package List Section with Current Project Count Pill
  const pkgSec = document.createElement("div");
  pkgSec.className = "rail-pkg-section";
  const pkgSecHead = document.createElement("div");
  pkgSecHead.className = "rail-sec-head";
  const pkgSecLabel = document.createElement("span");
  const pkgSecCount = document.createElement("span");
  pkgSecCount.className = "rail-sec-count mono";
  pkgSecHead.append(pkgSecLabel, pkgSecCount);

  const pkgListEl = document.createElement("div");
  pkgListEl.className = "rail-pkg-list";
  const emptyNoteEl = document.createElement("div");
  emptyNoteEl.className = "rail-empty-note";
  pkgSec.append(pkgSecHead, pkgListEl);

  // Redesigned Tactile Utility Controls (Left-Aligned: Language Capsule + Morphing Sun/Moon Icon)
  const footer = document.createElement("div");
  footer.className = "rail-footer";

  const langPicker = document.createElement("div");
  langPicker.className = "lang-picker";

  const langBtn = document.createElement("button");
  langBtn.type = "button";
  langBtn.className = "util-capsule-btn";
  langBtn.setAttribute("aria-haspopup", "menu");
  const langBtnIcon = document.createElement("span");
  langBtnIcon.style.display = "inline-flex";
  langBtnIcon.innerHTML = iconTranslate(13);
  const langBtnText = document.createElement("span");
  const langBtnCaret = document.createElement("span");
  langBtnCaret.className = "util-lang-caret";
  langBtnCaret.innerHTML = iconChevronDown(11);
  langBtn.append(langBtnIcon, langBtnText, langBtnCaret);

  const langMenu = document.createElement("div");
  langMenu.className = "lang-menu";
  langMenu.setAttribute("role", "menu");

  const langOptionBtns = languages.map((item) => {
    const opt = document.createElement("button");
    opt.type = "button";
    opt.className = "lang-opt";
    opt.setAttribute("role", "menuitemradio");
    opt.setAttribute("lang", item.code);
    const labelSpan = document.createElement("span");
    labelSpan.textContent = item.name;
    const rightSpan = document.createElement("span");
    rightSpan.className = "lang-opt-right";
    const tagSpan = document.createElement("span");
    tagSpan.className = "lang-opt-tag mono";
    tagSpan.textContent = item.badge;
    const checkSpan = document.createElement("span");
    checkSpan.style.display = "inline-flex";
    checkSpan.innerHTML = iconCheck(13);
    rightSpan.append(tagSpan, checkSpan);
    opt.append(labelSpan, rightSpan);
    opt.addEventListener("click", () => {
      speak(item.code);
      langMenuOpen.value = false;
      say(item.name);
      langBtn.focus();
    });
    langMenu.appendChild(opt);
    return { ...item, opt, checkSpan };
  });

  const focusActiveLangOption = (fallbackIdx = -1) => {
    const target = fallbackIdx >= 0
      ? langOptionBtns[fallbackIdx]
      : (langOptionBtns.find((x) => x.code === language.value) || langOptionBtns[0]);
    requestAnimationFrame(() => target?.opt.focus());
  };

  langBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    const next = !langMenuOpen.value;
    langMenuOpen.value = next;
    if (next) focusActiveLangOption();
  });

  langBtn.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      langMenuOpen.value = true;
      focusActiveLangOption(e.key === "ArrowUp" ? langOptionBtns.length - 1 : 0);
    }
  });

  langMenu.addEventListener("keydown", (e) => {
    const idx = langOptionBtns.findIndex((x) => x.opt === document.activeElement);
    const len = langOptionBtns.length;
    if (e.key === "ArrowDown") {
      e.preventDefault();
      langOptionBtns[(idx + 1 + len) % len].opt.focus();
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      langOptionBtns[(idx - 1 + len) % len].opt.focus();
    } else if (e.key === "Home") {
      e.preventDefault();
      langOptionBtns[0].opt.focus();
    } else if (e.key === "End") {
      e.preventDefault();
      langOptionBtns[len - 1].opt.focus();
    } else if (e.key === "Tab") {
      langMenuOpen.value = false;
    }
  });

  langPicker.append(langBtn, langMenu);

  const themeBtn = document.createElement("button");
  themeBtn.type = "button";
  themeBtn.className = "util-icon-btn";
  themeBtn.innerHTML =
    `<span class="theme-glyph sun">${iconSun(14)}</span>` +
    `<span class="theme-glyph moon">${iconMoon(14)}</span>`;
  themeBtn.addEventListener("click", () => {
    langMenuOpen.value = false;
    const next = toggleAdaptiveTheme(themeBtn);
    say(t("themeChanged", t(next === "light" ? "themeToLight" : "themeToDark")));
  });

  footer.append(langPicker, themeBtn);
  rail.append(brandRow, searchForm, pkgSec, footer);

  const mainPane = document.createElement("main");
  mainPane.className = "main-pane";
  const mainInner = document.createElement("div");
  mainInner.className = "main-inner";
  const mainContent = document.createElement("div");
  mainContent.className = "main-content";
  const { footer: siteFooter } = createSiteFooter();
  mainInner.append(mainContent, siteFooter);
  mainPane.appendChild(mainInner);

  shell.append(mobileBar, backdrop, rail, mainPane);

  document.addEventListener("click", (e) => {
    if (langMenuOpen.value && !langPicker.contains(e.target)) {
      langMenuOpen.value = false;
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") {
      if (langMenuOpen.value) {
        langMenuOpen.value = false;
        langBtn.focus();
        return;
      }
      if (drawerOpen.value) {
        drawerOpen.value = false;
        return;
      }
    }
    if (e.key === "/" && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = document.activeElement?.tagName || "";
      if (!/^(INPUT|TEXTAREA|SELECT)$/.test(tag)) {
        e.preventDefault();
        if (window.innerWidth < 880) drawerOpen.value = true;
        searchInput.focus();
        searchInput.select();
      }
    }
  });

  // Effect 1: Mobile drawer state
  watchEffect(() => {
    const isOpen = drawerOpen.value;
    rail.classList.toggle("open", isOpen);
    backdrop.classList.toggle("open", isOpen);
  });

  // Effect 2: Language popover visibility
  watchEffect(() => {
    const menuOpen = langMenuOpen.value;
    langMenu.classList.toggle("open", menuOpen);
    langBtn.setAttribute("aria-expanded", String(menuOpen));
  });

  // Effect 3: Adaptive theme button state ONLY (zero DOM list churn on theme toggle)
  watchEffect(() => {
    const isDark = effectiveTheme.value === "dark";
    const themeTip = t(isDark ? "switchToLight" : "switchToDark");
    themeBtn.title = themeTip;
    themeBtn.setAttribute("aria-label", themeTip);
    themeBtn.classList.toggle("is-dark", isDark);
  });

  // Effect 4: Search clear/shortcut indicator
  watchEffect(() => {
    const hasRawQuery = Boolean(query.value);
    kbd.style.display = hasRawQuery ? "none" : "";
    clearBtn.style.display = hasRawQuery ? "" : "none";
  });

  // Effect 5: Chrome i18n & project counts (zero sidebar link teardown on language change)
  watchEffect(() => {
    const siteTitle = t("site");
    document.title = project ? `${project} - ${siteTitle}` : siteTitle;
    brandTitle.textContent = siteTitle;
    mobileBrandTitle.textContent = siteTitle;
    closeBtn.setAttribute("aria-label", t("close"));
    searchInput.placeholder = t("find");
    searchInput.setAttribute("aria-label", t("find"));
    clearBtn.setAttribute("aria-label", t("clearFilter"));

    const curLangObj = languages.find(({ code }) => code === language.value) || languages[0];
    const langTip = t("chooseLang", curLangObj.name);
    langBtn.title = langTip;
    langBtn.setAttribute("aria-label", langTip);
    langBtnText.textContent = curLangObj.short;
    langMenu.setAttribute("aria-label", t("language"));

    for (const { code, opt, checkSpan } of langOptionBtns) {
      const isCur = code === language.value;
      opt.classList.toggle("active", isCur);
      opt.setAttribute("aria-checked", String(isCur));
      checkSpan.style.visibility = isCur ? "visible" : "hidden";
      checkSpan.style.width = isCur ? "auto" : "0";
    }

    const st = indexState.value;
    const totalCount = st.names.length;
    const matchedCount = filteredEntries.value.length;
    const hasWords = Boolean(normalizedQuery.value);

    pkgSecLabel.textContent = t("pkgList");
    pkgSecCount.textContent = hasWords
      ? `${matchedCount}/${totalCount}`
      : (totalCount || !st.loading ? String(totalCount) : "…");
    mobileMenuText.textContent = `${t("menu")} (${totalCount})`;

    emptyNoteEl.textContent = st.locked
      ? t("signInToSee")
      : (totalCount ? t("noMatch") : t("empty"));
  });

  // Effect 6: Sidebar package list DOM (runs ONLY when index or normalized search changes!)
  watchEffect(() => {
    const st = indexState.value;
    const entries = filteredEntries.value;
    const words = normalizedQuery.value;

    if (entries.length > 0) {
      const frag = document.createDocumentFragment();
      for (let i = 0; i < entries.length; i += 1) {
        const { name: pkgName, key } = entries[i];
        const a = document.createElement("a");
        a.className = project === pkgName ? "rail-pkg-link active" : "rail-pkg-link";
        a.href = pageOf(pkgName);
        a.title = pkgName;
        const nameSpan = document.createElement("span");
        nameSpan.className = "rail-pkg-name";
        appendParts(nameSpan, MarkedName({ name: pkgName, key, words }));
        a.appendChild(nameSpan);
        frag.appendChild(a);
      }
      pkgListEl.replaceChildren(frag);
    } else if (!st.loading) {
      pkgListEl.replaceChildren(emptyNoteEl);
    } else {
      pkgListEl.textContent = "";
    }
  });

  return {
    shell,
    mainPane,
    mainInner,
    mainContent,
    query,
    normalizedQuery,
    filteredEntries,
    indexState,
    projects,
    refreshIndex,
    clearQuery: () => {
      searchInput.value = "";
      setQueryValue("");
    },
  };
}
