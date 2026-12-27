import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { deflateRawSync, deflateSync } from "node:zlib";
import {
  ALLOWED_KNOWLEDGE_EXTENSIONS,
  buildKnowledgeMemberTools,
  createKnowledgeDirectory,
  deleteKnowledgeDirectory,
  deleteKnowledgeDocument,
  listKnowledge,
  moveKnowledgeDocuments,
  readKnowledgeDocument,
  retrieveKnowledgeForMember,
  retrieveKnowledgeForScope,
  saveKnowledgeArchive,
  saveKnowledgeDocument,
} from "../bot/lib/knowledge-base.js";
import {
  classifyKnowledgeFile,
  extractKnowledgeText,
  isSupportedKnowledgeFile,
  isZipArchiveFile,
} from "../bot/lib/knowledge-extract.js";
import { projectRoot, teamKnowledgeDir, teamPaths, withTeam } from "../bot/lib/paths.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";
import { loginUi, startUiServer, waitForHealthy } from "./ui-server-support.js";

/** Build a minimal ZIP archive for OOXML and archive upload fixtures. */
function makeStoredZip(files: Record<string, string | Buffer>, compress = false): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  const now = new Date(2026, 0, 1);
  const dosTime = ((now.getHours() & 0x1f) << 11) | ((now.getMinutes() & 0x3f) << 5) | ((now.getSeconds() >> 1) & 0x1f);
  const dosDate = (((now.getFullYear() - 1980) & 0x7f) << 9) | (((now.getMonth() + 1) & 0x0f) << 5) | (now.getDate() & 0x1f);
  for (const [name, content] of Object.entries(files)) {
    const nameBuf = Buffer.from(name, "utf8");
    const raw = Buffer.isBuffer(content) ? content : Buffer.from(content, "utf8");
    const data = compress ? deflateRawSync(raw) : raw;
    const method = compress ? 8 : 0;
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0, 6);
    local.writeUInt16LE(method, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(0, 14); // crc (not validated by our reader)
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    local.writeUInt16LE(0, 28);
    const localOffset = offset;
    locals.push(local, nameBuf, data);
    offset += local.length + nameBuf.length + data.length;

    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt16LE(0, 8);
    central.writeUInt16LE(method, 10);
    central.writeUInt16LE(dosTime, 12);
    central.writeUInt16LE(dosDate, 14);
    central.writeUInt32LE(0, 16);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt16LE(0, 30);
    central.writeUInt16LE(0, 32);
    central.writeUInt16LE(0, 34);
    central.writeUInt16LE(0, 36);
    central.writeUInt32LE(0, 38);
    central.writeUInt32LE(localOffset, 42);
    centrals.push(central, nameBuf);
  }
  const centralBuf = Buffer.concat(centrals);
  const localBuf = Buffer.concat(locals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(Object.keys(files).length, 8);
  eocd.writeUInt16LE(Object.keys(files).length, 10);
  eocd.writeUInt32LE(centralBuf.length, 12);
  eocd.writeUInt32LE(localBuf.length, 16);
  eocd.writeUInt16LE(0, 20);
  return Buffer.concat([localBuf, centralBuf, eocd]);
}

function makeDocx(paragraphs: string[]): Buffer {
  const body = paragraphs
    .map((text) => `<w:p><w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`)
    .join("");
  return makeStoredZip({
    "[Content_Types].xml": "<Types/>",
    "word/document.xml": `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>${body}</w:body></w:document>`,
  });
}

function makeXlsx(rows: string[][]): Buffer {
  const shared: string[] = [];
  const sharedIndex = (value: string): number => {
    const existing = shared.indexOf(value);
    if (existing >= 0) return existing;
    shared.push(value);
    return shared.length - 1;
  };
  const sheetRows = rows
    .map((row) => {
      const cells = row
        .map((value) => {
          if (/^-?\d+(\.\d+)?$/.test(value)) return `<c><v>${value}</v></c>`;
          return `<c t="s"><v>${sharedIndex(value)}</v></c>`;
        })
        .join("");
      return `<row>${cells}</row>`;
    })
    .join("");
  const sharedXml = shared
    .map((value) => `<si><t>${value.replace(/&/g, "&amp;").replace(/</g, "&lt;")}</t></si>`)
    .join("");
  return makeStoredZip({
    "xl/sharedStrings.xml": `<?xml version="1.0" encoding="UTF-8"?><sst>${sharedXml}</sst>`,
    "xl/worksheets/sheet1.xml": `<?xml version="1.0" encoding="UTF-8"?><worksheet><sheetData>${sheetRows}</sheetData></worksheet>`,
  });
}

function makePdf(textLines: string[], compress = false): Buffer {
  const content = `BT\n${textLines
    .map((line, index) => `/F1 12 Tf 72 ${720 - index * 16} Td (${line.replace(/[()\\]/g, "\\$&")}) Tj`)
    .join("\n")}\nET`;
  const streamData = compress ? deflateSync(Buffer.from(content, "latin1")) : Buffer.from(content, "latin1");
  const filter = compress ? " /Filter /FlateDecode" : "";
  const head = Buffer.from(`%PDF-1.4\n1 0 obj\n<< /Length ${streamData.length}${filter} >>\nstream\n`, "latin1");
  const tail = Buffer.from("\nendstream\nendobj\n%%EOF\n", "latin1");
  return Buffer.concat([head, streamData, tail]);
}

