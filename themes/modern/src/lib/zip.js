const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) {
    c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
  }
  crcTable[n] = c >>> 0;
}

function updateCrc(crc, chunk) {
  let c = crc;
  for (let i = 0; i < chunk.length; i += 1) {
    c = crcTable[(c ^ chunk[i]) & 0xFF] ^ (c >>> 8);
  }
  return c;
}

function dosDateTime(date) {
  const d = date instanceof Date && !Number.isNaN(date.getTime()) ? date : new Date();
  const year = Math.max(1980, Math.min(2107, d.getFullYear()));
  const dosDate = ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
  const dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
  return { dosDate, dosTime };
}

export async function createZipBlob(entriesIterable, signal) {
  const encoder = new TextEncoder();
  const blobParts = [];
  const centralParts = [];
  let offset = 0;
  let count = 0;

  for await (const entry of entriesIterable) {
    signal?.throwIfAborted();
    const nameBytes = encoder.encode(entry.name);
    const { dosDate, dosTime } = dosDateTime(entry.lastModified);
    const chunks = [];
    let size = 0;
    let crc = 0xFFFFFFFF;

    if (entry.input && typeof entry.input.getReader === "function") {
      const reader = entry.input.getReader();
      try {
        while (true) {
          signal?.throwIfAborted();
          const { done, value } = await reader.read();
          signal?.throwIfAborted();
          if (done) break;
          if (value && value.byteLength) {
            const bytes = value instanceof Uint8Array ? value : new Uint8Array(value);
            crc = updateCrc(crc, bytes);
            size += bytes.byteLength;
            chunks.push(bytes);
          }
        }
      } catch (err) {
        try { await reader.cancel(); } catch {}
        throw err;
      }
    } else if (entry.input instanceof Uint8Array) {
      crc = updateCrc(crc, entry.input);
      size = entry.input.byteLength;
      chunks.push(entry.input);
    }

    crc = (crc ^ 0xFFFFFFFF) >>> 0;
    const localOffset = offset;

    const lfh = new Uint8Array(30 + nameBytes.length);
    const ldv = new DataView(lfh.buffer);
    ldv.setUint32(0, 0x04034B50, true);
    ldv.setUint16(4, 20, true);
    ldv.setUint16(6, 0x0800, true);
    ldv.setUint16(8, 0, true);
    ldv.setUint16(10, dosTime, true);
    ldv.setUint16(12, dosDate, true);
    ldv.setUint32(14, crc, true);
    ldv.setUint32(18, size, true);
    ldv.setUint32(22, size, true);
    ldv.setUint16(26, nameBytes.length, true);
    ldv.setUint16(28, 0, true);
    lfh.set(nameBytes, 30);

    blobParts.push(lfh, ...chunks);
    offset += lfh.byteLength + size;

    const cdh = new Uint8Array(46 + nameBytes.length);
    const cdv = new DataView(cdh.buffer);
    cdv.setUint32(0, 0x02014B50, true);
    cdv.setUint16(4, 20, true);
    cdv.setUint16(6, 20, true);
    cdv.setUint16(8, 0x0800, true);
    cdv.setUint16(10, 0, true);
    cdv.setUint16(12, dosTime, true);
    cdv.setUint16(14, dosDate, true);
    cdv.setUint32(16, crc, true);
    cdv.setUint32(20, size, true);
    cdv.setUint32(24, size, true);
    cdv.setUint16(28, nameBytes.length, true);
    cdv.setUint16(30, 0, true);
    cdv.setUint16(32, 0, true);
    cdv.setUint16(34, 0, true);
    cdv.setUint16(36, 0, true);
    cdv.setUint32(38, 0, true);
    cdv.setUint32(42, localOffset, true);
    cdh.set(nameBytes, 46);

    centralParts.push(cdh);
    count += 1;
  }

  signal?.throwIfAborted();
  const cdSize = centralParts.reduce((acc, p) => acc + p.byteLength, 0);
  const eocd = new Uint8Array(22);
  const edv = new DataView(eocd.buffer);
  edv.setUint32(0, 0x06054B50, true);
  edv.setUint16(4, 0, true);
  edv.setUint16(6, 0, true);
  edv.setUint16(8, count, true);
  edv.setUint16(10, count, true);
  edv.setUint32(12, cdSize, true);
  edv.setUint32(16, offset, true);
  edv.setUint16(20, 0, true);

  return new Blob([...blobParts, ...centralParts, eocd], { type: "application/zip" });
}
