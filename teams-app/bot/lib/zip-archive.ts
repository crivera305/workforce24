import { crc32, deflateRawSync, inflateRawSync } from "node:zlib";

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const EOCD_SIG = 0x06054b50;
const MAX_ENTRIES = 4000;
const MAX_UNCOMPRESSED = 80 * 1024 * 1024;

export type ZipEntries = Record<string, Buffer>;

function dosDateTime(date = new Date()): { time: number; date: number } {
  const time =
    ((date.getHours() & 0x1f) << 11) | ((date.getMinutes() & 0x3f) << 5) | (Math.floor(date.getSeconds() / 2) & 0x1f);
  const dosDate =
    (((date.getFullYear() - 1980) & 0x7f) << 9) | (((date.getMonth() + 1) & 0xf) << 5) | (date.getDate() & 0x1f);
  return { time, date: dosDate };
}

export function assertSafeZipName(name: string): string {
  const normalized = String(name || "").replace(/\\/g, "/").replace(/^\.\//, "");
  if (
    !normalized ||
    normalized.startsWith("/") ||
    normalized.includes("\0") ||
    normalized.split("/").some((part) => part === ".." || part === "")
  ) {
    throw new Error(`Invalid zip entry "${name}".`);
  }
  return normalized;
}

function u16(value: number): Buffer {
  const buf = Buffer.alloc(2);
  buf.writeUInt16LE(value & 0xffff, 0);
  return buf;
}

function u32(value: number): Buffer {
  const buf = Buffer.alloc(4);
  buf.writeUInt32LE(value >>> 0, 0);
  return buf;
}

export function createZip(files: Record<string, string | Buffer>): Buffer {
  const names = Object.keys(files);
  if (names.length > MAX_ENTRIES) throw new Error("Zip has too many files.");
  const { time, date } = dosDateTime();
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  let uncompressedTotal = 0;

  for (const rawName of names.sort((a, b) => a.localeCompare(b))) {
    const name = assertSafeZipName(rawName);
    if (name.endsWith("/")) continue;
    const data = Buffer.isBuffer(files[rawName]) ? (files[rawName] as Buffer) : Buffer.from(String(files[rawName]), "utf8");
    uncompressedTotal += data.length;
    if (uncompressedTotal > MAX_UNCOMPRESSED) throw new Error("Zip contents are too large.");
    const compressed = deflateRawSync(data);
    const crc = crc32(data) >>> 0;
    const nameBuf = Buffer.from(name, "utf8");
    const local = Buffer.concat([
      u32(LOCAL_SIG),
      u16(20),
      u16(0),
      u16(8),
      u16(time),
      u16(date),
      u32(crc),
      u32(compressed.length),
      u32(data.length),
      u16(nameBuf.length),
      u16(0),
      nameBuf,
      compressed,
    ]);
    const central = Buffer.concat([
      u32(CENTRAL_SIG),
      u16(20),
      u16(20),
      u16(0),
      u16(8),
      u16(time),
      u16(date),
      u32(crc),
      u32(compressed.length),
      u32(data.length),
      u16(nameBuf.length),
      u16(0),
      u16(0),
      u16(0),
      u16(0),
      u32(0),
      u32(offset),
      nameBuf,
    ]);
    locals.push(local);
    centrals.push(central);
    offset += local.length;
  }

  const centralDir = Buffer.concat(centrals);
  const eocd = Buffer.concat([
    u32(EOCD_SIG),
    u16(0),
    u16(0),
    u16(centrals.length),
    u16(centrals.length),
    u32(centralDir.length),
    u32(offset),
    u16(0),
  ]);
  return Buffer.concat([...locals, centralDir, eocd]);
}

function findEocd(buf: Buffer): number {
  const min = Math.max(0, buf.length - 22 - 0xffff);
  for (let i = buf.length - 22; i >= min; i -= 1) {
    if (buf.readUInt32LE(i) === EOCD_SIG) return i;
  }
  throw new Error("File is not a valid zip archive.");
}

export function readZip(input: Buffer): ZipEntries {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < 22) throw new Error("File is not a valid zip archive.");
  const eocd = findEocd(buf);
  const count = buf.readUInt16LE(eocd + 10);
  const centralSize = buf.readUInt32LE(eocd + 12);
  const centralOffset = buf.readUInt32LE(eocd + 16);
  if (count > MAX_ENTRIES) throw new Error("Zip has too many files.");
  if (centralOffset + centralSize > buf.length) throw new Error("File is not a valid zip archive.");

  const entries: ZipEntries = {};
  let cursor = centralOffset;
  let uncompressedTotal = 0;
  for (let i = 0; i < count; i += 1) {
    if (cursor + 46 > buf.length || buf.readUInt32LE(cursor) !== CENTRAL_SIG) {
      throw new Error("File is not a valid zip archive.");
    }
    const method = buf.readUInt16LE(cursor + 10);
    const crc = buf.readUInt32LE(cursor + 16);
    const compressedSize = buf.readUInt32LE(cursor + 20);
    const uncompressedSize = buf.readUInt32LE(cursor + 24);
    const nameLen = buf.readUInt16LE(cursor + 28);
    const extraLen = buf.readUInt16LE(cursor + 30);
    const commentLen = buf.readUInt16LE(cursor + 32);
    const localOffset = buf.readUInt32LE(cursor + 42);
    const nameEnd = cursor + 46 + nameLen;
    if (nameEnd > buf.length) throw new Error("File is not a valid zip archive.");
    const name = assertSafeZipName(buf.subarray(cursor + 46, nameEnd).toString("utf8"));
    cursor += 46 + nameLen + extraLen + commentLen;
    if (cursor > buf.length) throw new Error("File is not a valid zip archive.");
    if (name.endsWith("/")) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== LOCAL_SIG) {
      throw new Error("File is not a valid zip archive.");
    }
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    if (dataStart + compressedSize > buf.length) throw new Error("File is not a valid zip archive.");
    const compressed = buf.subarray(dataStart, dataStart + compressedSize);
    if (uncompressedSize > MAX_UNCOMPRESSED - uncompressedTotal) {
      throw new Error("Zip contents are too large.");
    }
    let data: Buffer;
    if (method === 0) {
      data = Buffer.from(compressed);
    } else if (method === 8) {
      // Cap decompression output so a small archive cannot expand past the
      // remaining budget (declared sizes in the header are untrusted).
      const remaining = Math.max(1, MAX_UNCOMPRESSED - uncompressedTotal);
      try {
        data = inflateRawSync(compressed, { maxOutputLength: remaining });
      } catch (err) {
        if ((err as NodeJS.ErrnoException)?.code === "ERR_BUFFER_TOO_LARGE") {
          throw new Error("Zip contents are too large.");
        }
        throw new Error(`Corrupt zip entry "${name}".`);
      }
    } else {
      throw new Error(`Unsupported zip compression in "${name}".`);
    }
    if (data.length !== uncompressedSize) throw new Error(`Corrupt zip entry "${name}".`);
    if ((crc32(data) >>> 0) !== crc) throw new Error(`Corrupt zip entry "${name}".`);
    uncompressedTotal += data.length;
    if (uncompressedTotal > MAX_UNCOMPRESSED) throw new Error("Zip contents are too large.");
    entries[name] = data;
  }
  return entries;
}