/** Minimal CID/Identity-H PDF whose text requires decoding a ToUnicode CMap. */
function makeCidPdf(text = "Hi abc"): Buffer {
  const codes: Record<string, string> = { H: "0001", i: "0002", a: "0003", b: "0004", c: "0005", " ": "0007" };
  const hex = [...text].map((ch) => codes[ch] ?? "").join("");
  const content = `BT /F1 14 Tf 1 0 0 1 72 720 Tm <${hex}> Tj ET`;
  const contentStream = deflateSync(Buffer.from(content, "latin1"));
  const cmap = [
    "/CIDInit /ProcSet findresource begin",
    "12 dict begin",
    "begincmap",
    "1 begincodespacerange",
    "<0000> <FFFF>",
    "endcodespacerange",
    "3 beginbfchar",
    "<0001> <0048>",
    "<0002> <0069>",
    "<0007> <0020>",
    "endbfchar",
    "1 beginbfrange",
    "<0003> <0005> <0061>",
    "endbfrange",
    "endcmap",
    "CMapName currentdict /CMap defineresource pop",
    "end",
    "end",
  ].join("\n");
  const cmapStream = deflateSync(Buffer.from(cmap, "latin1"));
  const parts = [
    "%PDF-1.4\n",
    "1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n",
    "2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n",
    "3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 5 0 R >> >> /Contents 4 0 R >>\nendobj\n",
    `4 0 obj\n<< /Length ${contentStream.length} /Filter /FlateDecode >>\nstream\n`,
    contentStream,
    "\nendstream\nendobj\n",
    "5 0 obj\n<< /Type /Font /Subtype /Type0 /BaseFont /TestFont /Encoding /Identity-H /DescendantFonts [6 0 R] /ToUnicode 7 0 R >>\nendobj\n",
    "6 0 obj\n<< /Type /Font /Subtype /CIDFontType2 /BaseFont /TestFont /DW 500 /W [1 [500 600] 3 5 700] >>\nendobj\n",
    `7 0 obj\n<< /Length ${cmapStream.length} /Filter /FlateDecode >>\nstream\n`,
    cmapStream,
    "\nendstream\nendobj\n%%EOF\n",
  ];
  return Buffer.concat(
    parts.map((part) => (typeof part === "string" ? Buffer.from(part, "latin1") : part)),
  );
}

function seedMember(teamId: string, id: string, name: string): void {
  const dir = join(teamPaths(teamId).membersRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "member.yaml"),
    [
      `id: ${id}`,
      `name: ${name}`,
      "description: Knowledge base test member",
      "category: Support",
      "language: en",
      "provider: cursor",
      "model: auto",
      "apps: []",
      "skills: []",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(dir, "permissions.yaml"),
    ["tools: []", "workflows: []", "members: []", "knowledge: []", ""].join("\n"),
    "utf8",
  );
}

describe("knowledge base extraction", () => {
  it("recognizes supported document types", () => {
    for (const ext of ["txt", "csv", "xlsx", "xls", "docx", "doc", "pdf"]) {
      assert.equal(isSupportedKnowledgeFile(`sample.${ext}`), true, ext);
      assert.ok(ALLOWED_KNOWLEDGE_EXTENSIONS.includes(ext));
    }
    assert.equal(isSupportedKnowledgeFile("image.png"), false);
    assert.equal(isSupportedKnowledgeFile("bundle.zip"), false);
    assert.equal(isZipArchiveFile("bundle.zip"), true);
    assert.equal(isZipArchiveFile("BUNDLE.ZIP"), true);
    assert.equal(isZipArchiveFile("notes.txt"), false);
    assert.equal(classifyKnowledgeFile("report.xlsx"), "excel");
    assert.equal(classifyKnowledgeFile("notes.txt"), "txt");
    assert.equal(classifyKnowledgeFile("export.csv"), "csv");
    assert.equal(classifyKnowledgeFile("brief.docx"), "doc");
    assert.equal(classifyKnowledgeFile("manual.pdf"), "pdf");
  });

  it("extracts text, docx, xlsx, and pdf content", () => {
    const txt = extractKnowledgeText("notes.txt", Buffer.from("\uFEFFRefund policy: 30 days\n"));
    assert.equal(txt.status, "extracted");
    assert.equal(txt.text, "Refund policy: 30 days");

    const csv = extractKnowledgeText("prices.csv", Buffer.from("sku,price\nA1,19.99\n"));
    assert.match(csv.text, /sku,price/);

    const docx = extractKnowledgeText(
      "guide.docx",
      makeDocx(["Onboarding checklist", "Request laptop &amp; badge"]),
    );
    assert.equal(docx.status, "extracted");
    assert.match(docx.text, /Onboarding checklist/);
    assert.match(docx.text, /Request laptop & badge/);

    const xlsx = extractKnowledgeText(
      "budget.xlsx",
      makeXlsx([
        ["Quarter", "Budget"],
        ["Q1", "1200"],
      ]),
    );
    assert.equal(xlsx.status, "extracted");
    assert.match(xlsx.text, /Quarter\tBudget/);
    assert.match(xlsx.text, /Q1\t1200/);

    const plainPdf = extractKnowledgeText("manual.pdf", makePdf(["Refund policy applies within 30 days"]));
    assert.equal(plainPdf.status, "extracted");
    assert.match(plainPdf.text, /Refund policy applies within 30 days/);

    const compressedPdf = extractKnowledgeText("compressed.pdf", makePdf(["Pricing tiers and discounts"], true));
    assert.equal(compressedPdf.status, "extracted");
    assert.match(compressedPdf.text, /Pricing tiers and discounts/);

    const cidPdf = extractKnowledgeText("identity-h.pdf", makeCidPdf("Hi abc"));
    assert.equal(cidPdf.status, "extracted");
    assert.equal(cidPdf.text, "Hi abc");
  });

  it("falls back to text scanning for legacy doc/xls and reports empty/unsupported", () => {
    const utf16 = Buffer.concat([
      Buffer.from([0x00, 0x01, 0x02, 0x03]),
      Buffer.from("Legacy Word document text about warranties", "utf16le"),
      Buffer.from([0xff, 0xff]),
    ]);
    const legacyDoc = extractKnowledgeText("old.doc", utf16);
    assert.equal(legacyDoc.status, "extracted");
    assert.match(legacyDoc.text, /Legacy Word document text about warranties/);

    const empty = extractKnowledgeText("empty.txt", Buffer.from("   \n"));
    assert.equal(empty.status, "empty");

    const unsupported = extractKnowledgeText("image.png", Buffer.from("...")); 
    assert.equal(unsupported.status, "error");
  });
});

