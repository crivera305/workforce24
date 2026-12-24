/**
 * Text extraction helpers for Knowledge Base documents.
 *
 * Standard Office formats (.docx, .xlsx) are ZIP containers; we parse the
 * minimal OOXML needed with Node's built-in zlib so ingestion works without
 * adding native dependencies. PDFs are parsed for text operators (including
 * Flate-compressed content streams). Legacy binary formats fall back to a
 * bounded text scan.
 */
import { inflateRawSync, inflateSync } from "node:zlib";

export type KnowledgeTextExtraction = {
  text: string;
  status: "extracted" | "empty" | "error";
  error?: string;
};

export type KnowledgeFileType = "txt" | "csv" | "excel" | "doc" | "pdf";

const TEXT_EXTENSIONS = new Set([
  "txt",
  "md",
  "markdown",
  "text",
  "log",
  "json",
  "yaml",
  "yml",
  "xml",
  "html",
  "htm",
]);
const CSV_EXTENSIONS = new Set(["csv", "tsv"]);
const EXCEL_EXTENSIONS = new Set(["xlsx", "xlsm", "xlsb", "xls"]);
const DOC_EXTENSIONS = new Set(["docx", "doc", "rtf"]);
const PDF_EXTENSIONS = new Set(["pdf"]);
const ARCHIVE_EXTENSIONS = new Set(["zip"]);

export type ZipReadOptions = {
  /** Maximum number of readable entries returned. */
  maxEntries?: number;
  /** Maximum uncompressed size for any single entry. */
  maxEntryBytes?: number;
  /** Maximum combined uncompressed size across all returned entries. */
  maxTotalBytes?: number;
};

/** Extensions accepted by the Knowledge Base (lowercase, without leading dot). */
export const ALLOWED_KNOWLEDGE_EXTENSIONS = [
  ...TEXT_EXTENSIONS,
  ...CSV_EXTENSIONS,
  ...EXCEL_EXTENSIONS,
  ...DOC_EXTENSIONS,
  ...PDF_EXTENSIONS,
].sort();

export function knowledgeExtension(fileName: string): string {
  const match = /\.([a-z0-9]+)$/i.exec(fileName.trim());
  return match ? match[1].toLowerCase() : "";
}

export function isSupportedKnowledgeFile(fileName: string): boolean {
  return ALLOWED_KNOWLEDGE_EXTENSIONS.includes(knowledgeExtension(fileName));
}

/** ZIP archives are unpacked on upload and are not stored as documents themselves. */
export function isZipArchiveFile(fileName: string): boolean {
  return ARCHIVE_EXTENSIONS.has(knowledgeExtension(fileName));
}

export function classifyKnowledgeFile(fileName: string): KnowledgeFileType | null {
  const ext = knowledgeExtension(fileName);
  if (TEXT_EXTENSIONS.has(ext)) return "txt";
  if (CSV_EXTENSIONS.has(ext)) return "csv";
  if (EXCEL_EXTENSIONS.has(ext)) return "excel";
  if (DOC_EXTENSIONS.has(ext)) return "doc";
  if (PDF_EXTENSIONS.has(ext)) return "pdf";
  return null;
}

/* -------------------------------------------------------------------------- */
/* XML decoding                                                               */
/* -------------------------------------------------------------------------- */

function decodeXmlEntities(input: string): string {
  return input
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex: string) => {
      try {
        return String.fromCodePoint(parseInt(hex, 16));
      } catch {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (_, dec: string) => {
      try {
        return String.fromCodePoint(parseInt(dec, 10));
      } catch {
        return "";
      }
    })
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");
}

function xmlTextRuns(xml: string): string {
  return (xml.match(/<(?:[a-zA-Z0-9]+:)?t(?:\s[^>]*)?>[\s\S]*?<\/(?:[a-zA-Z0-9]+:)?t>/g) ?? [])
    .map((block) =>
      decodeXmlEntities(
        block
          .replace(/^<(?:[a-zA-Z0-9]+:)?t(?:\s[^>]*)?>/, "")
          .replace(/<\/(?:[a-zA-Z0-9]+:)?t>$/, ""),
      ),
    )
    .join("");
}

/* -------------------------------------------------------------------------- */
/* Minimal ZIP / OOXML reader                                                 */
/* -------------------------------------------------------------------------- */

export function readZipEntries(buf: Buffer, options: ZipReadOptions = {}): Map<string, Buffer> {
  const entries = new Map<string, Buffer>();
  const maxEntries =
    typeof options.maxEntries === "number" && options.maxEntries > 0
      ? Math.floor(options.maxEntries)
      : 10_000;
  const maxEntryBytes =
    typeof options.maxEntryBytes === "number" && options.maxEntryBytes > 0
      ? Math.floor(options.maxEntryBytes)
      : 25 * 1024 * 1024;
  const maxTotalBytes =
    typeof options.maxTotalBytes === "number" && options.maxTotalBytes > 0
      ? Math.floor(options.maxTotalBytes)
      : 500 * 1024 * 1024;
  // Locate the End of Central Directory record (signature 0x06054b50).
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0 || eocd + 22 > buf.length) throw new Error("Not a valid ZIP archive.");
  const totalEntries = buf.readUInt16LE(eocd + 10);
  let offset = buf.readUInt32LE(eocd + 16);
  let totalRead = 0;
  for (let index = 0; index < totalEntries; index += 1) {
    if (entries.size >= maxEntries) break;
    if (offset + 46 > buf.length || buf.readUInt32LE(offset) !== 0x02014b50) break;
    const method = buf.readUInt16LE(offset + 10);
    const compressedSize = buf.readUInt32LE(offset + 20);
    const nameLen = buf.readUInt16LE(offset + 28);
    const extraLen = buf.readUInt16LE(offset + 30);
    const commentLen = buf.readUInt16LE(offset + 32);
    const localOffset = buf.readUInt32LE(offset + 42);
    const name = buf
      .subarray(offset + 46, offset + 46 + nameLen)
      .toString("utf8")
      .replace(/\\/g, "/");
    offset += 46 + nameLen + extraLen + commentLen;
    if (name.endsWith("/")) continue;
    if (localOffset + 30 > buf.length || buf.readUInt32LE(localOffset) !== 0x04034b50) continue;
    const localNameLen = buf.readUInt16LE(localOffset + 26);
    const localExtraLen = buf.readUInt16LE(localOffset + 28);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const data = buf.subarray(dataStart, dataStart + compressedSize);
    try {
      let out: Buffer | null = null;
      if (method === 0) {
        if (data.length <= maxEntryBytes) out = Buffer.from(data);
      } else if (method === 8) {
        // Cap output while inflating so decompression bombs cannot exhaust memory.
        out = inflateRawSync(data, { maxOutputLength: maxEntryBytes });
      }
      if (!out || totalRead + out.length > maxTotalBytes) continue;
      totalRead += out.length;
      entries.set(name, out);
    } catch {
      // Skip unreadable or oversized member and keep extracting the rest.
    }
  }
  return entries;
}

