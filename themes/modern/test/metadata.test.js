import test from "node:test";
import assert from "node:assert/strict";
import { deflateRawSync, gzipSync } from "node:zlib";

globalThis.document = { cookie: "", documentElement: {}, body: { dataset: { project: "demo" } }, createElement: () => ({}) };
globalThis.location = new URL("http://localhost/simple/demo/");
const { describe } = await import("../src/lib/metadata.js");
const inspect = (name = "demo.whl") => describe([{ name, url: `/packages/${name}` }]);

const serve = (t, bytes) => {
  const ranges = [];
  t.mock.method(globalThis, "fetch", async (_, { headers }) => {
    const range = headers.Range;
    ranges.push(range);
    const [, first, last] = range.match(/^bytes=(\d*)-(\d*)$/);
    const from = first ? Number(first) : Math.max(0, bytes.length - Number(last));
    const to = first && last ? Number(last) + 1 : bytes.length;
    return new Response(bytes.subarray(from, to), {
      status: 206, headers: { "Content-Range": `bytes ${from}-${to - 1}/${bytes.length}` },
    });
  });
  return ranges;
};

// A wheel with one deflated metadata file, optionally using ZIP64 offsets.
const wheel = (value, { wide = false, comment = 0, extra = 0, size = Buffer.byteLength(value) } = {}) => {
  const name = Buffer.from("demo-1.dist-info/METADATA"), data = deflateRawSync(value);
  const local = Buffer.alloc(30 + name.length + extra);
  local.writeUInt32LE(0x04034b50);
  local.writeUInt16LE(8, 8);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(size, 22);
  local.writeUInt16LE(name.length, 26);
  local.writeUInt16LE(extra, 28);
  name.copy(local, 30);
  const offset = local.length + data.length;
  const entry = Buffer.alloc(46 + name.length + (wide ? 28 : 0));
  entry.writeUInt32LE(0x02014b50);
  entry.writeUInt16LE(8, 10);
  entry.writeUInt32LE(wide ? 0xffffffff : data.length, 20);
  entry.writeUInt32LE(wide ? 0xffffffff : size, 24);
  entry.writeUInt16LE(name.length, 28);
  name.copy(entry, 46);
  const end = Buffer.alloc(22 + comment), record = Buffer.alloc(wide ? 76 : 0);
  if (wide) {
    entry.writeUInt16LE(28, 30);
    entry.writeUInt32LE(0xffffffff, 42);
    const at = 46 + name.length;
    entry.writeUInt16LE(1, at);
    entry.writeUInt16LE(24, at + 2);
    entry.writeBigUInt64LE(BigInt(size), at + 4);
    entry.writeBigUInt64LE(BigInt(data.length), at + 12);
    record.writeUInt32LE(0x06064b50);
    record.writeBigUInt64LE(44n, 4);
    record.writeBigUInt64LE(BigInt(entry.length), 40);
    record.writeBigUInt64LE(BigInt(offset), 48);
    record.writeUInt32LE(0x07064b50, 56);
    record.writeBigUInt64LE(BigInt(offset + entry.length), 64);
  }
  end.writeUInt32LE(0x06054b50);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(wide ? 0xffffffff : entry.length, 12);
  end.writeUInt32LE(wide ? 0xffffffff : offset, 16);
  end.writeUInt16LE(comment, 20);
  return Buffer.concat([local, data, entry, record, end]);
};

test("dependency labels, old ranges, direct URLs, both marker directions and modern body boundaries", async (t) => {
  serve(t, wheel([
    "Metadata-Version: 2.1",
    "Name: demo",
    "Home-page: https://www.example.org",
    "Project-URL: Duplicate, https://www.example.org/",
    "Project-URL: Link, javascript:alert(1)",
    "Requires-Dist: uvicorn[standard]>=0.29; extra == 'server' or 'ops' == extra",
    "Requires-Dist: requests (>=2.0)",
    "Requires-Dist: foo [bar, baz] @ https://example.org/path;a?q==b ; python_version < '3.13'",
    "", "Name: x", "Requires-Dist: not-a-header",
  ].join("\r\n")));
  const { needs, extras, body, sites } = await inspect();
  assert.deepEqual(needs, [
    { name: "requests", label: "requests", range: ">=2.0", marker: "", extras: [] },
    { name: "foo", label: "foo[bar,baz]", range: "", marker: "python_version < '3.13'", extras: [] },
  ]);
  const uvicorn = { name: "uvicorn", label: "uvicorn[standard]", range: ">=0.29", marker: "extra == 'server' or 'ops' == extra", extras: ["server", "ops"] };
  assert.deepEqual(extras, [["server", [uvicorn]], ["ops", [uvicorn]]]);
  assert.equal(body, "Name: x\nRequires-Dist: not-a-header");
  assert.deepEqual(sites, [{ name: "", href: "https://www.example.org/", host: "example.org" }]);
});