describe("knowledge base domain + tiers", () => {
  const TEAM = createMaterializedTempTeam("kb-domain");
  seedMember(TEAM, "alice", "Alice Support");
  seedMember(TEAM, "bob", "Bob Sales");

  after(() => {
    removeTempTeam(TEAM);
  });

  it("manages folders and validates paths", () => {
    const policies = createKnowledgeDirectory({ scope: "team", name: "policies", teamId: TEAM });
    assert.equal(policies.path, "policies");
    const nested = createKnowledgeDirectory({
      scope: "team",
      directory: "policies",
      name: "2026",
      teamId: TEAM,
    });
    assert.equal(nested.path, "policies/2026");
    assert.throws(
      () => createKnowledgeDirectory({ scope: "team", name: "policies", teamId: TEAM }),
      /already exists/,
    );
    assert.throws(
      () => createKnowledgeDirectory({ scope: "team", directory: "../outside", name: "x", teamId: TEAM }),
      /Invalid path/,
    );
    assert.throws(
      () => createKnowledgeDirectory({ scope: "team", name: "a/b", teamId: TEAM }),
      /cannot contain slashes/,
    );
    const privateDir = createKnowledgeDirectory({
      scope: "member",
      memberId: "alice",
      name: "private",
      teamId: TEAM,
    });
    assert.equal(privateDir.path, "private");
    assert.throws(
      () => createKnowledgeDirectory({ scope: "member", memberId: "nobody", name: "x", teamId: TEAM }),
      /Invalid member id|Unknown member/,
    );
  });

  it("stores team and member tiers, indexes all standard formats, and enforces privacy", () => {
    const teamGuide = saveKnowledgeDocument({
      scope: "team",
      directory: "policies",
      fileName: "refund-policy.txt",
      content: "Team refund policy: customers may request a refund within 30 days.",
      teamId: TEAM,
    });
    assert.equal(teamGuide.path, "policies/refund-policy.txt");
    assert.equal(teamGuide.file_type, "txt");
    assert.equal(teamGuide.extraction_status, "extracted");

    saveKnowledgeDocument({
      scope: "team",
      directory: "policies/2026",
      fileName: "pricing.csv",
      content: "plan,price\nstarter,19\npro,49\n",
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "team",
      fileName: "budget.xlsx",
      content: makeXlsx([["Team", "Budget"], ["Support", "5000"]]),
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "team",
      fileName: "handbook.docx",
      content: makeDocx(["Company handbook", "Vacation days are generous"]),
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "team",
      fileName: "faq.pdf",
      content: makePdf(["Frequently asked questions about billing"]),
      teamId: TEAM,
    });

    const alicePrivate = saveKnowledgeDocument({
      scope: "member",
      memberId: "alice",
      directory: "private",
      fileName: "alice-notes.txt",
      content: "Alice private escalation script for enterprise accounts.",
      teamId: TEAM,
    });
    assert.equal(alicePrivate.scope, "member");
    assert.equal(alicePrivate.member_id, "alice");
    assert.equal(alicePrivate.member_name, "Alice Support");

    const bobPrivate = saveKnowledgeDocument({
      scope: "member",
      memberId: "bob",
      fileName: "bob-secret.pdf",
      content: makePdf(["Bob secret commission plan zebra-unicorn"]),
      teamId: TEAM,
    });
    assert.equal(bobPrivate.member_id, "bob");

    // Upload name sanitization + validation.
    const sanitized = saveKnowledgeDocument({
      scope: "team",
      fileName: "../../evil/team-file.txt",
      content: "Sanitized upload",
      teamId: TEAM,
    });
    assert.equal(sanitized.path, "team-file.txt");
    assert.throws(
      () => saveKnowledgeDocument({ scope: "team", fileName: "photo.png", content: "x", teamId: TEAM }),
      /Unsupported file type/,
    );
    // Leading dots are stripped so uploads can never collide with reserved hidden index files.
    const dotFile = saveKnowledgeDocument({
      scope: "team",
      fileName: ".hidden.txt",
      content: "Hidden file upload",
      teamId: TEAM,
    });
    assert.equal(dotFile.path, "hidden.txt");
    assert.throws(
      () => saveKnowledgeDocument({ scope: "team", fileName: "..", content: "x", teamId: TEAM }),
      /valid file name/i,
    );

    // Listing counts / filters and per-tier visibility.
    const all = listKnowledge({ scope: "all", teamId: TEAM });
    assert.equal(all.counts.team, 7);
    assert.equal(all.counts.member, 2);
    assert.equal(all.counts.total, 9);
    assert.ok(all.documents.some((doc) => doc.scope === "member" && doc.member_id === "alice"));
    assert.ok(all.documents.some((doc) => doc.scope === "member" && doc.member_id === "bob"));
    const teamOnly = listKnowledge({ scope: "team", teamId: TEAM });
    assert.equal(teamOnly.documents.length, 7);
    assert.ok(teamOnly.documents.every((doc) => doc.scope === "team"));
    assert.ok(teamOnly.tree.some((node) => node.path === "policies"));
    const aliceOnly = listKnowledge({ scope: "member", memberId: "alice", teamId: TEAM });
    assert.equal(aliceOnly.documents.length, 1);
    assert.equal(aliceOnly.documents[0].path, "private/alice-notes.txt");
    const inFolder = listKnowledge({ scope: "team", directory: "policies/2026", teamId: TEAM });
    assert.deepEqual(inFolder.documents.map((doc) => doc.path), ["policies/2026/pricing.csv"]);

    // Extracted content is readable.
    const read = readKnowledgeDocument({
      scope: "team",
      path: "faq.pdf",
      teamId: TEAM,
    });
    assert.equal(read.extraction_status, "extracted");
    assert.match(read.text, /Frequently asked questions about billing/);

    const readXlsx = readKnowledgeDocument({
      scope: "team",
      path: "budget.xlsx",
      teamId: TEAM,
    });
    assert.match(readXlsx.text, /Support\t5000/);

    // Retrieval privacy: Alice sees team + her private; never Bob's private files.
    const aliceRefund = retrieveKnowledgeForMember("alice", "refund policy", { teamId: TEAM });
    assert.ok(aliceRefund.hits.some((hit) => hit.path === "policies/refund-policy.txt"));
    const aliceSecret = retrieveKnowledgeForMember("alice", "zebra unicorn", { teamId: TEAM });
    assert.equal(aliceSecret.hits.length, 0);
    const aliceOwn = retrieveKnowledgeForMember("alice", "escalation enterprise", { teamId: TEAM });
    assert.ok(aliceOwn.hits.some((hit) => hit.scope === "member" && hit.member_id === "alice"));
    const bobSecret = retrieveKnowledgeForMember("bob", "zebra unicorn", { teamId: TEAM });
    assert.ok(bobSecret.hits.some((hit) => hit.scope === "member" && hit.member_id === "bob"));
    assert.ok(bobSecret.hits.every((hit) => hit.member_id === "bob"));

    // Operator scoped retrieval cannot leak other members either.
    const teamScope = retrieveKnowledgeForScope({ query: "escalation enterprise", scope: "team", teamId: TEAM });
    assert.equal(teamScope.hits.length, 0);
    const memberScope = retrieveKnowledgeForScope({
      query: "escalation enterprise",
      scope: "member",
      memberId: "alice",
      teamId: TEAM,
    });
    assert.ok(memberScope.hits.some((hit) => hit.member_id === "alice"));
    const allForBob = retrieveKnowledgeForScope({
      query: "escalation enterprise",
      scope: "all",
      memberId: "bob",
      teamId: TEAM,
    });
    assert.equal(allForBob.hits.length, 0);

    // Path safety on reads.
    assert.throws(
      () => readKnowledgeDocument({ scope: "team", path: "../alice/private/alice-notes.txt", teamId: TEAM }),
      /Invalid path/,
    );
    assert.throws(
      () => readKnowledgeDocument({ scope: "team", path: ".knowledge-manifest.json", teamId: TEAM }),
      /Invalid path|Unsupported|reserved/,
    );
    assert.throws(
      () => readKnowledgeDocument({ scope: "member", memberId: "alice", path: "alice-notes.txt", teamId: TEAM }),
      /not found/i,
    );

    // Agent tools only expose Alice's accessible tiers.
    return withTeam(TEAM, async () => {
      // Build tools needs team runtime state and a valid member config.
      const teamTools = buildKnowledgeMemberTools("alice");
      const names = teamTools.map((tool) => tool.name);
      assert.deepEqual(names, ["knowledge_base_list", "knowledge_base_search", "knowledge_base_read"]);
      const listTool = teamTools.find((tool) => tool.name === "knowledge_base_list")!;
      const listResult = (await listTool.execute({ scope: "all" })) as {
        documents: Array<{ path: string; scope: string }>;
      };
      assert.ok(listResult.documents.some((doc) => doc.path === "policies/refund-policy.txt"));
      assert.ok(listResult.documents.some((doc) => doc.path === "private/alice-notes.txt"));
      assert.ok(!listResult.documents.some((doc) => doc.path === "bob-secret.pdf"));
      assert.ok(!listResult.documents.some((doc) => doc.path === "team-file.txt" && doc.scope === "member"));

      const searchTool = teamTools.find((tool) => tool.name === "knowledge_base_search")!;
      const searchResult = (await searchTool.execute({ query: "zebra unicorn" })) as {
        hits: Array<{ path: string }>;
      };
      assert.equal(searchResult.hits.length, 0);

      const readTool = teamTools.find((tool) => tool.name === "knowledge_base_read")!;
      const teamRead = (await readTool.execute({ path: "policies/refund-policy.txt" })) as {
        scope: string;
        text: string;
      };
      assert.equal(teamRead.scope, "team");
      assert.match(teamRead.text, /within 30 days/);

      const ownRead = (await readTool.execute({ path: "private/alice-notes.txt" })) as {
        scope: string;
        text: string;
      };
      assert.equal(ownRead.scope, "member");
      assert.match(ownRead.text, /Alice private escalation/);

      await assert.rejects(
        () => Promise.resolve(readTool.execute({ path: "bob-secret.pdf" })),
        /not found in your knowledge base/i,
      );
      await assert.rejects(
        () => Promise.resolve(readTool.execute({ scope: "member", path: "bob-secret.pdf" })),
        /not found/i,
      );
    });
  });

  it("deletes documents and folders safely", () => {
    saveKnowledgeDocument({
      scope: "team",
      directory: "temp",
      fileName: "scratch.txt",
      content: "temporary scratch content",
      teamId: TEAM,
    });
    assert.throws(
      () => deleteKnowledgeDirectory({ scope: "team", path: "temp", teamId: TEAM }),
      /not empty/,
    );
    const deletedDoc = deleteKnowledgeDocument({ scope: "team", path: "temp/scratch.txt", teamId: TEAM });
    assert.equal(deletedDoc.deleted, true);
    assert.throws(
      () => readKnowledgeDocument({ scope: "team", path: "temp/scratch.txt", teamId: TEAM }),
      /not found/i,
    );
    deleteKnowledgeDirectory({ scope: "team", path: "temp", teamId: TEAM });
    assert.ok(!listKnowledge({ scope: "team", teamId: TEAM }).folders.some((f) => f.path === "temp"));
    assert.throws(
      () => deleteKnowledgeDirectory({ scope: "team", path: "policies", teamId: TEAM }),
      /not empty/,
    );
  });

  it("moves documents between team and member tiers and re-indexes them", () => {
    saveKnowledgeDocument({
      scope: "team",
      directory: "shared",
      fileName: "move-me.txt",
      content: "Move between tiers koalafy.",
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "team",
      directory: "shared",
      fileName: "conflict.txt",
      content: "Team version of conflict document.",
      teamId: TEAM,
    });
    saveKnowledgeDocument({
      scope: "member",
      memberId: "bob",
      directory: "shared",
      fileName: "conflict.txt",
      content: "Bob version of conflict document.",
      teamId: TEAM,
    });

    // Team -> member preserves folder path, removes team access, and is private to the target member.
    const toAlice = moveKnowledgeDocuments({
      items: [{ scope: "team", path: "shared/move-me.txt" }],
      target: { scope: "member", memberId: "alice" },
      teamId: TEAM,
    });
    assert.equal(toAlice.counts.moved, 1);
    assert.equal(toAlice.counts.skipped, 0);
    assert.equal(toAlice.moved[0].to.path, "shared/move-me.txt");
    assert.equal(toAlice.moved[0].document.scope, "member");
    assert.equal(toAlice.moved[0].document.member_id, "alice");
    assert.equal(toAlice.moved[0].document.extraction_status, "extracted");
    assert.throws(
      () => readKnowledgeDocument({ scope: "team", path: "shared/move-me.txt", teamId: TEAM }),
      /not found/i,
    );
    assert.ok(
      !existsSync(join(teamKnowledgeDir(TEAM), ".knowledge-text", "shared", "move-me.txt.txt")),
    );
    const aliceRead = readKnowledgeDocument({
      scope: "member",
      memberId: "alice",
      path: "shared/move-me.txt",
      teamId: TEAM,
    });
    assert.match(aliceRead.text, /koalafy/);
    const aliceHits = retrieveKnowledgeForMember("alice", "koalafy", { teamId: TEAM });
    assert.ok(aliceHits.hits.some((hit) => hit.scope === "member" && hit.path === "shared/move-me.txt"));
    const bobHits = retrieveKnowledgeForMember("bob", "koalafy", { teamId: TEAM });
    assert.equal(bobHits.hits.length, 0);

    // Member -> team restores shared access for every member.
    const toTeam = moveKnowledgeDocuments({
      items: [{ scope: "member", memberId: "alice", path: "shared/move-me.txt" }],
      target: { scope: "team" },
      teamId: TEAM,
    });
    assert.equal(toTeam.counts.moved, 1);
    assert.equal(toTeam.moved[0].document.scope, "team");
    const teamRead = readKnowledgeDocument({ scope: "team", path: "shared/move-me.txt", teamId: TEAM });
    assert.match(teamRead.text, /koalafy/);
    const bobTeamHits = retrieveKnowledgeForMember("bob", "koalafy", { teamId: TEAM });
    assert.ok(bobTeamHits.hits.some((hit) => hit.scope === "team" && hit.path === "shared/move-me.txt"));

    // Conflicts and same-tier selections are skipped without overwriting the destination.
    const conflict = moveKnowledgeDocuments({
      items: [
        { scope: "team", path: "shared/conflict.txt" },
        { scope: "member", memberId: "bob", path: "shared/conflict.txt" },
      ],
      target: { scope: "member", memberId: "bob" },
      teamId: TEAM,
    });
    assert.equal(conflict.counts.moved, 0);
    assert.equal(conflict.counts.skipped, 2);
    assert.ok(conflict.skipped.some((entry) => /already exists/i.test(entry.reason)));
    assert.ok(conflict.skipped.some((entry) => /Already in the destination/i.test(entry.reason)));
    assert.match(
      readKnowledgeDocument({
        scope: "member",
        memberId: "bob",
        path: "shared/conflict.txt",
        teamId: TEAM,
      }).text,
      /Bob version/,
    );
    assert.match(
      readKnowledgeDocument({ scope: "team", path: "shared/conflict.txt", teamId: TEAM }).text,
      /Team version/,
    );

    assert.throws(
      () =>
        moveKnowledgeDocuments({
          items: [{ scope: "team", path: "shared/conflict.txt" }],
          target: { scope: "member", memberId: "nobody" },
          teamId: TEAM,
        }),
      /Unknown member|Invalid member id/,
    );
    assert.throws(
      () => moveKnowledgeDocuments({ items: [], target: { scope: "team" }, teamId: TEAM }),
      /at least one document/i,
    );
  });
});

