import { appendParts, node } from "../lib/dom.js";
import { t } from "../lib/i18n.js";
import { groupByInitial, home, pageOf, project } from "../lib/site.js";
import MarkedName from "./MarkedName.js";
import { iconChevronDown } from "./icons.js";

const key = `pypi_groups:${home}`;
const anchorKey = `pypi_rail_anchor:${home}`;

function packageLink(entry, words) {
  const link = node("a", "rail-pkg-link");
  if (entry.name === project) {
    link.classList.add("active");
    link.setAttribute("aria-current", "page");
  }
  link.href = pageOf(entry.name, entry.version);
  link.title = entry.name;
  const label = node("span", "rail-pkg-name");
  if (words) appendParts(label, MarkedName({ ...entry, words }));
  else label.textContent = entry.name;
  link.appendChild(label);
  return link;
}

function showGroup(group, members, words) {
  const body = node("div");
  for (const entry of members) body.append(packageLink(entry, words));
  group.appendChild(body);
}

export function createPackageGroups(list, toggleAll) {
  let closed = new Set();
  try { closed = new Set(JSON.parse(localStorage.getItem(key))); } catch {}
  let groups = [];
  let filtered = false;
  let revealCurrent = true;
  // Keep the selected link in place when the recent history changes height.
  list.addEventListener("click", (event) => {
    const link = event.target.closest("a");
    if (!link || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    try {
      sessionStorage.setItem(anchorKey, JSON.stringify({ name: link.title, top: link.getBoundingClientRect().top }));
    } catch {}
  });
  const updateLabels = () => {
    const open = groups.some(({ group }) => group.open);
    toggleAll.dataset.open = String(open);
    toggleAll.title = t(open ? "collapseGroups" : "expandGroups");
    toggleAll.setAttribute("aria-label", toggleAll.title);
  };
  const save = () => {
    if (!filtered) {
      try { localStorage.setItem(key, JSON.stringify([...closed])); } catch {}
    }
    updateLabels();
  };
  toggleAll.onclick = () => {
    const expand = !groups.some(({ group }) => group.open);
    for (const item of groups) item.setOpen(expand);
    save();
  };
  const render = (entries, words, descending, empty) => {
    filtered = Boolean(words);
    groups = [];
    toggleAll.hidden = !entries.length;
    if (!entries.length) {
      list.replaceChildren(empty);
      return;
    }
    const frag = document.createDocumentFragment();
    for (const [letter, members] of groupByInitial(entries, descending)) {
      const group = node("details");
      const heading = node("summary");
      const count = node("span", "rail-group-count tabular");
      count.textContent = members.length;
      heading.innerHTML = iconChevronDown(12);
      heading.append(letter, count);
      group.append(heading);
      const setOpen = (open) => {
        if (group.open === open) return;
        group.open = open;
        if (open) showGroup(group, members, words);
        else group.lastElementChild.remove();
        if (!filtered) {
          if (members.some(({ name }) => name === project)) revealCurrent = false;
          if (open) closed.delete(letter);
          else closed.add(letter);
        }
      };
      heading.onclick = (event) => {
        event.preventDefault();
        setOpen(!group.open);
        save();
      };
      group.open = filtered || !closed.has(letter) || (revealCurrent && members.some(({ name }) => name === project));
      if (group.open) showGroup(group, members, words);
      groups.push({ group, setOpen });
      frag.append(group);
    }
    list.replaceChildren(frag);
    const current = project && !words && list.querySelector("[aria-current=page]");
    updateLabels();
    if (!current) {
      list.scrollTop = 0;
      return;
    }
    // Shortcuts and the package count finish rendering in the same tick.
    requestAnimationFrame(() => {
      if (!current.isConnected) return;
      let anchor;
      try {
        anchor = JSON.parse(sessionStorage.getItem(anchorKey));
        sessionStorage.removeItem(anchorKey);
      } catch {}
      const bounds = list.getBoundingClientRect();
      const top = bounds.top + current.closest("details").firstElementChild.offsetHeight;
      const target = anchor?.name === project
        ? Math.max(top, Math.min(anchor.top, bounds.bottom - current.offsetHeight)) : top;
      list.scrollTop += current.getBoundingClientRect().top - target;
    });
  };
  return { render, translate: updateLabels };
}
