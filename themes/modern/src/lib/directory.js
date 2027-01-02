export const pageSize = 100;

export function directoryPage(requested, length) {
  const page = Number(requested);
  const last = Math.max(1, Math.ceil(length / pageSize));
  return Number.isSafeInteger(page) && page > 0 ? Math.min(page, last) : 1;
}

export function directoryUrl(href, text, page) {
  const url = new URL(href);
  if (text.trim()) url.searchParams.set("q", text.trim());
  else url.searchParams.delete("q");
  if (page > 1) url.searchParams.set("page", page);
  else url.searchParams.delete("page");
  return url;
}
// Keep the shared search ranking intact. Name order needs no full-index copy,
// and metadata columns only need sorting once, not for every page.
export function directoryRows(entries, projects, { key, way }) {
  if (key === "name") {
    return way > 0 ? (i) => entries[i] : (i) => entries[entries.length - 1 - i];
  }
  if (!projects?.size) return (i) => entries[i];
  const sorted = entries.slice().sort((a, b) => {
    const left = projects.get(a.name)?.[key] ?? "";
    const right = projects.get(b.name)?.[key] ?? "";
    if (left === right) return a.name.localeCompare(b.name);
    if (left === "") return 1;
    if (right === "") return -1;
    return left < right ? -way : way;
  });
  return (i) => sorted[i];
}