describe("knowledge base ZIP archives", () => {
  const TEAM = createMaterializedTempTeam("kb-zip");
  seedMember(TEAM, "alice", "Alice Support");
  seedMember(TEAM, "bob", "Bob Sales");

  after(() => {
    removeTempTeam(TEAM);
  });

  it("unpacks multiple supported documents, preserves folders, and skips unsafe or unsupported entries", () => {
    const zip = makeStoredZip(
      {
        "policies/refund.txt": "Archive refund policy: 45 day window.",
        "policies/2026/pricing.csv": "plan,price\nstarter,19\npro,49\n",
        "guides/onboarding.docx": makeDocx(["Archive onboarding checklist", "Get badge"]),
        "guides/faq.pdf": makePdf(["Archive FAQ about billing"]),
        "guides/diagram.png": "not a supported document",
        "../escape.txt": "should never be written outside the target",
        "__MACOSX/policies/._refund.txt": "metadata",
        ".hidden/secret.txt": "hidden",
      },
      true,
    );
    const result = saveKnowledgeArchive({
      scope: "team",
      directory: "imported",
      fileName: "team-bundle.zip",
      content: zip,
      teamId: TEAM,
    });
    assert.equal(result.counts.imported, 4);
    assert.ok(result.counts.skipped >= 4);
    assert.ok(result.skipped.some((entry) => entry.path === "../escape.txt"));
    assert.ok(result.skipped.some((entry) => entry.path === "guides/diagram.png"));
    assert.deepEqual(
      result.documents.map((doc) => doc.path).sort(),
      [
        "imported/guides/faq.pdf",
        "imported/guides/onboarding.docx",
        "imported/policies/2026/pricing.csv",
        "imported/policies/refund.txt",
      ],
    );
    assert.ok(!existsSync(join(teamKnowledgeDir(TEAM), "..", "escape.txt")));

    const teamListing = listKnowledge({ scope: "team", teamId: TEAM });
    assert.ok(teamListing.folders.some((folder) => folder.path === "imported/policies/2026"));
    assert.ok(teamListing.folders.some((folder) => folder.path === "imported/guides"));
    const read = readKnowledgeDocument({
      scope: "team",
      path: "imported/policies/refund.txt",
      teamId: TEAM,
    });
    assert.match(read.text, /45 day window/);
    const hits = retrieveKnowledgeForMember("alice", "archive billing", { teamId: TEAM });
    assert.ok(hits.hits.some((hit) => hit.path === "imported/guides/faq.pdf"));
  });

  it("keeps archives uploaded to a member tier private and rejects invalid archives", () => {
    const aliceZip = makeStoredZip({
      "private/notes.txt": "Alice private notes quokka-unicorn-token.",
      "private/plan.csv": "quarter,goal\nQ1,launch\n",
    });
    const result = saveKnowledgeArchive({
      scope: "member",
      memberId: "alice",
      fileName: "alice-private.zip",
      content: aliceZip,
      teamId: TEAM,
    });
    assert.equal(result.scope, "member");
    assert.equal(result.member_id, "alice");
    assert.equal(result.counts.imported, 2);

    const aliceHits = retrieveKnowledgeForMember("alice", "quokka unicorn token", { teamId: TEAM });
    assert.ok(aliceHits.hits.some((hit) => hit.scope === "member" && hit.path === "private/notes.txt"));
    const bobHits = retrieveKnowledgeForMember("bob", "quokka unicorn token", { teamId: TEAM });
    assert.equal(bobHits.hits.length, 0);

    assert.throws(
      () => saveKnowledgeArchive({ scope: "team", fileName: "bundle.txt", content: aliceZip, teamId: TEAM }),
      /zip/i,
    );
    assert.throws(
      () => saveKnowledgeArchive({ scope: "team", fileName: "broken.zip", content: Buffer.from("not a zip"), teamId: TEAM }),
      /Could not read ZIP archive/,
    );
    assert.throws(
      () =>
        saveKnowledgeArchive({
          scope: "team",
          fileName: "only-images.zip",
          content: makeStoredZip({ "photo.png": "PNG", "notes.xyz": "x" }),
          teamId: TEAM,
        }),
      /No supported documents were imported/,
    );
  });
});