function zipEntryText(entries: Map<string, Buffer>, name: string): string | null {
  const data = entries.get(name);
  return data ? data.toString("utf8") : null;
}

/* -------------------------------------------------------------------------- */
/* DOCX                                                                       */
/* -------------------------------------------------------------------------- */

function extractDocx(buf: Buffer): string {
  const entries = readZipEntries(buf);
  const xml = zipEntryText(entries, "word/document.xml");
  if (!xml) return "";
  const lines: string[] = [];
  const paragraphs = xml.match(/<w:p[\s>][\s\S]*?<\/w:p>/g) ?? [];
  for (const paragraph of paragraphs) {
    const joined = xmlTextRuns(paragraph).replace(/\s+/g, " ").trim();
    if (joined) lines.push(joined);
  }
  return lines.join("\n").trim();
}

/* -------------------------------------------------------------------------- */
/* XLSX                                                                       */
/* -------------------------------------------------------------------------- */

function extractXlsx(buf: Buffer): string {
  const entries = readZipEntries(buf);
  const sharedXml = zipEntryText(entries, "xl/sharedStrings.xml") ?? "";
  const sharedStrings = (sharedXml.match(/<si[\s>][\s\S]*?<\/si>/g) ?? []).map((item) =>
    xmlTextRuns(item),
  );

  const sheetNames = [...entries.keys()]
    .filter((name) => /^xl\/worksheets\/sheet\d+\.xml$/i.test(name))
    .sort((a, b) => {
      const na = parseInt(a.replace(/\D+/g, ""), 10) || 0;
      const nb = parseInt(b.replace(/\D+/g, ""), 10) || 0;
      return na - nb;
    });
  const out: string[] = [];
  for (const sheetName of sheetNames) {
    const xml = zipEntryText(entries, sheetName) ?? "";
    const rows = xml.match(/<row[\s>][\s\S]*?<\/row>/g) ?? [];
    for (const row of rows) {
      const cells = row.match(/<c[\s>][\s\S]*?(?:\/>|<\/c>)/g) ?? [];
      const values: string[] = [];
      for (const cell of cells) {
        const typeMatch = /\st="([^"]+)"/.exec(cell);
        const type = typeMatch?.[1] ?? "";
        let value = "";
        if (type === "inlineStr") {
          value = xmlTextRuns(cell);
        } else if (type === "s") {
          const v = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? "";
          const idx = parseInt(v, 10);
          value = Number.isFinite(idx) ? sharedStrings[idx] ?? "" : "";
        } else {
          const v = /<v>([\s\S]*?)<\/v>/.exec(cell)?.[1] ?? "";
          value = decodeXmlEntities(v);
        }
        values.push(value.replace(/\s+/g, " ").trim());
      }
      const line = values.join("\t").trim();
      if (line) out.push(line);
    }
  }
  return out.join("\n").trim();
}

/* -------------------------------------------------------------------------- */
/* PDF                                                                        */
/* -------------------------------------------------------------------------- */

type PdfDict = Map<string, PdfValue>;

type PdfValue =
  | { t: "dict"; v: PdfDict }
  | { t: "array"; v: PdfValue[] }
  | { t: "name"; v: string }
  | { t: "num"; v: number }
  | { t: "str"; v: string }
  | { t: "ref"; v: number }
  | { t: "bool"; v: boolean }
  | { t: "null" };

const PDF_DELIMITERS = new Set(["(", ")", "<", ">", "[", "]", "{", "}", "/", "%"]);

function isPdfWhitespace(ch: string | undefined): boolean {
  return ch === " " || ch === "\n" || ch === "\r" || ch === "\t" || ch === "\f" || ch === "\0";
}

class PdfParser {
  constructor(readonly src: string, public pos = 0) {}