for (const version of ["1.2", "2.0"]) test(`folded ${version} Description preserves blank lines without swallowing headers`, async (t) => {
  serve(t, wheel(`Metadata-Version: ${version}\nDescription: Example\n\n        More\n       |Last\n\nAuthor: Tester\n`));
  const facts = await inspect();
  assert.equal(facts.body, "Example\n\nMore\nLast");
  assert.equal(facts.author, "Tester");
});

test("ZIP64, maximum comment and a long local extra field outside the tail", async (t) => {
  const ranges = serve(t, wheel("Summary: Readable", { wide: true, comment: 65535, extra: 4096 }));
  assert.equal((await inspect()).summary, "Readable");
  assert.equal(ranges[0], "bytes=-65557");
  assert.ok(ranges.includes("bytes=0-29"));
});

test("inflation cannot exceed the entry's declared metadata size", async (t) => {
  serve(t, wheel("x".repeat(200_000), { size: 512 }));
  await assert.rejects(inspect(), /unreadable/);
});

test("a chunked proxy ignoring Range is cut off midstream", async (t) => {
  let cancelled = false, sent = 0;
  t.mock.method(globalThis, "fetch", async () => new Response(new ReadableStream({
    pull(controller) {
      if (++sent > 20) controller.close();
      else controller.enqueue(new Uint8Array(100_000));
    },
    cancel() { cancelled = true; },
  })));
  await assert.rejects(inspect(), /unreadable/);
  assert.ok(cancelled && sent < 20);
});

const entry = (name, value, type = "0", binary = false) => {
  const data = typeof value === "string" ? Buffer.from(value) : value;
  const head = Buffer.alloc(512);
  head.write(name);
  if (binary) { head[124] = 128; head.writeBigUInt64BE(BigInt(data.length), 128); }
  else head.write(data.length.toString(8).padStart(11, "0"), 124);
  head.write(type, 156);
  return [head, data, Buffer.alloc((512 - data.length % 512) % 512)];
};
const tar = (...entries) => gzipSync(Buffer.concat([...entries.flat(), Buffer.alloc(1024)]));
const path = "long-name".repeat(15) + "/PKG-INFO";
for (const type of ["g", "x", "L"]) test(`tar ${type} extended paths and unaligned metadata use ranged requests`, async (t) => {
  const value = type === "L" ? `${path}\0` : `${path.length + 10} path=${path}\n`;
  const ranges = serve(t, tar(entry("././@LongLink", value, type), entry("truncated", "Summary: Readable")));
  assert.equal((await inspect("demo.tar.gz")).summary, "Readable");
  assert.deepEqual(ranges, ["bytes=0-"]);
});

test("tar skips a large base-256 entry without charging it to the metadata limit", async (t) => {
  serve(t, tar(entry("src/data", Buffer.alloc(8_000_001), "0", true), entry("demo/PKG-INFO", "Summary: After data")));
  assert.equal((await inspect("demo.tgz")).summary, "After data");
});

test("tar rejects an oversized declared metadata size before buffering it", async (t) => {
  serve(t, tar(entry("pax", "16 size=8000001\n", "x"), entry("PKG-INFO", "Summary: Too big")));
  await assert.rejects(inspect("demo.tgz"), /unreadable/);
});

for (const name of ["demo.whl", "demo.tar.gz"]) test(`switching releases interrupts an in-flight ${name} read`, async (t) => {
  const controller = new AbortController();
  let notify;
  const started = new Promise((resolve) => { notify = resolve; });
  t.mock.method(globalThis, "fetch", async (_, { signal }) => {
    notify();
    return new Promise((_, reject) => signal.addEventListener("abort", () => reject(signal.reason)));
  });
  const result = describe([{ name, url: `/packages/${name}` }], controller.signal);
  await started;
  controller.abort();
  await assert.rejects(result, { name: "AbortError" });
});

test("archive authentication failures are distinct from malformed archives", async (t) => {
  t.mock.method(globalThis, "fetch", async () => new Response(null, { status: 403 }));
  await assert.rejects(inspect(), /locked/);
  await assert.rejects(inspect("demo.tar.gz"), /locked/);
});
