export function publicUrl(href, base) {
  const url = new URL(href, base);
  url.username = url.password = url.search = "";
  if (!/^#\w+=[\da-f]+$/i.test(url.hash)) url.hash = "";
  return url;
}

const fields = ["name", "format", "os", "architecture", "python", "abi", "platform", "universal"];

export function releaseHash(version, filters) {
  const query = new URLSearchParams();
  for (const key of fields) if (filters[key]) query.set(key, filters[key]);
  const encoded = query.toString();
  return encodeURIComponent(version) + (encoded ? "?" + encoded : "");
}

export function parseHash(hash) {
  const [raw, search] = hash.slice(1).split("?", 2);
  const query = new URLSearchParams(search);
  const filters = {};
  for (const key of fields) {
    const value = query.get(key);
    if (value) filters[key] = key === "universal" ? value === "true" : value;
  }
  try {
    return { version: decodeURIComponent(raw), filters };
  } catch {
    return { version: null, filters: {} };
  }
}