  skipWhitespace(): void {
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (isPdfWhitespace(ch)) {
        this.pos += 1;
        continue;
      }
      if (ch === "%") {
        while (this.pos < this.src.length && this.src[this.pos] !== "\n" && this.src[this.pos] !== "\r") {
          this.pos += 1;
        }
        continue;
      }
      break;
    }
  }

  parseNumberToken(): { value: number; raw: string } | null {
    const match = /^[+-]?(?:\d+\.?\d*|\.\d+)/.exec(this.src.slice(this.pos, this.pos + 40));
    if (!match) return null;
    this.pos += match[0].length;
    return { value: Number(match[0]), raw: match[0] };
  }

  parseName(): string {
    this.pos += 1; // '/'
    let out = "";
    while (this.pos < this.src.length) {
      const ch = this.src[this.pos];
      if (isPdfWhitespace(ch) || PDF_DELIMITERS.has(ch)) break;
      if (ch === "#" && /^[0-9a-fA-F]{2}$/.test(this.src.slice(this.pos + 1, this.pos + 3))) {
        out += String.fromCharCode(parseInt(this.src.slice(this.pos + 1, this.pos + 3), 16));
        this.pos += 3;
      } else {
        out += ch;
        this.pos += 1;
      }
    }
    return out;
  }

  parseLiteralString(): string {
    this.pos += 1; // '('
    let depth = 1;
    let out = "";
    while (this.pos < this.src.length && depth > 0) {
      const ch = this.src[this.pos];
      this.pos += 1;
      if (ch === "\\") {
        const next = this.src[this.pos];
        if (next === undefined) break;
        this.pos += 1;
        switch (next) {
          case "n":
            out += "\n";
            break;
          case "r":
            out += "\r";
            break;
          case "t":
            out += "\t";
            break;
          case "b":
            out += "\b";
            break;
          case "f":
            out += "\f";
            break;
          case "(":
          case ")":
          case "\\":
            out += next;
            break;
          case "\r":
            if (this.src[this.pos] === "\n") this.pos += 1;
            break;
          case "\n":
            break;
          default:
            if (/[0-7]/.test(next)) {
              let oct = next;
              while (oct.length < 3 && /[0-7]/.test(this.src[this.pos] ?? "")) {
                oct += this.src[this.pos];
                this.pos += 1;
              }
              out += String.fromCharCode(parseInt(oct, 8) & 0xff);
            } else {
              out += next;
            }
        }
        continue;
      }
      if (ch === "(") depth += 1;
      else if (ch === ")") {
        depth -= 1;
        if (depth === 0) break;
      }
      out += ch;
    }
    return out;
  }

  parseHexString(): string {
    this.pos += 1; // '<'
    let hex = "";
    while (this.pos < this.src.length && this.src[this.pos] !== ">") {
      const ch = this.src[this.pos];
      this.pos += 1;
      if (/[0-9a-fA-F]/.test(ch)) hex += ch;
    }
    if (this.src[this.pos] === ">") this.pos += 1;
    if (hex.length % 2 === 1) hex += "0";
    let out = "";
    for (let i = 0; i < hex.length; i += 2) {
      out += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
    }
    return out;
  }

  parseDictBody(): PdfDict {
    this.pos += 2; // '<<'
    const dict: PdfDict = new Map();
    while (this.pos < this.src.length) {
      this.skipWhitespace();
      if (this.src.startsWith(">>", this.pos)) {
        this.pos += 2;
        break;
      }
      if (this.src[this.pos] !== "/") {
        this.pos += 1;
        continue;
      }
      const key = this.parseName();
      const value = this.parseValue();
      if (value) dict.set(key, value);
    }
    return dict;
  }

  parseArray(): PdfValue[] {
    this.pos += 1; // '['
    const items: PdfValue[] = [];
    while (this.pos < this.src.length) {
      this.skipWhitespace();
      if (this.src[this.pos] === "]") {
        this.pos += 1;
        break;
      }
      const value = this.parseValue();
      if (!value) break;
      items.push(value);
    }
    return items;
  }

  parseValue(): PdfValue | null {
    this.skipWhitespace();
    if (this.pos >= this.src.length) return null;
    const ch = this.src[this.pos];
    if (ch === "<") {
      if (this.src[this.pos + 1] === "<") return { t: "dict", v: this.parseDictBody() };
      return { t: "str", v: this.parseHexString() };
    }
    if (ch === "(") return { t: "str", v: this.parseLiteralString() };
    if (ch === "[") return { t: "array", v: this.parseArray() };
    if (ch === "/") return { t: "name", v: this.parseName() };
    if (ch === "+" || ch === "-" || ch === "." || (ch >= "0" && ch <= "9")) {
      const save = this.pos;
      const first = this.parseNumberToken();
      if (!first) {
        this.pos = save + 1;
        return null;
      }
      if (Number.isInteger(first.value) && !first.raw.includes(".")) {
        const afterFirst = this.pos;
        this.skipWhitespace();
        if (this.pos > afterFirst) {
          const second = this.parseNumberToken();
          if (second && Number.isInteger(second.value) && !second.raw.includes(".")) {
            this.skipWhitespace();
            if (this.src[this.pos] === "R" && !/[A-Za-z0-9]/.test(this.src[this.pos + 1] ?? "")) {
              this.pos += 1;
              return { t: "ref", v: first.value };
            }
          }
        }
        this.pos = afterFirst;
      }
      return { t: "num", v: first.value };
    }
    const keyword = /^[A-Za-z*'"]+/.exec(this.src.slice(this.pos, this.pos + 20));
    if (keyword) {
      this.pos += keyword[0].length;
      if (keyword[0] === "true") return { t: "bool", v: true };
      if (keyword[0] === "false") return { t: "bool", v: false };
      if (keyword[0] === "null") return { t: "null" };
      return null;
    }
    this.pos += 1;
    return null;
  }
}

type PdfContentToken = { kind: "value"; value: PdfValue } | { kind: "op"; op: string };

function nextPdfContentToken(parser: PdfParser): PdfContentToken | null {
  parser.skipWhitespace();
  if (parser.pos >= parser.src.length) return null;
  const ch = parser.src[parser.pos];
  if (
    ch === "/" ||
    ch === "(" ||
    ch === "[" ||
    ch === "<" ||
    ch === "+" ||
    ch === "-" ||
    ch === "." ||
    (ch >= "0" && ch <= "9")
  ) {
    const value = parser.parseValue();
    return value ? { kind: "value", value } : null;
  }
  if (ch === "'" || ch === '"') {
    parser.pos += 1;
    return { kind: "op", op: ch };
  }
  const start = parser.pos;
  while (parser.pos < parser.src.length) {
    const c = parser.src[parser.pos];
    if (isPdfWhitespace(c) || PDF_DELIMITERS.has(c)) break;
    parser.pos += 1;
  }
  const op = parser.src.slice(start, parser.pos);
  if (!op) {
    parser.pos += 1;
    return null;
  }
  if (op === "BI") {
    // Skip inline image data so binary bytes aren't parsed as operators.
    const idMatch = /\sID[\s]/g;
    idMatch.lastIndex = parser.pos;
    const id = idMatch.exec(parser.src);
    if (id) {
      const ei = /\sEI(?=[\s]|$)/g;
      ei.lastIndex = idMatch.lastIndex;
      const end = ei.exec(parser.src);
      parser.pos = end ? ei.lastIndex : parser.src.length;
    } else {
      parser.pos = parser.src.length;
    }
  }
  return { kind: "op", op };
}

type PdfRawObject = { body: string; stream: Buffer | null };

