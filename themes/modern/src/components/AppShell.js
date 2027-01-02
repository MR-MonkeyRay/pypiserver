import { node } from "../lib/dom.js";
import { loadIndex, projects } from "../lib/api.js";
import { createPackageGroups } from "./PackageGroups.js";
import { createShortcuts } from "./Shortcuts.js";
import { language, languages, speak, t } from "../lib/i18n.js";
import { say } from "../lib/say.js";
import { buildSearchIndex, home, loc, pageOf, parseSearch, project, searchIndexed, simple } from "../lib/site.js";
import { ref, shallowRef, watchEffect } from "../lib/state.js";
import { effectiveTheme, toggleAdaptiveTheme } from "../lib/theme.js";
import { createSiteFooter } from "./SiteFooter.js";
import {
  iconCheck,
  iconChevronDown,
  iconCube,
  iconMenu,
  iconMoon,
  iconSearch,
  iconSort,
  iconSun,
  iconTranslate,
  iconX,
} from "./icons.js";

export function createAppShell({ initialNames = [] }) {
  const currentLoc = loc();
  const initialQ = new URLSearchParams(currentLoc.search || "").get("q") || "";
  const query = ref(initialQ);
  const normalizedQuery = ref(parseSearch(initialQ));
  const drawerOpen = ref(false);
  const narrow = matchMedia("(max-width: 879px)");
  const langMenuOpen = ref(false);
  const indexState = ref({
    loading: true,
    locked: false,
    failed: false,
    names: initialNames,
    indexed: buildSearchIndex(initialNames),
  });
  const filteredEntries = shallowRef([]);
  const descending = ref(false);
  try {
    descending.value = localStorage.getItem("pypi_rail_order") === "desc";
  } catch {}

  const refreshIndex = async (again = false) => {
    if (again) indexState.value = { ...indexState.value, loading: true, failed: false };
    const res = await loadIndex(again);
    const prev = indexState.value;
    const names = res.names || initialNames;
    const same = names === prev.names || (names.length === prev.names.length && names.every((n, i) => n === prev.names[i]));
    indexState.value = {
      loading: false,
      failed: Boolean(res.failed),
      locked: Boolean(res.locked),
      names,
      indexed: same ? prev.indexed : buildSearchIndex(names),
    };
  };
  refreshIndex();

  // Single pre-indexed search computation shared by sidebar rail and DirectoryView
  let lastIndex, lastTerm;
  watchEffect(() => {
    const idx = indexState.value.indexed;
    const term = normalizedQuery.value;
    if (idx === lastIndex && term === lastTerm) return;
    lastIndex = idx;
    lastTerm = term;
    filteredEntries.value = searchIndexed(idx, term.key, term.version);
  });

  const shell = node("div", "app-shell");
  const divider = node("div", "rail-divider");
  divider.setAttribute("role", "separator");
  divider.setAttribute("aria-orientation", "vertical");
  divider.setAttribute("aria-controls", "package-rail");
  divider.setAttribute("aria-valuemin", "200");
  divider.setAttribute("aria-valuemax", "360");
  divider.tabIndex = 0;
  let width = 244;
  try { width = Number(localStorage.getItem("pypi_rail_width")) || width; } catch {}
  const resize = (value, save = false) => {
    width = Math.min(360, Math.max(200, Math.round(value)));
    shell.style.setProperty("--rail-width", `${width}px`);
    divider.setAttribute("aria-valuenow", width);
    if (save) {
      try { localStorage.setItem("pypi_rail_width", width); } catch {}
    }
  };
  resize(width);
  divider.onpointerdown = (e) => {
    if (e.button === 0) divider.setPointerCapture(e.pointerId);
  };
  divider.onpointermove = (e) => {
    if (divider.hasPointerCapture(e.pointerId)) resize(e.clientX);
  };
  divider.onlostpointercapture = () => resize(width, true);
  divider.ondblclick = () => resize(244, true);
  divider.onkeydown = (e) => {
    if (e.altKey || e.shiftKey || e.ctrlKey || e.metaKey) return;
    const target = { ArrowLeft: width - 10, ArrowRight: width + 10, Home: 200, End: 360, Enter: 244 }[e.key];
    if (target == null) return;
    e.preventDefault();
    resize(target, true);
  };

  const { logo, accent, darkAccent } = globalThis.PYPISERVER_CONFIG || {};
  for (const [key, color] of [["--brand-light", accent], ["--brand-dark", darkAccent]]) {
    if (/^#[0-9a-f]{6}$/i.test(color)) {
      shell.style.setProperty(key, color);
      shell.classList.add(key.slice(2));
    }
  }
  const brandIcon = (size) => {
    const mark = node("span", "brand-mark");
    if (/^data:image\/(?:png|webp|jpeg);base64,[a-z0-9+/]+=*$/i.test(logo)) {
      const image = node("img");
      image.alt = "";
      image.width = image.height = 28;
      image.src = logo;
      mark.classList.add("custom-logo");
      mark.appendChild(image);
    } else mark.innerHTML = iconCube(size);
    return mark;
  };

  const mobileBar = node("header", "mobile-topbar");
  const mobileBrand = node("a", "rail-brand");
  mobileBrand.href = home;
  const mobileBrandMark = brandIcon(15);
  const mobileBrandTitle = node("span", "brand-title");
  mobileBrand.append(mobileBrandMark, mobileBrandTitle);

  const mobileMenuBtn = node("button");
  mobileMenuBtn.type = "button";
  mobileMenuBtn.className = "mobile-menu-btn";
  const mobileMenuIcon = node("span");
  mobileMenuIcon.style.display = "inline-flex";
  mobileMenuIcon.innerHTML = iconMenu(15);
  const mobileMenuText = node("span");
  mobileMenuBtn.append(mobileMenuIcon, mobileMenuText);
  mobileMenuBtn.setAttribute("aria-controls", "package-rail");
  let returnFocus;
  const openDrawer = (source) => {
    if (drawerOpen.value) return;
    returnFocus = source;
    drawerOpen.value = true;
  };
  mobileMenuBtn.addEventListener("click", () => openDrawer(mobileMenuBtn));
  mobileBar.append(mobileBrand, mobileMenuBtn);

  const backdrop = node("div", "rail-backdrop");
  backdrop.addEventListener("click", () => {
    drawerOpen.value = false;
    langMenuOpen.value = false;
  });

  const rail = node("aside", "rail");
  rail.id = "package-rail";

  const brandRow = node("div", "rail-brand-row");
  const brandLink = node("a", "rail-brand");
  brandLink.href = home;
  const brandMark = brandIcon(16);
  const brandTitle = node("span", "brand-title");
  brandLink.append(brandMark, brandTitle);

  const closeBtn = node("button");
  closeBtn.type = "button";
  closeBtn.className = "rail-close-btn";
  closeBtn.innerHTML = iconX(15);
  closeBtn.addEventListener("click", () => { drawerOpen.value = false; });
  brandRow.append(brandLink, closeBtn);

  // Search Box (type="text" + role="searchbox" prevents duplicate native clear button)
  const searchForm = node("form", "rail-search");
  searchForm.setAttribute("role", "search");
  const searchIcon = node("span", "rail-search-icon");
  searchIcon.innerHTML = iconSearch(14);
  const searchInput = node("input");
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

  const kbd = node("kbd", "rail-kbd mono");
  kbd.textContent = "/";

  const clearBtn = node("button");
  clearBtn.type = "button";
  clearBtn.className = "rail-clear-btn";
  clearBtn.innerHTML = iconX(14);

  let frame;
  const setQueryValue = (val) => {
    if (frame) cancelAnimationFrame(frame);
    frame = 0;
    if (searchInput.value !== val) searchInput.value = val;
    query.value = val;
    const term = parseSearch(val);
    const previous = normalizedQuery.value;
    if (term.key !== previous.key || term.version !== previous.version) normalizedQuery.value = term;
  };

  const flush = () => setQueryValue(searchInput.value);
  searchInput.addEventListener("input", () => {
    if (!frame) frame = requestAnimationFrame(flush);
  });
  searchInput.addEventListener("blur", () => { if (frame) flush(); });
  searchInput.addEventListener("keydown", (event) => {
    if (event.isComposing || event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && searchInput.value) {
      event.stopPropagation();
      clearBtn.click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      flush();
      const groups = pkgSec.querySelectorAll("details[open]");
      if (!groups.length) return;
      event.preventDefault();
      const down = event.key === "ArrowDown";
      const body = groups[down ? 0 : groups.length - 1].lastElementChild;
      (down ? body.firstElementChild : body.lastElementChild).focus();
    }
  });

  clearBtn.addEventListener("click", () => {
    setQueryValue("");
    searchInput.focus();
  });

  searchForm.addEventListener("submit", (e) => {
    e.preventDefault();
    flush();
    const w = normalizedQuery.value.key;
    const matches = filteredEntries.value;
    if (!w) return;
    if (matches.length === 1 || matches[0]?.key === w) {
      drawerOpen.value = false;
      loc().href = pageOf(matches[0].name, matches[0].version);
    } else if (project) {
      loc().href = `${simple}?q=${encodeURIComponent(query.value.trim())}`;
    } else {
      drawerOpen.value = false;
      mainPane.focus();
    }
  });

  searchForm.append(searchIcon, searchInput, kbd, clearBtn);

  // Package List Section with Current Project Count Pill
  const pkgSec = node("div", "rail-pkg-section");
  const pkgSecHead = node("div", "rail-sec-head");
  const pkgSecLabel = node("span");
  const pkgSecCount = node("span", "rail-sec-count mono");
  const orderBtn = node("button");
  orderBtn.type = "button";
  orderBtn.className = "rail-order";
  orderBtn.addEventListener("click", () => {
    descending.value = !descending.value;
    try {
      localStorage.setItem("pypi_rail_order", descending.value ? "desc" : "asc");
    } catch {}
    say(t(descending.value ? "sortedDown" : "sortedUp", t("project")));
  });
  const toggleAll = node("button");
  toggleAll.type = "button";
  toggleAll.className = "rail-fold";
  toggleAll.innerHTML = iconChevronDown(15);
  pkgSecHead.append(pkgSecLabel, pkgSecCount, orderBtn, toggleAll);

  const pkgListEl = node("nav", "rail-pkg-list");
  pkgSec.addEventListener("keydown", (event) => {
    if (!event.target.matches(".rail-pkg-link, .group-more")) return;
    if (event.shiftKey || event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === "Escape" && searchInput.value) {
      event.stopPropagation();
      searchInput.focus();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const down = event.key === "ArrowDown";
    const step = down ? "nextElementSibling" : "previousElementSibling";
    let target = event.target[step];
    if (!target) {
      const groups = Array.from(pkgSec.querySelectorAll("details[open]"));
      const index = groups.indexOf(event.target.closest("details"));
      const group = groups[index + (down ? 1 : -1)];
      target = group?.lastElementChild[down ? "firstElementChild" : "lastElementChild"];
    }
    (target || searchInput).focus();
  });
  const emptyNoteEl = node("div", "rail-empty-note");
  const shortcuts = createShortcuts(indexState, normalizedQuery);
  pkgSec.append(shortcuts.list, pkgSecHead, pkgListEl);

  // Redesigned Tactile Utility Controls (Left-Aligned: Language Capsule + Morphing Sun/Moon Icon)
  const footer = node("div", "rail-footer");

  const langPicker = node("div", "lang-picker");

  const langBtn = node("button");
  langBtn.type = "button";
  langBtn.className = "util-capsule-btn";
  langBtn.setAttribute("aria-haspopup", "menu");
  const langBtnIcon = node("span");
  langBtnIcon.style.display = "inline-flex";
  langBtnIcon.innerHTML = iconTranslate(13);
  const langBtnText = node("span");
  const langBtnCaret = node("span", "util-lang-caret");
  langBtnCaret.innerHTML = iconChevronDown(11);
  langBtn.append(langBtnIcon, langBtnText, langBtnCaret);

  const langMenu = node("div", "lang-menu");
  langMenu.setAttribute("role", "menu");

  const langOptionBtns = languages.map((item) => {
    const opt = node("button");
    opt.type = "button";
    opt.className = "lang-opt";
    opt.setAttribute("role", "menuitemradio");
    opt.setAttribute("lang", item.code);
    const labelSpan = node("span");
    labelSpan.textContent = item.name;
    const rightSpan = node("span", "lang-opt-right");
    const tagSpan = node("span", "lang-opt-tag mono");
    tagSpan.textContent = item.badge;
    const checkSpan = node("span");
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

  const themeBtn = node("button");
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

  const mainPane = node("main", "main-pane");
  mainPane.tabIndex = -1;
  const mainInner = node("div", "main-inner");
  const mainContent = node("div", "main-content");
  const { footer: siteFooter } = createSiteFooter();
  mainInner.append(mainContent, siteFooter);
  mainPane.appendChild(mainInner);

  const skip = node("a", "skip-nav");
  skip.href = "#main-content";
  mainPane.id = "main-content";
  skip.addEventListener("click", (event) => {
    event.preventDefault();
    mainPane.focus();
  });
  shell.append(skip, mobileBar, backdrop, rail, divider, mainPane);

  document.addEventListener("click", (e) => {
    if (langMenuOpen.value && !langPicker.contains(e.target)) {
      langMenuOpen.value = false;
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.defaultPrevented || e.isComposing) return;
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
    if (e.altKey) return;
    const shortcut = (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k";
    if (shortcut || (e.key === "/" && !e.ctrlKey && !e.metaKey)) {
      const tag = document.activeElement?.tagName || "";
      if (shortcut || (!document.activeElement?.isContentEditable && !/^(INPUT|TEXTAREA|SELECT)$/.test(tag))) {
        e.preventDefault();
        if (narrow.matches) openDrawer(document.activeElement);
        searchInput.focus();
        searchInput.select();
      }
    }
  });

  narrow.addEventListener("change", () => {
    drawerOpen.value = false;
    if (narrow.matches && rail.contains(document.activeElement)) mobileMenuBtn.focus();
  });
  watchEffect(() => {
    const isOpen = drawerOpen.value;
    mobileMenuBtn.setAttribute("aria-expanded", String(isOpen));
    rail.classList.toggle("open", isOpen);
    backdrop.classList.toggle("open", isOpen);
    mainPane.inert = mobileBar.inert = skip.inert = isOpen;
    document.documentElement.classList.toggle("drawer-open", isOpen);
    if (isOpen) {
      rail.setAttribute("role", "dialog");
      rail.setAttribute("aria-modal", "true");
      rail.scrollTop = 0;
      searchInput.focus({ preventScroll: true });
    } else {
      rail.removeAttribute("role");
      rail.removeAttribute("aria-modal");
      langMenuOpen.value = false;
      if (returnFocus && narrow.matches) {
        if (returnFocus.isConnected) returnFocus.focus({ preventScroll: true });
        if (document.activeElement !== returnFocus || returnFocus === document.body) {
          mobileMenuBtn.focus({ preventScroll: true });
        }
      }
      returnFocus = null;
    }
  });
  rail.addEventListener("keydown", (event) => {
    if (event.key !== "Tab" || !drawerOpen.value) return;
    if (event.shiftKey && event.target === brandLink) {
      event.preventDefault();
      themeBtn.focus();
    } else if (!event.shiftKey && event.target === themeBtn) {
      event.preventDefault();
      brandLink.focus();
    }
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
    if (!project) document.title = siteTitle;
    brandTitle.textContent = siteTitle;
    mobileBrandTitle.textContent = siteTitle;
    skip.textContent = t("skipNav");
    divider.title = t("adjustRail");
    divider.setAttribute("aria-label", divider.title);
    rail.setAttribute("aria-label", t("sidebar"));
    searchForm.setAttribute("aria-label", t("find"));
    shortcuts.list.setAttribute("aria-label", t("shortcuts"));
    closeBtn.setAttribute("aria-label", t("close"));
    searchInput.placeholder = t("find");
    searchInput.title = t("searchHint");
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

    pkgSecLabel.textContent = t("pkgList");
    pkgListEl.setAttribute("aria-label", t("pkgList"));
  });

  watchEffect(() => {
    const st = indexState.value;
    const totalCount = st.names.length;
    const matchedCount = filteredEntries.value.length;
    const hasWords = Boolean(normalizedQuery.value.key);

    pkgSecCount.textContent = hasWords
      ? `${matchedCount}/${totalCount}`
      : (totalCount || !st.loading ? String(totalCount) : "…");
    mobileMenuText.textContent = `${t("menu")} (${totalCount})`;

    emptyNoteEl.hidden = st.loading;
    emptyNoteEl.textContent = st.locked
      ? t("signInToSee")
      : (totalCount ? t("noMatch") : t("empty"));
  });

  watchEffect(() => {
    const reverse = descending.value;
    orderBtn.innerHTML = `${reverse ? "Z–A" : "A–Z"} ${iconSort(reverse ? -1 : 1, 13)}`;
    orderBtn.title = t(reverse ? "orderAsc" : "orderDesc");
    orderBtn.setAttribute("aria-label", `${orderBtn.textContent.trim()}: ${orderBtn.title}`);
  });

  const groups = createPackageGroups(pkgListEl, toggleAll);
  let previous, reverse;
  watchEffect(() => {
    const entries = filteredEntries.value;
    const direction = descending.value;
    if (entries === previous && direction === reverse) return;
    previous = entries;
    reverse = direction;
    groups.render(entries, normalizedQuery.value.key, direction, emptyNoteEl);
  });
  watchEffect(groups.translate);

  return {
    shell,
    mainPane,
    mainInner,
    mainContent,
    refreshShortcuts: shortcuts.render,
    favorites: shortcuts.favorites,
    query,
    normalizedQuery,
    filteredEntries,
    indexState,
    projects,
    refreshIndex,
    setQueryValue,
    clearQuery: () => setQueryValue(""),
  };
}
