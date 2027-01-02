import { appendParts } from "../lib/dom.js";
import { t } from "../lib/i18n.js";
import { groupByInitial, home, pageOf, project } from "../lib/site.js";
import MarkedName from "./MarkedName.js";
import { iconChevronDown } from "./icons.js";

const batch = 40;
const key = `pypi_groups:${home}`;
const anchorKey = `pypi_rail_anchor:${home}`;
const listLabels = {};

function packageLink(entry, words) {
  const link = document.createElement("a");
  link.className = "rail-pkg-link";
  if (entry.name === project) {
    link.classList.add("active");
    link.setAttribute("aria-current", "page");
  }
  link.href = pageOf(entry.name);
  link.title = entry.name;
  const label = document.createElement("span");
  label.className = "rail-pkg-name";
  appendParts(label, MarkedName({ ...entry, words }));
  link.appendChild(label);
  return link;
}

// Keep the current package visible without mounting thousands of preceding links.
function showGroup(group, members, words) {
  const at = words ? -1 : members.findIndex(({ name }) => name === project);
  let start = Math.max(0, Math.min(members.length - batch, at - Math.floor(batch / 2)));
  let end = Math.min(start + batch, members.length);
  const body = document.createElement("div");
  const more = (before) => {
    const button = document.createElement("button");
    button.className = "group-more";
    button.type = "button";
    button.dataset.direction = before ? "previousPackages" : "morePackages";
    button.textContent = listLabels[button.dataset.direction];
    button.onclick = () => {
      const from = before ? Math.max(0, start - batch) : end;
      const to = before ? start : Math.min(end + batch, members.length);
      if (before) start = from;
      else end = to;
      const links = members.slice(from, to).map((entry) => packageLink(entry, words));
      if (before) button.after(...links);
      else button.before(...links);
      if (before ? !start : end === members.length) button.remove();
      links[0].focus();
    };
    return button;
  };
  if (start) body.append(more(true));
  for (let i = start; i < end; i++) body.append(packageLink(members[i], words));
  if (end < members.length) body.append(more(false));
  group.appendChild(body);
}

export function createPackageGroups(list, toggleAll) {
  let closed = new Set();
  try { closed = new Set(JSON.parse(localStorage.getItem(key))); } catch {}
  let groups = [];
  let filtered = false;
  let revealCurrent = true;
  // The mounted batch can change across pages, so anchor the link, not scrollTop.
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
    toggleAll.title = listLabels[open ? "collapseGroups" : "expandGroups"];
    toggleAll.setAttribute("aria-label", toggleAll.title);
    for (const button of list.querySelectorAll(".group-more")) button.textContent = listLabels[button.dataset.direction];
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
      const group = document.createElement("details");
      const heading = document.createElement("summary");
      const count = document.createElement("span");
      count.className = "rail-group-count tabular";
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
  const translate = () => {
    for (const name of ["morePackages", "previousPackages", "collapseGroups", "expandGroups"]) listLabels[name] = t(name);
    updateLabels();
  };
  return { render, translate };
}
