/* Reading METADATA out of an archive without downloading all of it. */
import { ask } from "./api.js";

const decoder = new TextDecoder();
const text = (bytes) => decoder.decode(bytes);
const view = (bytes) => new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
const limit = 8e6;
const unreadable = () => new Error("unreadable");
const request = async (url, range, signal) => {
  const reply = await ask(url, { headers: { Range: `bytes=${range}` }, signal });
  if (reply.ok && reply.body) return reply;
  reply.body?.cancel();
  throw new Error(reply.status === 401 || reply.status === 403 ? "locked" : "unreadable");
};

// Do not trust Content-Length, compressed sizes or a proxy to honor Range.
const bounded = (stream, remaining) => stream.pipeThrough(new TransformStream({
  transform(chunk, controller) {
    remaining -= chunk.byteLength;
    if (remaining < 0) throw unreadable();
    controller.enqueue(chunk);
  },
}));
const collect = async (stream, max) => new Uint8Array(await new Response(bounded(stream, max)).arrayBuffer());

// Zip archives keep their table of contents at the end: read only that part.
const fromZip = async (url, signal) => {
  const reply = await request(url, "-65557", signal); // EOCD plus the longest possible comment.
  const partial = reply.status === 206, max = partial ? 65557 : 1e6;
  if (Number(reply.headers.get("Content-Length")) > max) {
    reply.body.cancel();
    throw unreadable();
  }
  const tail = await collect(reply.body, max);
  const whole = partial ? Number(reply.headers.get("Content-Range")?.split("/")[1]) : tail.length;
  if (!Number.isSafeInteger(whole) || whole < tail.length) throw unreadable();
  const start = whole - tail.length;
  const read = async (from, size) => {
    if (!(from >= 0 && size <= limit && from + size <= whole)) throw unreadable();
    if (from >= start) return tail.subarray(from - start, from - start + size);
    const range = `${from}-${from + size - 1}`;
    const part = await request(url, range, signal);
    if (part.headers.get("Content-Range") !== `bytes ${range}/${whole}`) {
      part.body.cancel();
      throw unreadable();
    }
    const bytes = await collect(part.body, size);
    if (bytes.length !== size) throw unreadable();
    return bytes;
  };
  const footer = view(tail);
  let end = tail.length - 22;
  while (end >= 0 && (footer.getUint32(end, true) !== 0x06054b50 || end + 22 + footer.getUint16(end + 20, true) !== tail.length)) end--;
  if (end < 0) throw unreadable();
  let size = footer.getUint32(end + 12, true), offset = footer.getUint32(end + 16, true);
  if (size === 0xffffffff || offset === 0xffffffff) {
    const locator = view(await read(start + end - 20, 20));
    if (locator.getUint32(0, true) !== 0x07064b50) throw unreadable();
    const record = view(await read(Number(locator.getBigUint64(8, true)), 56));
    if (record.getUint32(0, true) !== 0x06064b50) throw unreadable();
    size = Number(record.getBigUint64(40, true));
    offset = Number(record.getBigUint64(48, true));
  }
  const list = await read(offset, size), table = view(list);
  for (let at = 0; at + 46 <= list.length;) {
    if (table.getUint32(at, true) !== 0x02014b50) throw unreadable();
    const nameEnd = at + 46 + table.getUint16(at + 28, true);
    const extraEnd = nameEnd + table.getUint16(at + 30, true);
    if (extraEnd > list.length) throw unreadable();
    const name = text(list.subarray(at + 46, nameEnd));
    if (/^[^/]+\.dist-info\/METADATA$|^([^/]+\/)?PKG-INFO$/.test(name)) {
      const method = table.getUint16(at + 10, true);
      let full = table.getUint32(at + 24, true), packed = table.getUint32(at + 20, true), local = table.getUint32(at + 42, true);
      // ZIP64 supplies only the fields that overflowed, in this order.
      if ([full, packed, local].includes(0xffffffff)) {
        let pos = nameEnd;
        while (pos + 4 <= extraEnd && table.getUint16(pos, true) !== 1) pos += 4 + table.getUint16(pos + 2, true);
        if (pos + 4 > extraEnd) throw unreadable();
        const stop = pos + 4 + table.getUint16(pos + 2, true);
        pos += 4;
        const extend = (value) => {
          if (value !== 0xffffffff) return value;
          pos += 8;
          if (pos > stop || stop > extraEnd) throw unreadable();
          return Number(table.getBigUint64(pos - 8, true));
        };
        full = extend(full); packed = extend(packed); local = extend(local);
      }
      if (packed > limit || full > limit || ![0, 8].includes(method)) throw unreadable();
      const header = view(await read(local, 30));
      if (header.getUint32(0, true) !== 0x04034b50) throw unreadable();
      const data = await read(local + 30 + header.getUint16(26, true) + header.getUint16(28, true), packed);
      const bytes = method ? await collect(new Blob([data]).stream().pipeThrough(new DecompressionStream("deflate-raw")), full) : data;
      if (bytes.length !== full) throw unreadable();
      return text(bytes);
    }
    at = extraEnd + table.getUint16(at + 32, true);
  }
  throw unreadable();
};