function parsePdfObjects(raw: string, buf: Buffer): Map<number, PdfRawObject> {
  const objects = new Map<number, PdfRawObject>();
  const headerPattern = /(\d+)\s+(\d+)\s+obj\b/g;
  let match: RegExpExecArray | null;
  while ((match = headerPattern.exec(raw))) {
    const num = Number(match[1]);
    const start = match.index + match[0].length;
    const endobj = raw.indexOf("endobj", start);
    if (endobj < 0) break;
    const dictStart = start;
    const streamRegex = /\bstream(?:\r\n|\n|\r)/g;
    streamRegex.lastIndex = start;
    const streamMatch = streamRegex.exec(raw);
    let body: string;
    let stream: Buffer | null = null;
    let nextCursor = endobj + 6;
    if (streamMatch && streamMatch.index < endobj) {
      body = raw.slice(dictStart, streamMatch.index).trim();
      const streamStart = streamMatch.index + streamMatch[0].length;
      let streamEnd = -1;
      const lenMatch = /\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(body);
      if (lenMatch) {
        const len = Number(lenMatch[1]);
        if (Number.isFinite(len) && len >= 0 && streamStart + len <= buf.length) {
          const after = raw.slice(streamStart + len, streamStart + len + 20);
          if (/^\s*endstream/.test(after)) streamEnd = streamStart + len;
        }
      }
      if (streamEnd < 0) {
        const endstreamIdx = raw.indexOf("endstream", streamStart);
        if (endstreamIdx >= 0) {
          let end = endstreamIdx;
          if (end > streamStart && raw[end - 1] === "\n") end -= 1;
          if (end > streamStart && raw[end - 1] === "\r") end -= 1;
          streamEnd = end;
        }
      }
      if (streamEnd >= streamStart) stream = buf.subarray(streamStart, streamEnd);
      const endstreamAfter = raw.indexOf("endstream", streamEnd >= streamStart ? streamEnd : streamStart);
      const endobjAfter = raw.indexOf("endobj", endstreamAfter >= 0 ? endstreamAfter : streamStart);
      nextCursor = endobjAfter >= 0 ? endobjAfter + 6 : endobjAfter === -1 ? endobj + 6 : endobj + 6;
    } else {
      body = raw.slice(dictStart, endobj).trim();
    }
    if (body.includes("<<") || stream) objects.set(num, { body, stream });
    headerPattern.lastIndex = nextCursor;
  }
  return objects;
}

class PdfDocument {
  private cache = new Map<number, { dict: PdfDict; stream: Buffer | null } | null>();

  constructor(private readonly objects: Map<number, PdfRawObject>) {}

  get(num: number): { dict: PdfDict; stream: Buffer | null } | null {
    if (this.cache.has(num)) return this.cache.get(num) ?? null;
    const raw = this.objects.get(num);
    let result: { dict: PdfDict; stream: Buffer | null } | null = null;
    if (raw) {
      const parsed = new PdfParser(raw.body).parseValue();
      if (parsed?.t === "dict") result = { dict: parsed.v, stream: raw.stream };
    }
    this.cache.set(num, result);
    return result;
  }

  asDict(value: PdfValue | undefined): PdfDict | undefined {
    if (!value) return undefined;
    if (value.t === "dict") return value.v;
    if (value.t === "ref") return this.get(value.v)?.dict;
    return undefined;
  }
}

function decodePdfAscii85(data: Buffer): Buffer | null {
  const src = data.toString("latin1");
  const end = src.indexOf("~>");
  const body = end >= 0 ? src.slice(0, end) : src;
  const out: number[] = [];
  let group: number[] = [];
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i];
    if (isPdfWhitespace(ch)) continue;
    if (ch === "z") {
      if (group.length !== 0) return null;
      out.push(0, 0, 0, 0);
      continue;
    }
    const code = body.charCodeAt(i) - 33;
    if (code < 0 || code > 84) return null;
    group.push(code);
    if (group.length === 5) {
      let value = 0;
      for (const digit of group) value = value * 85 + digit;
      if (value > 0xffffffff) return null;
      out.push((value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff);
      group = [];
    }
  }
  if (group.length > 0) {
    if (group.length === 1) return null;
    const originalLength = group.length;
    while (group.length < 5) group.push(84);
    let value = 0;
    for (const digit of group) value = value * 85 + digit;
    if (value > 0xffffffff) return null;
    const bytes = [(value >>> 24) & 0xff, (value >>> 16) & 0xff, (value >>> 8) & 0xff, value & 0xff];
    out.push(...bytes.slice(0, originalLength - 1));
  }
  return Buffer.from(out);
}

function decodePdfStreamData(
  doc: PdfDocument,
  dict: PdfDict,
  stream: Buffer | null,
): Buffer | null {
  if (!stream) return null;
  const filters: string[] = [];
  const collectFilters = (value: PdfValue | undefined): void => {
    if (!value) return;
    if (value.t === "name") filters.push(value.v);
    else if (value.t === "array") value.v.forEach(collectFilters);
    else if (value.t === "ref") {
      const obj = doc.get(value.v);
      if (obj) collectFilters(obj.dict.get("Filter"));
    }
  };
  collectFilters(dict.get("Filter"));
  let data: Buffer | null = stream;
  for (const filter of filters) {
    if (filter === "FlateDecode" || filter === "Fl") {
      try {
        data = inflateSync(data);
      } catch {
        return null;
      }
    } else if (filter === "ASCIIHexDecode" || filter === "AHx") {
      const hex: string = data
        .toString("latin1")
        .replace(/>[\s\S]*$/, "")
        .replace(/[^0-9a-fA-F]/g, "");
      data = Buffer.from(hex.length % 2 ? `${hex}0` : hex, "hex");
    } else if (filter === "ASCII85Decode" || filter === "A85") {
      const decoded = decodePdfAscii85(data);
      if (!decoded) return null;
      data = decoded;
    } else {
      return null;
    }
  }
  return data;
}

type PdfToUnicode = { codeLengths: number[]; map: Map<number, string> };

function bytesFromHex(hex: string): Buffer {
  const clean = hex.replace(/[^0-9a-fA-F]/g, "");
  return Buffer.from(clean.length % 2 ? `${clean}0` : clean, "hex");
}

function decodeUtf16BeBuffer(buf: Buffer): string {
  if (buf.length === 0) return "";
  if (buf.length === 1) return String.fromCharCode(buf[0]);
  if (buf.length % 2 !== 0) return buf.toString("latin1");
  return Buffer.from(buf).swap16().toString("utf16le");
}

