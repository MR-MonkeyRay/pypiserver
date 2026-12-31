/* Reading METADATA out of an archive without downloading all of it. */
import { ask } from "./api.js";

const text = (bytes) => new TextDecoder().decode(bytes);
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const limit = 8e6;
const unreadable = () => new Error("unreadable");
const check = (reply) => {
  if (reply.ok) return reply;
  reply.body?.cancel();
  throw new Error(reply.status === 401 || reply.status === 403 ? "locked" : "unreadable");
};

/** Hand out bytes of a stream piece by piece, and stop at a sane size. */
const reader = (stream) => {
  const source = stream.getReader();
  let held = new Uint8Array(0), total = 0;
  return async (size) => {
    const parts = [held];
    let have = held.length;
    while (have < size) {
      const { value, done } = await source.read();
      if (done || (total += value.length) > limit) throw unreadable();
      parts.push(value);
      have += value.length;
    }
    const all = new Uint8Array(await new Blob(parts).arrayBuffer());
    held = all.subarray(size);
    return all.subarray(0, size);
  };
};

const slice = async (url, range) => {
  const reply = check(await ask(url, { headers: { Range: `bytes=${range}` } }));
  const whole = Number((reply.headers.get("Content-Range") || "").split("/")[1]);
  // A proxy that ignores Range would send the whole file: only accept small ones.
  if (!whole && Number(reply.headers.get("Content-Length")) > 1e6) {
    reply.body?.cancel();
    throw unreadable();
  }
  const bytes = new Uint8Array(await reply.arrayBuffer());
  return { bytes, whole: whole || bytes.length, partial: Boolean(whole) };
};

// Zip archives keep their table of contents at the end: read only that part.
const fromZip = async (url) => {
  const { bytes: tail, whole, partial } = await slice(url, "-65536");
  const start = whole - tail.length;
  const read = async (from, to) => {
    if (from >= start) return tail.subarray(from - start, to - start);
    if (!partial) throw unreadable();
    return (await slice(url, `${from}-${Math.min(to, whole) - 1}`)).bytes;
  };
  let end = tail.length - 22;
  while (end >= 0 && view(tail).getUint32(end, true) !== 0x06054b50) end -= 1;
  if (end < 0) throw unreadable();
  const from = view(tail).getUint32(end + 16, true);
  const list = await read(from, from + view(tail).getUint32(end + 12, true));
  const table = view(list);
  for (let at = 0; at + 46 <= list.length;) {
    const [nameSize, extraSize, noteSize] = [28, 30, 32].map((offset) => table.getUint16(at + offset, true));
    const name = text(list.subarray(at + 46, at + 46 + nameSize));
    if (/^[^/]+\.dist-info\/METADATA$|^([^/]+\/)?PKG-INFO$/.test(name)) {
      const [size, full, offset] = [20, 24, 42].map((place) => table.getUint32(at + place, true));
      if (size > limit || full > limit) throw unreadable();
      const entry = await read(offset, offset + 30 + nameSize + 2048 + size);
      const body = 30 + view(entry).getUint16(26, true) + view(entry).getUint16(28, true);
      const packed = entry.slice(body, body + size);
      if (!table.getUint16(at + 10, true)) return text(packed);
      return text(await reader(new Blob([packed]).stream().pipeThrough(new DecompressionStream("deflate-raw")))(full));
    }
    at += 46 + nameSize + extraSize + noteSize;
  }
  throw unreadable();
};

// Tarballs have no table of contents: stream until PKG-INFO, then hang up.
const fromTar = async (url) => {
  const stop = new AbortController();
  try {
    const reply = check(await ask(url, { signal: stop.signal }));
    const take = reader(reply.body.pipeThrough(new DecompressionStream("gzip")));
    for (;;) {
      const head = await take(512);
      const field = (from, to) => text(head.subarray(from, to)).replace(/\0.*$/s, "").trim();
      const name = [field(345, 500), field(0, 100)].filter(Boolean).join("/"), size = parseInt(field(124, 136), 8) || 0;
      if (!field(0, 100)) throw unreadable();
      const body = await take(Math.ceil(size / 512) * 512);
      if (/^[^/]+\/PKG-INFO$/.test(name)) return text(body.subarray(0, size));
    }
  } finally {
    stop.abort();
  }
};

const parse = (raw) => {
  const [, head, body] = raw.replace(/\r\n/g, "\n").match(/^([\s\S]*?)(?:\n\n([\s\S]*))?$/);
  const fields = {};
  for (const line of head.replace(/\n[ \t]+/g, "\n ").split(/\n(?! )/)) {
    const at = line.indexOf(":");
    if (at > 0) (fields[line.slice(0, at).toLowerCase()] ||= []).push(line.slice(at + 1).trim());
  }
  const one = (key) => (fields[key]?.[0] === "UNKNOWN" ? "" : fields[key]?.[0] || "");
  const inHead = (head.match(/^Description: ?((?:.*\n?(?:[ \t].*\n?|\n)*))/m) || [])[1];
  return { one, all: (key) => fields[key] || [], body: (body || inHead?.replace(/^(?: {7}\|| {8}|\t)/gm, "") || "").trim() };
};

const web = (value) => {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
};

/** What a page shows about one version. Throws "locked" or "unreadable". */
export const describe = async (files) => {
  const zip = files.find((file) => /\.(whl|zip|egg)$/i.test(file.name));
  const tar = files.find((file) => /\.(tar\.gz|tgz)$/i.test(file.name));
  if (!zip && !tar) throw unreadable();
  const { one, all, body } = parse(await (zip ? fromZip(zip.url) : fromTar(tar.url)));

  const person = (key) => one(key) || one(`${key}-email`).replace(/\s*<[^>]*>/g, "").replace(/"/g, "");
  const license = one("license-expression") || one("license").split("\n")[0].slice(0, 60)
    || all("classifier").filter((item) => item.startsWith("License ::")).map((item) => item.split(" :: ").pop()).join("，");
  const sites = all("project-url").map((item) => [item.slice(0, item.indexOf(",")).trim(), web(item.slice(item.indexOf(",") + 1).trim())]);
  sites.unshift(["主页", web(one("home-page"))]);
  const needs = all("requires-dist").map((item) => {
    const [, name, rest] = item.match(/^([\w.-]+)(.*)$/s) || [null, item, ""];
    const [range, marker = ""] = rest.replace(/[()]/g, "").split(";").map((part) => part.trim());
    return { name, range, marker, extra: marker.match(/\bextra\s*==\s*['"]([^'"]+)/)?.[1] || "" };
  });
  return {
    summary: one("summary"),
    python: one("requires-python"),
    license,
    author: person("author") || person("maintainer"),
    sites: sites.filter(([, url], at) => url && sites.findIndex(([, other]) => other?.href === url.href) === at)
      .map(([name, url]) => ({ name, href: url.href, host: url.hostname.replace(/^www\./, "") })),
    needs: needs.filter((need) => !need.extra),
    extras: Object.entries(Object.groupBy(needs.filter((need) => need.extra), (need) => need.extra)),
    body,
    type: one("description-content-type"),
  };
};
