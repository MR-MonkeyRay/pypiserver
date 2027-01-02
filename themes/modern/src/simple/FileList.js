import FileName from "../components/FileName.js";
import { iconCopy, iconDownload, iconFile } from "../components/icons.js";
import { appendParts } from "../lib/dom.js";
import { bytes, day } from "../lib/format.js";
import { filterFiles, fileTags } from "../lib/file_filters.js";
import { t } from "../lib/i18n.js";
import { publicUrl } from "../lib/release_url.js";
import { loc } from "../lib/site.js";
import { pageButtons } from "./PageButtons.js";

export function translateAction(action) {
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

let renderRow;
export function mountFileList(item, files, onChange, clearIfInside) {
  renderRow ??= createRowRenderer();
  const { box } = item;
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
    clearIfInside(results);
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
  item.filter = (filters, keep) => {
    const active = Object.values(filters).some(Boolean);
    if (keep && controls) controls.set(filters);
    else {
      controls?.wrap.remove();
      controls = null;
      if (files.length > 1 || active) {
        tags ??= files.map(fileTags);
        controls = createFileFilters(files, tags, filters, onChange);
        box.prepend(controls.wrap);
      }
    }
    matches = active ? filterFiles(files, filters, tags) : files;
    offset = 0;
    draw();
    item.translateFilters();
  };
}