function parsePdfToUnicodeCMap(text: string): PdfToUnicode {
  const map = new Map<number, string>();
  const codeLengths = new Set<number>();
  const codeSpaceRe = /begincodespacerange([\s\S]*?)endcodespacerange/g;
  let match: RegExpExecArray | null;
  while ((match = codeSpaceRe.exec(text))) {
    const rangeRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>/g;
    let range: RegExpExecArray | null;
    while ((range = rangeRe.exec(match[1]))) {
      codeLengths.add(Math.max(1, Math.ceil(range[1].length / 2)));
      codeLengths.add(Math.max(1, Math.ceil(range[2].length / 2)));
    }
  }
  const bfcharRe = /beginbfchar([\s\S]*?)endbfchar/g;
  while ((match = bfcharRe.exec(text))) {
    const pairRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]*)>/g;
    let pair: RegExpExecArray | null;
    while ((pair = pairRe.exec(match[1]))) {
      const code = parseInt(pair[1], 16);
      if (!Number.isFinite(code)) continue;
      map.set(code, decodeUtf16BeBuffer(bytesFromHex(pair[2])));
      codeLengths.add(Math.max(1, Math.ceil(pair[1].length / 2)));
    }
  }
  const bfrangeRe = /beginbfrange([\s\S]*?)endbfrange/g;
  while ((match = bfrangeRe.exec(text))) {
    const entryRe = /<([0-9a-fA-F]+)>\s*<([0-9a-fA-F]+)>\s*(?:<([0-9a-fA-F]*)>|\[([\s\S]*?)\])/g;
    let entry: RegExpExecArray | null;
    while ((entry = entryRe.exec(match[1]))) {
      const lo = parseInt(entry[1], 16);
      const hi = parseInt(entry[2], 16);
      if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi < lo) continue;
      codeLengths.add(Math.max(1, Math.ceil(entry[1].length / 2)));
      if (entry[3] !== undefined) {
        const base = bytesFromHex(entry[3]);
        const count = Math.min(hi - lo + 1, 65536);
        if (base.length >= 2 && base.length % 2 === 0) {
          const units: number[] = [];
          for (let i = 0; i < base.length; i += 2) units.push(base.readUInt16BE(i));
          for (let offset = 0; offset < count; offset += 1) {
            const copy = [...units];
            let carry = offset;
            for (let idx = copy.length - 1; idx >= 0 && carry > 0; idx -= 1) {
              const next = copy[idx] + carry;
              copy[idx] = next & 0xffff;
              carry = Math.floor(next / 0x10000);
            }
            map.set(lo + offset, String.fromCharCode(...copy));
          }
        } else if (base.length === 1) {
          for (let offset = 0; offset < count; offset += 1) {
            map.set(lo + offset, String.fromCharCode(base[0] + offset));
          }
        }
      } else if (entry[4] !== undefined) {
        const items = [...entry[4].matchAll(/<([0-9a-fA-F]*)>/g)].map((item) =>
          decodeUtf16BeBuffer(bytesFromHex(item[1])),
        );
        for (let offset = 0; offset < items.length && lo + offset <= hi; offset += 1) {
          map.set(lo + offset, items[offset]);
        }
      }
    }
  }
  return {
    codeLengths: codeLengths.size ? [...codeLengths].sort((a, b) => a - b) : [1],
    map,
  };
}

type PdfFontInfo = {
  cid: boolean;
  toUnicode?: PdfToUnicode;
  encoding?: string;
  widths?: Map<number, number>;
  defaultWidth: number;
};

function parsePdfCidWidths(doc: PdfDocument, dict: PdfDict): { widths?: Map<number, number>; defaultWidth: number } {
  const descendantsValue = dict.get("DescendantFonts");
  let descendantDict: PdfDict | undefined;
  if (descendantsValue?.t === "array" && descendantsValue.v[0]?.t === "ref") {
    descendantDict = doc.get(descendantsValue.v[0].v)?.dict;
  } else if (descendantsValue?.t === "ref") {
    const obj = doc.get(descendantsValue.v);
    if (obj) {
      const inner = obj.dict.get("DescendantFonts");
      if (inner?.t === "array" && inner.v[0]?.t === "ref") {
        descendantDict = doc.get(inner.v[0].v)?.dict;
      }
    }
  }
  if (!descendantDict) return { defaultWidth: 1 };
  const widths = new Map<number, number>();
  const wValue = descendantDict.get("W");
  if (wValue?.t === "array") {
    const items = wValue.v;
    let i = 0;
    while (i < items.length) {
      const first = items[i];
      if (first?.t !== "num") {
        i += 1;
        continue;
      }
      const next = items[i + 1];
      const third = items[i + 2];
      if (next?.t === "array") {
        next.v.forEach((item, idx) => {
          if (item.t === "num") widths.set(first.v + idx, item.v / 1000);
        });
        i += 2;
      } else if (next?.t === "num" && third?.t === "num") {
        const start = first.v;
        const end = Math.min(next.v, start + 65536);
        const width = third.v / 1000;
        for (let cid = start; cid <= end; cid += 1) widths.set(cid, width);
        i += 3;
      } else {
        i += 1;
      }
    }
  }
  const dwValue = descendantDict.get("DW");
  return {
    widths: widths.size ? widths : undefined,
    defaultWidth: dwValue?.t === "num" ? dwValue.v / 1000 : 1,
  };
}

function parsePdfSimpleWidths(dict: PdfDict): { widths?: Map<number, number>; defaultWidth: number } {
  const widthsValue = dict.get("Widths");
  const firstCharValue = dict.get("FirstChar");
  const subtype = dict.get("Subtype");
  let scale = 1 / 1000;
  if (subtype?.t === "name" && subtype.v === "Type3") {
    const matrixValue = dict.get("FontMatrix");
    if (matrixValue?.t === "array" && matrixValue.v[0]?.t === "num") {
      scale = matrixValue.v[0].v;
    }
  }
  if (widthsValue?.t === "array" && firstCharValue?.t === "num") {
    const widths = new Map<number, number>();
    widthsValue.v.forEach((item, idx) => {
      if (item.t === "num") widths.set(firstCharValue.v + idx, item.v * scale);
    });
    if (widths.size) return { widths, defaultWidth: 0.5 };
  }
  return { defaultWidth: 0.5 };
}

