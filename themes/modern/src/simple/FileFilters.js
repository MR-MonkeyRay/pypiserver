import { iconX } from "../components/icons.js";
import { node } from "../lib/dom.js";
import { t } from "../lib/i18n.js";

const fields = {
  name: "fileNameFilter", python: "filePython", os: "fileOs", architecture: "fileArchitecture",
  format: "fileFormat", abi: "fileAbi", platform: "filePlatform", universal: "includeUniversal",
};
const optionText = value => ["source", "other", "any"].includes(value) ? t(value) : value;

// Collect only the distinct choices per open release, not a copy of every file.
function choices(tags) {
  const values = { python: new Set(), os: new Set(), architecture: new Set(), format: new Set(), abi: new Set(), platform: new Set() };
  for (const tag of tags) {
    values.format.add(tag.format);
    for (const py of tag.python) values.python.add(py);
    for (const abi of tag.abi) values.abi.add(abi);
    for (const p of tag.platforms) {
      values.os.add(p.os);
      values.architecture.add(p.architecture);
      values.platform.add(p.platform);
    }
  }
  return values;
}

export function createFileFilters(cards, onChange) {
  const toggle = node("button", "btn-ghost file-filter-toggle");
  toggle.innerHTML = '<svg width="15" height="15" viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" aria-hidden="true"><path d="M2 3h16l-6 7v5l-4 2v-7z"/></svg><span></span>';
  const root = node("div", "file-filters");
  const panel = node("div", "file-filter-fields");
  panel.id = "file-filters";
  panel.hidden = true;
  toggle.setAttribute("aria-controls", panel.id);
  const chips = node("div", "file-chips");
  const reset = node("button", "link-btn file-filter-reset");
  root.append(panel, chips, reset);
  let state;
  const controls = {};
  for (const [key, title] of Object.entries(fields)) {
    const label = node("label");
    const text = node("span");
    const input = node(key === "name" || key === "universal" ? "input" : "select", "ctrl-select");
    input.dataset.filter = key;
    label.append(text, input);
    if (key === "name") {
      input.setAttribute("role", "searchbox");
      input.inputMode = input.enterKeyHint = "search";
      input.autocomplete = "off";
      input.spellcheck = false;
      input.oninput = () => onChange({ ...state, name: input.value }, true);
    } else if (key === "universal") {
      label.className = "ver-stable";
      input.type = "checkbox";
      input.className = "";
      label.prepend(input);
      input.onchange = () => onChange({ ...state, universal: input.checked });
    } else {
      input.onchange = () => onChange({ ...state, [key]: input.value });
    }
    controls[key] = { input, label, text, title };
    panel.append(label);
  }

  function populate() {
    const sources = [];
    for (const item of cards.values()) {
      if (item.tags) sources.push(item.options ??= choices(item.tags()));
    }
    for (const [key, { input, label, text, title }] of Object.entries(controls)) {
      text.textContent = t(title);
      if (key === "name") {
        if (input.value !== (state.name || "")) input.value = state.name || "";
      } else if (key === "universal") {
        input.checked = Boolean(state.universal);
        label.hidden = !state.universal && !(sources.some(s => s.os.has("any")) &&
          ["os", "platform", "architecture"].some(k => !controls[k].label.hidden));
      } else {
        const values = new Set();
        for (const s of sources) for (const value of s[key]) values.add(value);
        // A shared link can reference a tag absent from the current releases.
        if (state[key]) values.add(state[key]);
        label.hidden = values.size < 2 && !state[key];
        if (label.hidden) continue;
        const options = [new Option(t("allFiles"), "")];
        for (const value of [...values].sort()) options.push(new Option(optionText(value), value));
        input.replaceChildren(...options);
        input.value = state[key] || "";
      }
    }
  }

  function focusToggle() {
    if (!toggle.hidden) toggle.focus();
    else for (const item of cards.values()) {
      if (!item.card.hidden) return item.head.focus();
    }
  }

  function render(next, typing = false) {
    state = next;
    const active = Object.keys(fields).filter(key => state[key]);
    let total = 0;
    for (const item of cards.values()) if (item.box) total += item.files;
    if (total < 2 && !active.length) panel.hidden = true;
    const open = !panel.hidden;
    toggle.hidden = !active.length && total < 2;
    toggle.classList.toggle("active", Boolean(active.length));
    toggle.setAttribute("aria-expanded", String(open));
    toggle.lastChild.textContent = t("filterFiles") + (active.length ? ` · ${active.length}` : "");
    root.hidden = !open && !active.length;
    reset.hidden = !active.length;
    reset.textContent = t("fileFilterReset");
    chips.replaceChildren();
    if (open) {
      if (!typing) populate();
      return;
    }
    for (const key of active) {
      const chip = node("button", "file-chip");
      const value = node("span");
      const label = t(fields[key]);
      const raw = key === "name" ? state[key] : optionText(state[key]);
      chip.title = key === "universal" ? label : `${label}: ${raw}`;
      value.textContent = ["universal", "abi", "python", "name"].includes(key) ? chip.title : raw;
      chip.setAttribute("aria-label", `${t("clearFilter")}: ${chip.title}`);
      chip.innerHTML = iconX(13);
      chip.prepend(value);
      chip.onclick = () => {
        onChange({ ...state, [key]: "" });
        if (chips.firstChild) chips.firstChild.focus();
        else focusToggle();
      };
      chips.append(chip);
    }
  }
  toggle.onclick = () => {
    panel.hidden = !panel.hidden;
    render(state);
  };
  panel.onkeydown = event => {
    if (event.key === "Escape" && !event.isComposing) {
      event.preventDefault();
      toggle.click();
      toggle.focus();
    }
  };
  reset.onclick = () => {
    onChange({});
    focusToggle();
  };
  return { toggle, root, render, refreshOptions() { if (!panel.hidden) populate(); } };
}