// Discard skipped tar blocks and copy only fields spanning several chunks.
const reader = (source) => {
  let held = new Uint8Array();
  return async (size, skip = false) => {
    if (!Number.isSafeInteger(size) || size < 0 || (!skip && size > limit)) throw unreadable();
    let result;
    for (let at = 0; at < size;) {
      if (!held.length) {
        const { value, done } = await source.read();
        if (done) throw unreadable();
        held = value;
      }
      const count = Math.min(held.length, size - at);
      if (!skip) {
        if (count === size) result = held.subarray(0, count);
        else (result ||= new Uint8Array(size)).set(held.subarray(0, count), at);
      }
      held = held.subarray(count);
      at += count;
    }
    return result;
  };
};

// PAX lengths count bytes including the prefix and newline, not characters.
const attributes = (bytes, target) => {
  for (let at = 0; at < bytes.length;) {
    const space = bytes.indexOf(32, at);
    if (space < 0) throw unreadable();
    const end = at + Number(text(bytes.subarray(at, space)));
    if (!Number.isInteger(end) || end <= space || end > bytes.length) throw unreadable();
    const pair = text(bytes.subarray(space + 1, end - 1));
    if (pair.startsWith("path=")) target.path = pair.slice(5);
    if (pair.startsWith("size=")) target.size = Number(pair.slice(5));
    at = end;
  }
};

// Tarballs have no table of contents: stop at PKG-INFO and bound the scan
// separately from the 8 MB limit on any field kept in memory.
const fromTar = async (url, signal) => {
  const reply = await request(url, "0-", signal);
  const stream = bounded(reply.body, 32e6).pipeThrough(new DecompressionStream("gzip"));
  const source = bounded(stream, 64e6).getReader();
  try {
    const take = reader(source);
    const global = {};
    let pending = {};
    for (;;) {
      const head = await take(512);
      const field = (from, to) => text(head.subarray(from, to)).split("\0", 1)[0];
      if (!head[0]) throw unreadable();
      const type = String.fromCharCode(head[156]);
      let size = parseInt(field(124, 136), 8);
      if (head[124] & 0x80) {
        size = head[124] & 0x7f;
        for (const byte of head.subarray(125, 136)) size = size * 256 + byte;
      }
      if (type === "x" || type === "g" || type === "L") {
        if (!size) continue;
        const data = await take(size);
        if (type === "L") pending.path = text(data).replace(/\0.*$/s, "").replace(/\n$/, "");
        else attributes(data, type === "g" ? global : pending);
        await take((512 - size % 512) % 512, true);
        continue;
      }
      const name = pending.path ?? global.path ?? field(0, 100);
      size = pending.size ?? global.size ?? size;
      pending = {};
      if ((type === "0" || type === "\0") && /(?:^|\/)PKG-INFO$/.test(name)) return text(await take(size));
      await take(Math.ceil(size / 512) * 512, true);
    }
  } finally {
    // The metadata usually precedes the rest of the archive.
    source.cancel().catch(() => {});
  }
};

