export function node(tag, className) {
  const element = document.createElement(tag);
  if (tag === "button") element.type = "button";
  if (className) element.className = className;
  return element;
}

export function h(tag, children = "") {
  return { tag, children };
}

export function appendParts(parent, parts) {
  if (Array.isArray(parts)) {
    for (const part of parts) appendParts(parent, part);
    return;
  }
  if (parts == null || parts === false) return;
  if (typeof parts === "string" || typeof parts === "number") {
    parent.appendChild(document.createTextNode(String(parts)));
    return;
  }
  if (typeof parts === "object" && parts.tag) {
    const el = document.createElement(parts.tag);
    if (parts.tag === "mark") el.className = "hl";
    if (parts.children) appendParts(el, parts.children);
    parent.appendChild(el);
  }
}