function parsePdfFont(doc: PdfDocument, value: PdfValue | undefined): PdfFontInfo | null {
  const dict = doc.asDict(value);
  if (!dict) return null;
  const subtype = dict.get("Subtype");
  const cid = subtype?.t === "name" && subtype.v === "Type0";
  let toUnicode: PdfToUnicode | undefined;
  const toUnicodeRef = dict.get("ToUnicode");
  if (toUnicodeRef?.t === "ref") {
    const obj = doc.get(toUnicodeRef.v);
    if (obj) {
      const data = decodePdfStreamData(doc, obj.dict, obj.stream);
      if (data) toUnicode = parsePdfToUnicodeCMap(data.toString("latin1"));
    }
  }
  const encodingValue = dict.get("Encoding");
  const encoding = encodingValue?.t === "name" ? encodingValue.v : undefined;
  const widthInfo = cid ? parsePdfCidWidths(doc, dict) : parsePdfSimpleWidths(dict);
  return { cid, toUnicode, encoding, ...widthInfo };
}

function decodeDefaultPdfString(bytes: string): string {
  if (bytes.length >= 2 && bytes.charCodeAt(0) === 0xfe && bytes.charCodeAt(1) === 0xff) {
    let out = "";
    for (let i = 2; i + 1 < bytes.length; i += 2) {
      out += String.fromCharCode(bytes.charCodeAt(i) * 256 + bytes.charCodeAt(i + 1));
    }
    return out;
  }
  return bytes;
}

function decodeWinAnsi(bytes: string): string {
  try {
    return new TextDecoder("windows-1252").decode(Buffer.from(bytes, "latin1"));
  } catch {
    return bytes;
  }
}

function decodePdfCidWithoutCMap(bytes: string): string {
  if (bytes.length === 0 || bytes.length % 2 !== 0) return "";
  let printable = 0;
  const chars: string[] = [];
  for (let i = 0; i < bytes.length; i += 2) {
    const code = (bytes.charCodeAt(i) << 8) | bytes.charCodeAt(i + 1);
    if (
      (code >= 0x20 && code <= 0x7e) ||
      (code >= 0xa0 && code <= 0x24f) ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d
    ) {
      printable += 1;
    }
    chars.push(String.fromCharCode(code));
  }
  return chars.length && printable / chars.length > 0.7 ? chars.join("") : "";
}

type PdfDecodedText = { text: string; widthEm: number };

function pdfCharWidth(font: PdfFontInfo, code: number): number {
  return font.widths?.get(code) ?? font.defaultWidth;
}

function decodePdfBytesWithFont(bytes: string, font: PdfFontInfo | null | undefined): PdfDecodedText {
  if (!font) {
    const text = decodeDefaultPdfString(bytes);
    return { text, widthEm: text.length * 0.5 };
  }
  const toUnicode = font.toUnicode;
  if (toUnicode && toUnicode.map.size) {
    const lengths = toUnicode.codeLengths.length ? toUnicode.codeLengths : [font.cid ? 2 : 1];
    const preferred = font.cid
      ? lengths.includes(2)
        ? [2, ...lengths.filter((len) => len !== 2)]
        : lengths
      : [1, ...lengths.filter((len) => len !== 1)];
    let out = "";
    let widthEm = 0;
    let i = 0;
    while (i < bytes.length) {
      let matched = false;
      for (const len of preferred) {
        if (len <= 0 || i + len > bytes.length) continue;
        let code = 0;
        for (let k = 0; k < len; k += 1) code = (code << 8) | (bytes.charCodeAt(i + k) & 0xff);
        const mapped = toUnicode.map.get(code);
        if (mapped !== undefined) {
          out += mapped;
          widthEm += pdfCharWidth(font, code);
          i += len;
          matched = true;
          break;
        }
      }
      if (!matched) {
        if (font.cid) {
          const len = Math.min(preferred[0] || 1, bytes.length - i);
          let code = 0;
          for (let k = 0; k < len; k += 1) code = (code << 8) | (bytes.charCodeAt(i + k) & 0xff);
          widthEm += pdfCharWidth(font, code);
          i += Math.max(1, len);
        } else {
          const code = bytes.charCodeAt(i);
          out += bytes[i];
          widthEm += pdfCharWidth(font, code);
          i += 1;
        }
      }
    }
    return { text: out, widthEm };
  }
  if (font.cid) {
    const text = decodePdfCidWithoutCMap(bytes);
    return { text, widthEm: Math.floor(bytes.length / 2) * font.defaultWidth };
  }
  const text = font.encoding && /WinAnsi/i.test(font.encoding) ? decodeWinAnsi(bytes) : decodeDefaultPdfString(bytes);
  let widthEm = 0;
  for (let i = 0; i < bytes.length; i += 1) widthEm += pdfCharWidth(font, bytes.charCodeAt(i));
  return { text, widthEm };
}

function multiplyPdfMatrix(m1: number[], m2: number[]): number[] {
  return [
    m1[0] * m2[0] + m1[1] * m2[2],
    m1[0] * m2[1] + m1[1] * m2[3],
    m1[2] * m2[0] + m1[3] * m2[2],
    m1[2] * m2[1] + m1[3] * m2[3],
    m1[4] * m2[0] + m1[5] * m2[2] + m2[4],
    m1[4] * m2[1] + m1[5] * m2[3] + m2[5],
  ];
}

function decodePdfTjArray(value: PdfValue, font: PdfFontInfo | null): PdfDecodedText {
  if (value.t !== "array") return { text: "", widthEm: 0 };
  let out = "";
  let widthEm = 0;
  for (const item of value.v) {
    if (item.t === "str") {
      const decoded = decodePdfBytesWithFont(item.v, font);
      out += decoded.text;
      widthEm += decoded.widthEm;
    } else if (item.t === "num") {
      widthEm -= item.v / 1000;
      if (item.v <= -200 && out && !out.endsWith(" ")) out += " ";
    }
  }
  return { text: out, widthEm };
}