const parse = (raw) => {
  const data = raw.replace(/\r\n/g, "\n"), fields = Object.create(null);
  const one = (key) => fields[key]?.[0] === "UNKNOWN" ? "" : fields[key]?.[0] || "";
  let at = 0;
  const header = /([\w-]+):(.*(?:\n[ \t].*)*)/y;
  while (at < data.length) {
    header.lastIndex = at;
    const match = header.exec(data);
    if (!match) break;
    const key = match[1].toLowerCase();
    let value = match[2];
    at = header.lastIndex + 1;
    // Older metadata put the body in a folded header, sometimes with empty lines.
    if (key === "description" && Number(one("metadata-version")) < 2.1) {
      const rest = /(?:\n+[ \t].*)+/y;
      rest.lastIndex = at;
      const more = rest.exec(data);
      if (more) { value += `\n${more[0]}`; at = rest.lastIndex + 1; }
      while (data[at] === "\n") at++;
    }
    (fields[key] ||= []).push(value.replace(/\n(?: {7}\|| {8}|[ \t])/g, "\n").trim());
  }
  return { one, all: (key) => fields[key] || [], body: data.slice(at).trim() || one("description") };
};

const web = (value) => {
  try {
    const url = new URL(value);
    return /^https?:$/.test(url.protocol) ? url : null;
  } catch {
    return null;
  }
};

const dependency = (item) => {
  const [, name, options, rest] = item.match(/^([\w.-]+)\s*(?:\[([^\]]*)\])?(.*)$/s);
  const parts = rest.trim();
  // A direct URL can itself contain semicolons; its marker needs whitespace.
  const direct = parts.startsWith("@"), split = direct ? parts.search(/\s;/) : parts.indexOf(";");
  const marker = split < 0 ? "" : parts.slice(split + (direct ? 2 : 1)).trim();
  const range = direct ? "" : (split < 0 ? parts : parts.slice(0, split)).trim().replace(/^\((.*)\)$/s, "$1").trim();
  const label = options ? `${name}[${options.replace(/\s/g, "")}]` : name;
  const extras = new Set();
  for (const [, right, left] of marker.matchAll(/\bextra\s*==\s*['"]([^'"]+)['"]|['"]([^'"]+)['"]\s*==\s*extra\b/gi)) extras.add(right || left);
  return { name, label, range, marker, extras: [...extras] };
};

/** What a page shows about one version. Throws "locked" or "unreadable". */
export const describe = async (files, signal) => {
  const zip = files.find((file) => /\.(whl|zip|egg)$/i.test(file.name));
  const tar = files.find((file) => /\.(tar\.gz|tgz)$/i.test(file.name));
  if (!zip && !tar) throw unreadable();
  const raw = await (zip ? fromZip(zip.url, signal) : fromTar(tar.url, signal));
  signal?.throwIfAborted();
  const { one, all, body } = parse(raw);

  const person = (key) => one(key) || one(`${key}-email`).replace(/<[^<>]*>|"/g, "").trim();
  const license = one("license-expression") || one("license").split("\n", 1)[0].slice(0, 60)
    || all("classifier").filter((item) => item.startsWith("License ::")).map((item) => item.split(" :: ").pop()).join(", ");
  const sites = new Map(), extras = new Map(), needs = [];
  const site = (name, value) => {
    const url = web(value);
    if (url && !sites.has(url.href)) sites.set(url.href, { name, href: url.href, host: url.hostname.replace(/^www\./, "") });
  };
  if (one("home-page")) site("", one("home-page"));
  for (const item of all("project-url")) {
    const comma = item.indexOf(",");
    if (comma >= 0) site(item.slice(0, comma).trim(), item.slice(comma + 1).trim());
  }
  for (const item of all("requires-dist")) {
    if (!/^[\w.-]/.test(item)) continue;
    const need = dependency(item);
    if (!need.extras.length) needs.push(need);
    for (const name of need.extras) {
      if (!extras.has(name)) extras.set(name, []);
      extras.get(name).push(need);
    }
  }
  return {
    summary: one("summary"),
    python: one("requires-python"),
    license,
    author: person("author") || person("maintainer"),
    sites: [...sites.values()], needs, extras: [...extras], body,
    type: one("description-content-type"),
  };
};
