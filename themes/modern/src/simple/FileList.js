import FileName from "../components/FileName.js";
import { iconChevronDown, iconCopy, iconDownload } from "../components/icons.js";
import { appendParts, node } from "../lib/dom.js";
import { bytes, dateTime, day } from "../lib/format.js";
import { filterFiles, fileTags, wheelTags } from "../lib/file_filters.js";
import { t } from "../lib/i18n.js";
import { publicUrl } from "../lib/release_url.js";
import { loc } from "../lib/site.js";
import { pageButtons } from "./PageButtons.js";

export function translateAction(action) {
  if (action.matches(".btn-dl")) {
    action.title = t("downloadWhat", action.download);
    action.setAttribute("aria-label", action.title);
  } else if (action.matches(".file-toggle")) {
    action.setAttribute("aria-label", t("fileDetails") + ": " + action.nextElementSibling.download);
  } else {
    const label = action.dataset.label;
    action.setAttribute("aria-label", label ? t(label) : t("copyHash", action.name, action.nextElementSibling.download));
    action.lastElementChild.textContent = action.classList.contains("copied") ? t("copied") : label ? t(label) : action.name;
  }
}

function toggleDetails(button, file) {
  const row = button.closest(".file-row");
  const previous = row.querySelector(".file-info");
  button.setAttribute("aria-expanded", String(!previous));
  if (previous) return previous.remove();
  const info = node("div", "file-info mono");
  const add = (value) => {
    const line = node("div");
    line.textContent = value;
    info.append(line);
  };
  const facts = [];
  if (file.size != null) facts.push(file.size + " B");
  if (file.date) facts.push(dateTime(file.date));
  if (facts.length) add(facts.join(" · "));
  const wheel = wheelTags(file.name);
  if (wheel) {
    const [, python, abi, platform] = wheel;
    add("Python: " + python + " · ABI: " + abi + " · " + platform);
  }
  if (file.hash) add((file.algorithm || "sha256").toUpperCase() + ": " + file.hash);
  for (const [label, value] of [["copyFileName", file.name], ["copyFileUrl", publicUrl(file.href, loc().href).href]]) {
    const copy = node("button", "btn-hash");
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
  const template = node("div", "file-row");
  template.innerHTML = `<div class="file-main">
    <button type="button" class="file-toggle" aria-expanded="false">${iconChevronDown(15)}</button><a class="file-name-link mono"></a>
  </div><div class="file-actions tabular">
    <span class="file-meta mono"><span></span><span></span></span>
    <button type="button" class="btn-hash mono">${iconCopy(12)}<span></span></button>
    <a class="btn-dl">${iconDownload(17)}</a>
  </div>`;

  return (file) => {
    const row = template.cloneNode(true);
    const link = row.querySelector(".file-name-link");
    const [meta, hash, download] = row.lastElementChild.children;
    const toggle = row.querySelector(".file-toggle");
    row.onclick = event => {
      if (!event.target.closest("a, .btn-hash, .file-info, .hash-manual")) toggleDetails(toggle, file);
    };
    const [size, date] = meta.children;
    link.href = download.href = file.href;
    link.download = download.download = file.name;
    translateAction(toggle);
    appendParts(link, FileName({ name: file.name }));
    if (file.yanked != null) {
      const note = node("span", "file-yanked");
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

let renderRow;
export function mountFileList(item, files, clearIfInside) {
  renderRow ??= createRowRenderer();
  const { box } = item;
  box.classList.remove("ver-files-status");
  box.removeAttribute("role");
  box.replaceChildren();
  const results = node("div", "file-filter-results");
  const limit = 50;
  let offset, matches, tags;
  item.tags = () => tags ??= files.map(fileTags);
  const empty = node("div", "ver-files-status");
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
    results.replaceChildren(matches.length ? batch : empty);
    box.style.setProperty("--rows", end - offset);
    filePages.update(offset, end, matches.length);
  }
  let active;
  item.translateFilters = () => {
    if (active) item.count.setAttribute("role", "status");
    else item.count.removeAttribute("role");
    item.count.textContent = active ? t("filteredFiles", matches.length, files.length) : t("files", files.length);
    if (!matches.length) empty.textContent = t("noFilesMatch");
    filePages.translate();
  };
  box.append(results, filePages.root);
  item.filter = filters => {
    active = Object.values(filters).some(Boolean);
    matches = active ? filterFiles(files, filters, item.tags()) : files;
    offset = 0;
    draw();
    item.translateFilters();
  };
}