function extractTextFromPdfContent(content: string, fonts: Map<string, PdfFontInfo>): string {
  const parser = new PdfParser(content);
  const lines: string[] = [];
  let line = "";
  let hasText = false;
  let lastX = 0;
  let lastY = 0;
  let lastWidth = 0;
  let lastSize = 12;
  let currentFont: PdfFontInfo | null = null;
  let fontSize = 12;
  let leading = 0;
  let tm = [1, 0, 0, 1, 0, 0];
  let tlm = [1, 0, 0, 1, 0, 0];
  let operands: PdfValue[] = [];

  const pushLine = () => {
    const cleaned = line.replace(/[ \t]+/g, " ").replace(/^\s+|\s+$/g, "");
    if (cleaned) lines.push(cleaned);
    line = "";
    hasText = false;
  };

  const appendDecoded = (decoded: PdfDecodedText) => {
    if (!decoded.text) return;
    const x = tm[4];
    const y = tm[5];
    const size = Math.abs(fontSize) || 12;
    const advance = decoded.widthEm * size;
    if (hasText) {
      if (Math.abs(y - lastY) > Math.max(2, Math.min(lastSize, size) * 0.45)) {
        pushLine();
      } else {
        const gap = x - (lastX + lastWidth);
        if (gap > size * 0.2 && line && !line.endsWith(" ") && !decoded.text.startsWith(" ")) {
          line += " ";
        }
      }
    }
    if (!line && /^\s+$/.test(decoded.text)) return;
    line += decoded.text;
    hasText = true;
    lastX = x;
    lastY = y;
    lastWidth = advance;
    lastSize = size;
  };

  const moveLine = (tx: number, ty: number) => {
    tlm = multiplyPdfMatrix([1, 0, 0, 1, tx, ty], tlm);
    tm = [...tlm];
  };

  while (true) {
    const token = nextPdfContentToken(parser);
    if (!token) break;
    if (token.kind === "value") {
      operands.push(token.value);
      if (operands.length > 64) operands.shift();
      continue;
    }
    const op = token.op;
    const last = operands[operands.length - 1];
    switch (op) {
      case "BT":
        tm = [1, 0, 0, 1, 0, 0];
        tlm = [1, 0, 0, 1, 0, 0];
        break;
      case "Tf": {
        const fontName = operands[0];
        const sizeValue = operands[1];
        if (fontName?.t === "name") currentFont = fonts.get(fontName.v) ?? null;
        if (sizeValue?.t === "num") fontSize = sizeValue.v;
        break;
      }
      case "Td": {
        const tx = operands[0]?.t === "num" ? operands[0].v : 0;
        const ty = operands[1]?.t === "num" ? operands[1].v : 0;
        moveLine(tx, ty);
        break;
      }
      case "TD": {
        const tx = operands[0]?.t === "num" ? operands[0].v : 0;
        const ty = operands[1]?.t === "num" ? operands[1].v : 0;
        leading = -ty;
        moveLine(tx, ty);
        break;
      }
      case "Tm": {
        const values = operands.slice(-6).map((item) => (item.t === "num" ? item.v : 0));
        if (values.length === 6) {
          tm = values;
          tlm = [...values];
        }
        break;
      }
      case "T*":
        moveLine(0, -leading);
        break;
      case "TL":
        if (last?.t === "num") leading = last.v;
        break;
      case "Tj":
        if (last?.t === "str") appendDecoded(decodePdfBytesWithFont(last.v, currentFont));
        break;
      case "TJ":
        if (last) appendDecoded(decodePdfTjArray(last, currentFont));
        break;
      case "'":
        moveLine(0, -leading);
        if (last?.t === "str") appendDecoded(decodePdfBytesWithFont(last.v, currentFont));
        break;
      case '"': {
        moveLine(0, -leading);
        const stringValue = last?.t === "str" ? last : undefined;
        if (stringValue) appendDecoded(decodePdfBytesWithFont(stringValue.v, currentFont));
        break;
      }
      default:
        break;
    }
    operands = [];
  }
  pushLine();
  return lines.join("\n");
}

function extractPdfPageFonts(
  doc: PdfDocument,
  resourcesValue: PdfValue | undefined,
): Map<string, PdfFontInfo> {
  const fonts = new Map<string, PdfFontInfo>();
  const resources = doc.asDict(resourcesValue);
  if (!resources) return fonts;
  const fontDict = doc.asDict(resources.get("Font"));
  if (!fontDict) return fonts;
  for (const [name, value] of fontDict) {
    const info = parsePdfFont(doc, value);
    if (info) fonts.set(name, info);
  }
  return fonts;
}