describe("knowledge base API (real UI server)", () => {
  it("uploads multiple tiers, previews, downloads, tests retrieval, and blocks private leaks", async () => {
    const TEAM = createMaterializedTempTeam("kb-api");
    seedMember(TEAM, "alice", "Alice Support");
    seedMember(TEAM, "bob", "Bob Sales");
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-kb-e2e-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      const teamBase = `${base}/api/team/${TEAM}`;

      const upload = async (
        scope: "team" | "member",
        memberId: string | null,
        directory: string,
        filename: string,
        body: string | Buffer,
      ) => {
        const params = new URLSearchParams({ scope, directory, filename });
        if (memberId) params.set("member_id", memberId);
        const res = await fetch(`${teamBase}/knowledge-base/upload?${params.toString()}`, {
          method: "POST",
          headers: {
            cookie,
            "content-type": "application/octet-stream",
            origin: base,
          },
          body: typeof body === "string" ? body : new Uint8Array(body),
        });
        return { status: res.status, json: (await res.json()) as Record<string, unknown> };
      };

      const dirRes = await fetch(`${teamBase}/knowledge-base/directories`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({ scope: "team", name: "policies" }),
      });
      assert.equal(dirRes.status, 201);

      const teamUpload = await upload("team", null, "policies", "refund.txt", "Refund policy is 30 days for all team members.");
      assert.equal(teamUpload.status, 201);
      const aliceUpload = await upload("member", "alice", "", "alice-private.txt", "Alice private escalation guide eucalyptus-token.");
      assert.equal(aliceUpload.status, 201);
      const bobUpload = await upload("member", "bob", "", "bob-private.pdf", makePdf(["Bob secret commission zebra-token"]));
      assert.equal(bobUpload.status, 201);

      const badUpload = await upload("team", null, "", "photo.png", "not supported");
      assert.equal(badUpload.status, 400);
      const badScope = await upload("member", null, "", "oops.txt", "missing member");
      assert.equal(badScope.status, 400);

      // Listing across tiers.
      const listingRes = await fetch(`${teamBase}/knowledge-base?scope=all`, { headers: { cookie } });
      assert.equal(listingRes.status, 200);
      const listing = (await listingRes.json()) as {
        counts: { team: number; member: number; total: number };
        documents: Array<{ path: string; scope: string; member_id: string | null }>;
      };
      assert.deepEqual(listing.counts, { team: 1, member: 2, total: 3 });
      assert.ok(listing.documents.some((d) => d.path === "policies/refund.txt" && d.scope === "team"));
      assert.ok(listing.documents.some((d) => d.path === "alice-private.txt" && d.member_id === "alice"));

      const memberListingRes = await fetch(`${teamBase}/knowledge-base?scope=member&member_id=alice`, {
        headers: { cookie },
      });
      const memberListing = (await memberListingRes.json()) as { documents: Array<{ path: string }> };
      assert.deepEqual(memberListing.documents.map((d) => d.path), ["alice-private.txt"]);

      // Preview + download.
      const previewRes = await fetch(
        `${teamBase}/knowledge-base/file?scope=team&path=${encodeURIComponent("policies/refund.txt")}`,
        { headers: { cookie } },
      );
      assert.equal(previewRes.status, 200);
      const preview = (await previewRes.json()) as { text: string; extraction_status: string };
      assert.equal(preview.extraction_status, "extracted");
      assert.match(preview.text, /Refund policy is 30 days/);

      const downloadRes = await fetch(
        `${teamBase}/knowledge-base/download?scope=team&path=${encodeURIComponent("policies/refund.txt")}`,
        { headers: { cookie } },
      );
      assert.equal(downloadRes.status, 200);
      assert.match(String(downloadRes.headers.get("content-disposition")), /refund\.txt/);
      assert.match(await downloadRes.text(), /Refund policy is 30 days/);

      // Inline PDF preview (iframe) allows same-origin framing and byte ranges.
      const inlineRes = await fetch(
        `${teamBase}/knowledge-base/download?scope=member&member_id=bob&path=bob-private.pdf&inline=1`,
        { headers: { cookie } },
      );
      assert.equal(inlineRes.status, 200);
      assert.equal(inlineRes.headers.get("content-type"), "application/pdf");
      assert.match(String(inlineRes.headers.get("content-disposition")), /^inline;/);
      assert.equal(inlineRes.headers.get("x-frame-options"), "SAMEORIGIN");
      assert.match(String(inlineRes.headers.get("content-security-policy")), /frame-ancestors 'self'/);
      assert.equal(inlineRes.headers.get("accept-ranges"), "bytes");
      const inlineBytes = Buffer.from(await inlineRes.arrayBuffer());
      const rangeRes = await fetch(
        `${teamBase}/knowledge-base/download?scope=member&member_id=bob&path=bob-private.pdf&inline=1`,
        { headers: { cookie, range: "bytes=0-3" } },
      );
      assert.equal(rangeRes.status, 206);
      assert.equal(rangeRes.headers.get("content-range"), `bytes 0-3/${inlineBytes.length}`);
      assert.equal(await rangeRes.text(), "%PDF");

      const traversalRes = await fetch(
        `${teamBase}/knowledge-base/file?scope=team&path=${encodeURIComponent("../alice/private/x.txt")}`,
        { headers: { cookie } },
      );
      assert.equal(traversalRes.status, 400);

      // Retrieval must respect the member tier boundary.
      const retrieve = async (query: string, scope: string, memberId?: string) => {
        const res = await fetch(`${teamBase}/knowledge-base/retrieve`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json", origin: base },
          body: JSON.stringify({ query, scope, member_id: memberId, limit: 10 }),
        });
        assert.equal(res.status, 200);
        return (await res.json()) as { hits: Array<{ path: string; scope: string; member_id: string | null }> };
      };
      const aliceZebra = await retrieve("zebra", "all", "alice");
      assert.equal(aliceZebra.hits.length, 0);
      const aliceOwnToken = await retrieve("eucalyptus token", "all", "alice");
      assert.ok(aliceOwnToken.hits.some((hit) => hit.path === "alice-private.txt" && hit.scope === "member"));
      const aliceTeam = await retrieve("refund policy", "all", "alice");
      assert.ok(aliceTeam.hits.some((hit) => hit.path === "policies/refund.txt" && hit.scope === "team"));
      const bobZebra = await retrieve("zebra", "member", "bob");
      assert.ok(bobZebra.hits.some((hit) => hit.path === "bob-private.pdf"));
      const missingMember = await fetch(`${teamBase}/knowledge-base/retrieve`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({ query: "refund", scope: "member" }),
      });
      assert.equal(missingMember.status, 400);

      // Portal searches and previews are tracked in usage analytics.
      const usageRes = await fetch(`${teamBase}/knowledge-base/usage`, { headers: { cookie } });
      assert.equal(usageRes.status, 200);
      const usage = (await usageRes.json()) as {
        totals: {
          agent_searches: number;
          operator_searches: number;
          operator_references: number;
        };
        items: Array<{
          scope: string;
          path: string | null;
          operator_impressions: number;
          operator_references: number;
        }>;
        recent_searches: Array<{ query: string; source: string; result_count: number }>;
        recent_references: Array<{ path: string | null; source: string }>;
      };
      assert.ok(usage.totals.operator_searches >= 4);
      assert.ok(usage.totals.operator_references >= 1);
      assert.equal(usage.totals.agent_searches, 0);
      const refundUsage = usage.items.find(
        (item) => item.scope === "team" && item.path === "policies/refund.txt",
      );
      assert.ok(refundUsage);
      assert.ok(refundUsage.operator_impressions >= 1);
      assert.ok(refundUsage.operator_references >= 1);
      assert.ok(usage.recent_searches.some((search) => search.query === "refund policy"));
      assert.ok(
        usage.recent_references.some(
          (ref) => ref.path === "policies/refund.txt" && ref.source === "operator",
        ),
      );

      // Move documents between team and member tiers (single + batch).
      const moveTeamUpload = await upload("team", null, "", "move-team.txt", "Wallaby logistics runbook koalafy.");
      assert.equal(moveTeamUpload.status, 201);
      const moveRes = await fetch(`${teamBase}/knowledge-base/move`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({
          items: [{ scope: "team", path: "move-team.txt" }],
          target: { scope: "member", member_id: "bob" },
        }),
      });
      assert.equal(moveRes.status, 200);
      const movePayload = (await moveRes.json()) as {
        counts: { moved: number; skipped: number };
        moved: Array<{
          from: { scope: string; path: string };
          to: { scope: string; member_id: string | null; path: string };
        }>;
      };
      assert.deepEqual(movePayload.counts, { moved: 1, skipped: 0 });
      assert.equal(movePayload.moved[0].to.scope, "member");
      assert.equal(movePayload.moved[0].to.member_id, "bob");
      const movedTeamRead = await fetch(
        `${teamBase}/knowledge-base/file?scope=team&path=${encodeURIComponent("move-team.txt")}`,
        { headers: { cookie } },
      );
      assert.equal(movedTeamRead.status, 404);
      const bobMoved = await retrieve("wallaby logistics", "member", "bob");
      assert.ok(bobMoved.hits.some((hit) => hit.path === "move-team.txt" && hit.member_id === "bob"));
      const aliceMoved = await retrieve("wallaby logistics", "all", "alice");
      assert.equal(aliceMoved.hits.length, 0);

      const batchA = await upload("member", "bob", "", "batch-a.txt", "Batch alpha geckofeature.");
      const batchB = await upload("member", "bob", "", "batch-b.txt", "Batch beta geckofeature.");
      assert.equal(batchA.status, 201);
      assert.equal(batchB.status, 201);
      const batchRes = await fetch(`${teamBase}/knowledge-base/move`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({
          items: [
            { scope: "member", member_id: "bob", path: "batch-a.txt" },
            { scope: "member", member_id: "bob", path: "batch-b.txt" },
            { scope: "member", member_id: "bob", path: "move-team.txt" },
          ],
          target: { scope: "team" },
        }),
      });
      assert.equal(batchRes.status, 200);
      const batchPayload = (await batchRes.json()) as { counts: { moved: number; skipped: number } };
      assert.deepEqual(batchPayload.counts, { moved: 3, skipped: 0 });
      const aliceGecko = await retrieve("geckofeature", "all", "alice");
      assert.ok(aliceGecko.hits.some((hit) => hit.path === "batch-a.txt" && hit.scope === "team"));
      const bobGecko = await retrieve("geckofeature", "member", "bob");
      assert.equal(bobGecko.hits.length, 0);

      const badMove = await fetch(`${teamBase}/knowledge-base/move`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json", origin: base },
        body: JSON.stringify({
          items: [{ scope: "team", path: "batch-a.txt" }],
          target: { scope: "member" },
        }),
      });
      assert.equal(badMove.status, 400);

      // Delete flow.
      const deleteRes = await fetch(
        `${teamBase}/knowledge-base/file?scope=member&member_id=alice&path=${encodeURIComponent("alice-private.txt")}`,
        { method: "DELETE", headers: { cookie, origin: base } },
      );
      assert.equal(deleteRes.status, 200);
      const afterDelete = await retrieve("eucalyptus token", "all", "alice");
      assert.equal(afterDelete.hits.length, 0);
    } finally {
      await server.stop();
      removeTempTeam(TEAM);
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("unpacks a ZIP archive uploaded through the API into team or member tiers", async () => {
    const TEAM = createMaterializedTempTeam("kb-zip-api");
    seedMember(TEAM, "alice", "Alice Support");
    seedMember(TEAM, "bob", "Bob Sales");
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-kb-zip-e2e-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      const teamBase = `${base}/api/team/${TEAM}`;

      const uploadArchive = async (
        scope: "team" | "member",
        memberId: string | null,
        directory: string,
        filename: string,
        body: Buffer,
      ) => {
        const params = new URLSearchParams({ scope, directory, filename });
        if (memberId) params.set("member_id", memberId);
        const res = await fetch(`${teamBase}/knowledge-base/upload?${params.toString()}`, {
          method: "POST",
          headers: {
            cookie,
            "content-type": "application/zip",
            origin: base,
          },
          body: new Uint8Array(body),
        });
        return { status: res.status, json: (await res.json()) as Record<string, unknown> };
      };

      const teamZip = makeStoredZip(
        {
          "policies/refund.txt": "ZIP API refund policy 30 days.",
          "policies/2026/pricing.csv": "plan,price\npro,49\n",
          "media/ignored.png": "png",
          "../escape.txt": "bad",
        },
        true,
      );
      const teamResult = await uploadArchive("team", null, "imports", "team-bundle.zip", teamZip);
      assert.equal(teamResult.status, 201);
      const archive = teamResult.json.archive as {
        counts: { imported: number; skipped: number };
        documents: Array<{ path: string }>;
      };
      assert.equal(archive.counts.imported, 2);
      assert.ok(archive.counts.skipped >= 2);
      assert.deepEqual(
        archive.documents.map((doc) => doc.path).sort(),
        ["imports/policies/2026/pricing.csv", "imports/policies/refund.txt"],
      );

      const listingRes = await fetch(`${teamBase}/knowledge-base?scope=team`, { headers: { cookie } });
      const listing = (await listingRes.json()) as {
        documents: Array<{ path: string }>;
        folders: Array<{ path: string }>;
      };
      assert.ok(listing.documents.some((doc) => doc.path === "imports/policies/refund.txt"));
      assert.ok(listing.folders.some((folder) => folder.path === "imports/policies/2026"));

      const previewRes = await fetch(
        `${teamBase}/knowledge-base/file?scope=team&path=${encodeURIComponent("imports/policies/refund.txt")}`,
        { headers: { cookie } },
      );
      assert.equal(previewRes.status, 200);
      const preview = (await previewRes.json()) as { text: string };
      assert.match(preview.text, /ZIP API refund policy 30 days/);

      const aliceZip = makeStoredZip({
        "private/notes.txt": "ZIP API Alice private secret quokka-token.",
      });
      const aliceResult = await uploadArchive("member", "alice", "", "alice-bundle.zip", aliceZip);
      assert.equal(aliceResult.status, 201);
      const aliceArchive = aliceResult.json.archive as {
        counts: { imported: number };
      };
      assert.equal(aliceArchive.counts.imported, 1);

      const retrieve = async (query: string, scope: string, memberId?: string) => {
        const res = await fetch(`${teamBase}/knowledge-base/retrieve`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json", origin: base },
          body: JSON.stringify({ query, scope, member_id: memberId, limit: 10 }),
        });
        assert.equal(res.status, 200);
        return (await res.json()) as { hits: Array<{ path: string; scope: string }> };
      };
      const aliceHits = await retrieve("quokka token", "all", "alice");
      assert.ok(aliceHits.hits.some((hit) => hit.path === "private/notes.txt"));
      const bobHits = await retrieve("quokka token", "all", "bob");
      assert.equal(bobHits.hits.length, 0);

      const broken = await uploadArchive("team", null, "", "broken.zip", Buffer.from("not a zip"));
      assert.equal(broken.status, 400);
      const onlyImages = await uploadArchive(
        "team",
        null,
        "",
        "images.zip",
        makeStoredZip({ "media/photo.png": "png" }),
      );
      assert.equal(onlyImages.status, 400);
    } finally {
      await server.stop();
      removeTempTeam(TEAM);
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("wires a member-page Knowledge Base section with move-to-Team support", () => {
    const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");
    const page = read("ui/public/index.html");
    assert.equal(page.includes('data-section-link="knowledge"'), true);
    assert.equal(page.includes('<option value="knowledge">'), true);
    assert.equal(page.includes('data-section-page="knowledge"'), true);
    assert.equal(page.includes('id="member-knowledge-page"'), true);
    assert.equal(page.includes('id="mkb-doc-list"'), true);
    assert.equal(page.includes('id="mkb-move-team-btn"'), true);

    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.equal(chat.includes('"knowledge"'), true);
    assert.equal(chat.includes('loadMemberKnowledgeBase(activeMemberId)'), true);

    const admin = read("ui/client/app/14-admin.js");
    assert.equal(admin.includes("(chats|workspace|knowledge|settings(?:\\/(?:ai|memory|voice|apps))?|"), true);
    assert.equal(admin.includes("memberKnowledgeMatch"), false);

    const memberKb = read("ui/client/app/19e-member-knowledge-base.js");
    assert.equal(memberKb.includes('api("/api/knowledge-base/move"'), true);
    assert.equal(memberKb.includes("target: { scope: \"team\" }"), true);
    assert.equal(memberKb.includes("loadMemberKnowledgeBase"), true);
    assert.equal(memberKb.includes("data-mkb-delete"), true);
    assert.equal(memberKb.includes("mkbDeleteDocument"), true);

    const kbScript = read("ui/client/app/19d-knowledge-base.js");
    assert.equal(kbScript.includes("async function kbDeleteDocument"), true);
    assert.equal(kbScript.includes('/api/knowledge-base/file'), true);

    const css = read("ui/client/styles/20-knowledge-base.css");
    assert.match(css, /\.mkb-doc-row\s*\{/);
    assert.match(css, /\.mkb-toolbar\s*\{/);
  });
});
