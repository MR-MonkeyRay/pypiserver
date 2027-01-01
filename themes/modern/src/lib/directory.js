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