function extractPdf(buf: Buffer): string {
  const raw = buf.toString("latin1");
  const objects = parsePdfObjects(raw, buf);
  const doc = new PdfDocument(objects);

  const pageTexts: string[] = [];
  for (const num of objects.keys()) {
    const obj = doc.get(num);
    if (!obj) continue;
    const typeValue = obj.dict.get("Type");
    if (typeValue?.t !== "name" || typeValue.v !== "Page") continue;
    let resourcesValue = obj.dict.get("Resources");
    let parentValue = obj.dict.get("Parent");
    for (let depth = 0; !resourcesValue && parentValue?.t === "ref" && depth < 32; depth += 1) {
      const parentObj = doc.get(parentValue.v);
      if (!parentObj) break;
      resourcesValue = parentObj.dict.get("Resources");
      parentValue = parentObj.dict.get("Parent");
    }
    const fonts = extractPdfPageFonts(doc, resourcesValue);
    const contentsValue = obj.dict.get("Contents");
    const contentRefs: number[] = [];
    if (contentsValue?.t === "ref") contentRefs.push(contentsValue.v);
    else if (contentsValue?.t === "array") {
      for (const item of contentsValue.v) {
        if (item.t === "ref") contentRefs.push(item.v);
      }
    }
    const pieces: string[] = [];
    for (const refNum of contentRefs) {
      const contentObj = doc.get(refNum);
      if (!contentObj) continue;
      const data = decodePdfStreamData(doc, contentObj.dict, contentObj.stream);
      if (!data) continue;
      const text = extractTextFromPdfContent(data.toString("latin1"), fonts).trim();
      if (text) pieces.push(text);
    }
    if (pieces.length) pageTexts.push(pieces.join("\n"));
  }
  if (pageTexts.length) return pageTexts.join("\n\n").trim();

  // Fallback for PDFs without a readable page tree (e.g. minimal fixtures):
  // scan content-like streams without font resources.
  const chunks: string[] = [];
  for (const num of objects.keys()) {
    const obj = doc.get(num);
    if (!obj?.stream) continue;
    const subtype = obj.dict.get("Subtype");
    if (subtype?.t === "name" && subtype.v === "Image") continue;
    const data = decodePdfStreamData(doc, obj.dict, obj.stream);
    if (!data) continue;
    const content = data.toString("latin1");
    if (!/(?:\bTj\b|\bTJ\b)/.test(content)) continue;
    const text = extractTextFromPdfContent(content, new Map()).trim();
    if (text) chunks.push(text);
  }
  if (chunks.length) return chunks.join("\n").trim();

  // Last-resort scan for malformed PDFs whose object headers could not be parsed.
  const streamPattern = /stream\r?\n/g;
  let match: RegExpExecArray | null;
  while ((match = streamPattern.exec(raw))) {
    const start = match.index + match[0].length;
    const end = raw.indexOf("endstream", start);
    if (end < 0) break;
    const dictionary = raw.slice(Math.max(0, match.index - 400), match.index);
    const streamBuf = buf.subarray(start, end);
    let decoded: Buffer | null = null;
    if (/\/FlateDecode/.test(dictionary)) {
      try {
        decoded = inflateSync(streamBuf);
      } catch {
        decoded = null;
      }
    } else if (!/\/Filter\s*\//.test(dictionary)) {
      decoded = streamBuf;
    }
    if (decoded) {
      const content = decoded.toString("latin1");
      if (/(?:\bTj\b|\bTJ\b)/.test(content)) {
        const text = extractTextFromPdfContent(content, new Map()).trim();
        if (text) chunks.push(text);
      }
    }
    streamPattern.lastIndex = end + 9;
  }
  return chunks.join("\n").trim();
}

/* -------------------------------------------------------------------------- */
/* Legacy binary / fallback                                                   */
/* -------------------------------------------------------------------------- */

function extractLooseText(buf: Buffer): string {
  const text = buf.toString("latin1");
  // Prefer readable UTF-16LE runs (legacy .doc WordDocument text and .xls SST).
  const utf16Runs: string[] = [];
  let current = "";
  for (let i = 0; i + 1 < buf.length; i += 2) {
    const code = buf.readUInt16LE(i);
    const printable =
      (code >= 0x20 && code <= 0x7e) ||
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0xa0 && code <= 0x24f);
    if (printable) {
      current += String.fromCharCode(code);
    } else {
      if (current.trim().length >= 4) utf16Runs.push(current.trim());
      current = "";
    }
  }
  if (current.trim().length >= 4) utf16Runs.push(current.trim());

  const asciiRuns = (text.match(/[\x20-\x7e\t\r\n]{5,}/g) ?? [])
    .map((run) => run.replace(/\s+/g, " ").trim())
    .filter((run) => run.length >= 5 && /[A-Za-z]{2,}/.test(run));

  // Score candidates: longer natural-language runs are more useful than binary noise.
  const candidates = [...utf16Runs, ...asciiRuns]
    .map((value) => value.replace(/[^\x20-\x7e\u00a0-\u024f\t\r\n]/g, " ").replace(/[ \t]+/g, " ").trim())
    .filter((value) => value.length >= 6);
  const unique = [...new Set(candidates)].sort((a, b) => b.length - a.length).slice(0, 80);
  return unique.join("\n").slice(0, 200_000).trim();
}

function extractFallbackText(buf: Buffer, ext: string): string {
  const head = buf.subarray(0, 4096).toString("utf8").trimStart().toLowerCase();
  if (ext === "rtf" || head.startsWith("{\\rtf")) {
    const rtf = buf.toString("latin1");
    return decodeXmlEntities(
      rtf
        .replace(/\\par[d]?/g, "\n")
        .replace(/\\'([0-9a-fA-F]{2})/g, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)))
        .replace(/\\[a-zA-Z]+-?\d* ?/g, "")
        .replace(/[{}]/g, ""),
    )
      .replace(/\r/g, "")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }
  if (/^<!doctype html|^<html/i.test(head)) {
    return decodeXmlEntities(
      buf
        .toString("utf8")
        .replace(/<script[\s\S]*?<\/script>/gi, " ")
        .replace(/<style[\s\S]*?<\/style>/gi, " ")
        .replace(/<[^>]+>/g, " "),
    )
      .replace(/\s+/g, " ")
      .trim();
  }
  return extractLooseText(buf);
}

/* -------------------------------------------------------------------------- */
/* Public entrypoint                                                          */
/* -------------------------------------------------------------------------- */

export function extractKnowledgeText(fileName: string, buf: Buffer): KnowledgeTextExtraction {
  const ext = knowledgeExtension(fileName);
  try {
    let text = "";
    if (TEXT_EXTENSIONS.has(ext)) {
      // Strip UTF-8 BOM when present.
      text = buf
        .toString("utf8")
        .replace(/^\uFEFF/, "")
        .replace(/\u0000/g, "")
        .trim();
    } else if (CSV_EXTENSIONS.has(ext)) {
      text = buf.toString("utf8").replace(/^\uFEFF/, "").trim();
    } else if (ext === "docx") {
      text = extractDocx(buf);
    } else if (ext === "xlsx" || ext === "xlsm") {
      text = extractXlsx(buf);
    } else if (ext === "pdf") {
      text = extractPdf(buf);
    } else if (EXCEL_EXTENSIONS.has(ext) || DOC_EXTENSIONS.has(ext)) {
      text = extractFallbackText(buf, ext);
    } else {
      return { text: "", status: "error", error: `Unsupported file type ".${ext}".` };
    }
    text = text.replace(/\u0000/g, "").replace(/\r\n/g, "\n").trim();
    return text
      ? { text, status: "extracted" }
      : { text: "", status: "empty", error: "No extractable text was found in this document." };
  } catch (err) {
    return {
      text: "",
      status: "error",
      error: err instanceof Error ? err.message : String(err),
    };
  }
}
