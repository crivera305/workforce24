import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import {
  appendNotionContent,
  createNotionPage,
  flattenNotionProperty,
  formatNotionDatabaseDetails,
  formatNotionPageDetail,
  formatNotionSearchResults,
  getNotionDatabase,
  getNotionPage,
  markdownToNotionBlocks,
  normalizeNotionId,
  notionPageUrl,
  queryNotionDatabase,
  renderNotionBlocks,
  searchNotion,
  updateNotionPage,
  type NotionBlock,
} from "../host/notion.js";
import { validateNotionToken } from "../host/credentials.js";
import { buildNotionMemberTools } from "../host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "../host/workflow.js";
import { parseNotionPageId, parseNotionSearchRequest } from "../host/chat.js";
import {
  assertGenericMemoryPageWrite,
  canMemberAccessMemoryPage,
  captureMemberTurnInNotion,
  correctNotionMemory,
  ensureNotionMemoryProvisioned,
  flushMemoryReflections,
  forgetNotionMemory,
  getNotionMemoryOverview,
  isNotionMemoryReady,
  notionMemoryContextLines,
  notionMemoryPageTitle,
  notionTeamMemoryPageTitle,
  recallMemory,
  recallMemoryLevels,
  recallNotionMemory,
  recallTeamNotionMemory,
  saveNotionMemory,
} from "../host/memory.js";
import {
  flushNotionProvisioning,
  getNotionProvisionState,
  notionKnowledgeDatabaseTitle,
  notionTeamWorkspacePageTitle,
} from "../host/provision.js";
import { getNotionKnowledgeGraph } from "../host/graph.js";
import { runPluginAfterMemberTurn } from "../../../../bot/lib/app-registry.js";
import { catalogSkillGuidanceLines } from "../../../../bot/lib/skill-guidance.js";
import { createMember, readSkill } from "../../../../bot/lib/team.js";
import type { WorkflowExecuteHelpers } from "../../../../bot/lib/app-plugin.js";
import type { WorkflowStep } from "../../../../bot/lib/types.js";
import {
  readTeam,
  resolveSecret,
  updateTeam,
  updateTeamSecrets,
} from "../../../../bot/lib/team-settings.js";
import { memberWorkspaceDir, teamPaths, withTeam } from "../../../../bot/lib/paths.js";
import { rmSync } from "node:fs";
import { join } from "node:path";
import { createMaterializedTempTeam, removeTempTeam } from "../../../../test/temp-team.js";

const ALPHA_TOKEN = "secret_alpha_token_1234567890abcdef";
const BETA_TOKEN = "ntn_beta_token_1234567890abcdefghij";
const GAMMA_TOKEN = "ntn_gamma_token_1234567890abcdefghij";
const DELTA_TOKEN = "ntn_delta_token_1234567890abcdefghij";
const EPSILON_TOKEN = "ntn_epsilon_token_1234567890abcdefgh";
const INVALID_TOKEN = "secret_invalid_token_0000000000000000";

const DB_A = "11111111-1111-1111-1111-111111111111";
const DB_B = "22222222-2222-2222-2222-222222222222";
const PAGE_A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
const PAGE_B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
const PAGE_GAMMA = "e1e1e1e1-e1e1-e1e1-e1e1-e1e1e1e1e1e1";

type DatasetKey = "alpha" | "beta" | "gamma" | "delta" | "epsilon";

type Dataset = {
  key: DatasetKey;
  token: string;
  databaseId: string;
  databaseTitle: string;
  page: { id: string; title: string } | null;
  detail: string;
  /** Simulates a personal access token/public connection that may create workspace-level pages. */
  workspaceLevel?: boolean;
};

const DATASETS: Dataset[] = [
  {
    key: "alpha",
    token: ALPHA_TOKEN,
    databaseId: DB_A,
    databaseTitle: "Alpha Handbook",
    page: { id: PAGE_A, title: "Alpha Onboarding" },
    detail: "Welcome to team Alpha.",
  },
  {
    key: "beta",
    token: BETA_TOKEN,
    databaseId: DB_B,
    databaseTitle: "Beta Playbook",
    page: { id: PAGE_B, title: "Beta Launch Notes" },
    detail: "Beta launch context.",
  },
  {
    key: "gamma",
    token: GAMMA_TOKEN,
    databaseId: "",
    databaseTitle: "",
    page: { id: PAGE_GAMMA, title: "Gamma Shared Home" },
    detail: "A shared page with no knowledge database yet.",
  },
  {
    key: "delta",
    token: DELTA_TOKEN,
    databaseId: "",
    databaseTitle: "",
    page: null,
    detail: "",
    workspaceLevel: true,
  },
  {
    key: "epsilon",
    token: EPSILON_TOKEN,
    databaseId: "",
    databaseTitle: "",
    page: null,
    detail: "",
  },
];

function datasetLabel(dataset: Dataset): string {
  return dataset.key[0].toUpperCase() + dataset.key.slice(1);
}

type RecordedRequest = {
  method: string;
  url: string;
  authorization: string;
  body: Record<string, unknown> | null;
};

let server: Server;
let mockOrigin = "";
let requests: RecordedRequest[] = [];
let createdPageOwner = new Map<string, Dataset["key"]>();
let createdPages = new Map<string, Record<string, unknown>>();
let createdDatabaseOwner = new Map<string, Dataset["key"]>();
let createdDatabases = new Map<string, Record<string, unknown>>();
let pageBlocks = new Map<string, unknown[]>();
let createdCounter = 0;
let createdDbCounter = 0;
let reflectionReply = "";
let reflectionRequests: Array<Record<string, unknown>> = [];
let reflectionPaths: string[] = [];
const OTHER_AGENT = "other-agent";
const PLAIN_AGENT = "plain-agent";

function datasetHexDigit(dataset: Dataset): string {
  const index = DATASETS.findIndex((item) => item.key === dataset.key);
  return Math.max(index, 0).toString(16);
}

function nextCreatedPageId(dataset: Dataset): string {
  createdCounter += 1;
  const prefix = datasetHexDigit(dataset);
  const suffix = `${prefix}${createdCounter.toString(16).padStart(11, "0")}`;
  return `cccccccc-cccc-cccc-cccc-${suffix}`;
}

function nextCreatedDatabaseId(dataset: Dataset): string {
  createdDbCounter += 1;
  const suffix = `${datasetHexDigit(dataset)}${createdDbCounter.toString(16).padStart(11, "0")}`;
  return `eeeeeeee-eeee-eeee-eeee-${suffix}`;
}
const originalBaseUrl = process.env.NOTION_API_BASE_URL;
const originalRewriteLocalhost = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;

function idKey(value: string): string {
  return String(value).replace(/-/g, "").toLowerCase();
}

function sameId(a: string, b: string): boolean {
  return idKey(a) === idKey(b);
}

function richText(content: string): Array<{ type: "text"; plain_text: string; text: { content: string } }> {
  return [{ type: "text", plain_text: content, text: { content } }];
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

function notionError(res: ServerResponse, status: number, code: string, message: string): void {
  sendJson(res, status, { object: "error", status, code, message });
}

function notionUrl(id: string): string {
  return `https://www.notion.so/${id.replace(/-/g, "")}`;
}

async function readReqBody(req: IncomingMessage): Promise<Record<string, unknown> | null> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const raw = Buffer.concat(chunks).toString("utf8");
  if (!raw.trim()) return null;
  try {
    return JSON.parse(raw) as Record<string, unknown>;
  } catch {
    return null;
  }
}

function datasetPageObject(dataset: Dataset): Record<string, unknown> {
  const page = dataset.page!;
  return {
    object: "page",
    id: page.id,
    url: notionUrl(page.id),
    created_time: "2026-11-01T10:00:00.000Z",
    last_edited_time: "2026-12-15T09:30:00.000Z",
    parent: { type: "database_id", database_id: dataset.databaseId },
    properties: {
      Name: { id: "title", type: "title", title: richText(page.title) },
    },
  };
}

function datasetDatabaseObject(dataset: Dataset): Record<string, unknown> {
  return {
    object: "database",
    id: dataset.databaseId,
    url: notionUrl(dataset.databaseId),
    created_time: "2026-11-01T10:00:00.000Z",
    last_edited_time: "2026-12-15T09:30:00.000Z",
    parent: { type: "workspace", workspace: true },
    title: richText(dataset.databaseTitle),
    description: richText(`${dataset.databaseTitle} knowledge base`),
    properties: {
      Name: { id: "title", name: "Name", type: "title", title: {} },
      Status: { id: "status", name: "Status", type: "select", select: { options: [] } },
      Priority: { id: "priority", name: "Priority", type: "number", number: { format: "number" } },
      Tags: { id: "tags", name: "Tags", type: "multi_select", multi_select: { options: [] } },
      Reviewed: { id: "reviewed", name: "Reviewed", type: "checkbox", checkbox: {} },
      Due: { id: "due", name: "Due", type: "date", date: {} },
    },
  };
}

function queryPageObject(dataset: Dataset): Record<string, unknown> {
  const page = dataset.page!;
  return {
    ...datasetPageObject(dataset),
    properties: {
      Name: { type: "title", title: richText(page.title) },
      Status: { type: "select", select: { name: "Active" } },
      Priority: { type: "number", number: 2 },
      Tags: { type: "multi_select", multi_select: [{ name: "ops" }, { name: "kb" }] },
      Reviewed: { type: "checkbox", checkbox: true },
      Due: { type: "date", date: { start: "2026-12-01" } },
      Summary: { type: "rich_text", rich_text: richText(`${page.title} summary`) },
    },
  };
}

function blocksFor(dataset: Dataset, blockId: string): unknown[] | null {
  if (dataset.page && sameId(dataset.page.id, blockId)) {
    return [
      {
        object: "block",
        id: "blk-heading",
        type: "heading_1",
        has_children: false,
        heading_1: { rich_text: richText(dataset.page.title) },
      },
      {
        object: "block",
        id: "blk-para",
        type: "paragraph",
        has_children: false,
        paragraph: { rich_text: richText(dataset.detail) },
      },
      {
        object: "block",
        id: "blk-bullet",
        type: "bulleted_list_item",
        has_children: true,
        bulleted_list_item: { rich_text: richText("Read the handbook") },
      },
      {
        object: "block",
        id: "blk-code",
        type: "code",
        has_children: false,
        code: { language: "bash", rich_text: richText("npm run verify") },
      },
    ];
  }
  if (blockId === "blk-bullet") {
    return [
      {
        object: "block",
        id: "blk-nested",
        type: "paragraph",
        has_children: false,
        paragraph: { rich_text: richText("Nested detail") },
      },
    ];
  }
  return null;
}

function pageTitleFromProperties(properties: unknown): string {
  if (!properties || typeof properties !== "object") return "Untitled";
  for (const value of Object.values(properties as Record<string, unknown>)) {
    const prop = value as Record<string, unknown> | null;
    if (!prop || typeof prop !== "object") continue;
    const title = prop.title;
    if (!Array.isArray(title)) continue;
    const text = title
      .map((item) => {
        const rt = item as Record<string, unknown>;
        return typeof rt.plain_text === "string"
          ? rt.plain_text
          : typeof (rt.text as Record<string, unknown> | undefined)?.content === "string"
            ? String((rt.text as Record<string, unknown>).content)
            : "";
      })
      .join("");
    if (text) return text;
  }
  return "Untitled";
}

function pageOwnedBy(dataset: Dataset, id: string): boolean {
  if (dataset.page && sameId(dataset.page.id, id)) return true;
  return createdPageOwner.get(idKey(id)) === dataset.key;
}

function plainRichText(value: unknown): string {
  if (!Array.isArray(value)) return "";
  return value
    .map((item) => {
      const rt = item as Record<string, unknown>;
      if (typeof rt.plain_text === "string") return rt.plain_text;
      const text = rt.text as Record<string, unknown> | undefined;
      return typeof text?.content === "string" ? text.content : "";
    })
    .join("");
}

function searchResultTitle(item: Record<string, unknown>): string {
  if (item.object === "database") return plainRichText(item.title);
  return pageTitleFromProperties(item.properties);
}

function datasetSearchPage(dataset: Dataset): Record<string, unknown> | null {
  if (!dataset.page) return null;
  return {
    object: "page",
    id: dataset.page.id,
    url: notionUrl(dataset.page.id),
    created_time: "2026-11-01T10:00:00.000Z",
    last_edited_time: "2026-12-15T09:30:00.000Z",
    parent: { type: "database_id", database_id: dataset.databaseId || null },
    properties: { Name: { type: "title", title: richText(dataset.page.title) } },
  };
}

function datasetSearchDatabase(dataset: Dataset): Record<string, unknown> | null {
  if (!dataset.databaseId) return null;
  return {
    object: "database",
    id: dataset.databaseId,
    url: notionUrl(dataset.databaseId),
    last_edited_time: "2026-12-14T08:00:00.000Z",
    title: richText(dataset.databaseTitle),
  };
}

async function handleMockNotion(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? "/", "http://127.0.0.1");
  const method = req.method ?? "GET";
  const pathname = url.pathname;
  const authorization = String(req.headers.authorization ?? "");
  const body = method === "POST" || method === "PATCH" ? await readReqBody(req) : null;
  requests.push({ method, url: `${pathname}${url.search}`, authorization, body });

  if (method === "POST" && pathname === "/local-fail/chat/completions") {
    reflectionRequests.push(body ?? {});
    reflectionPaths.push(pathname);
    sendJson(res, 500, { error: { message: "Model failed to load." } });
    return;
  }

  if (
    method === "POST" &&
    (pathname === "/local/chat/completions" || pathname === "/deepseek/chat/completions")
  ) {
    reflectionRequests.push(body ?? {});
    reflectionPaths.push(pathname);
    if (body?.stream === true) {
      const chunk = {
        id: "chatcmpl-reflection",
        object: "chat.completion.chunk",
        created: 1700000000,
        model: String(body.model || "mock-model"),
        choices: [
          { index: 0, delta: { role: "assistant", content: reflectionReply }, finish_reason: null },
        ],
      };
      const done = {
        ...chunk,
        choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
        usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
      };
      res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache" });
      res.write(`data: ${JSON.stringify(chunk)}\n\n`);
      res.write(`data: ${JSON.stringify(done)}\n\n`);
      res.write("data: [DONE]\n\n");
      res.end();
      return;
    }
    sendJson(res, 200, {
      id: "chatcmpl-reflection",
      object: "chat.completion",
      choices: [
        {
          index: 0,
          message: { role: "assistant", content: reflectionReply },
          finish_reason: "stop",
        },
      ],
      usage: { prompt_tokens: 10, completion_tokens: 10, total_tokens: 20 },
    });
    return;
  }

  const token = authorization.replace(/^Bearer\s+/i, "").trim();
  const dataset = DATASETS.find((item) => item.token === token) ?? null;

  if (pathname === "/v1/users/me") {
    if (!dataset) {
      notionError(res, 401, "unauthorized", "API token is invalid.");
      return;
    }
    sendJson(res, 200, {
      object: "user",
      id: `bot-${dataset.key}`,
      name: `${datasetLabel(dataset)} Bot`,
      type: "bot",
      bot: {
        owner: { type: "workspace", workspace: true },
        workspace_name: `${datasetLabel(dataset)} Workspace`,
      },
    });
    return;
  }

  if (!dataset) {
    notionError(res, 401, "unauthorized", "API token is invalid.");
    return;
  }

  if (method === "POST" && pathname === "/v1/search") {
    const query = typeof body?.query === "string" ? body.query.toLowerCase() : "";
    const filter = body?.filter as Record<string, unknown> | undefined;
    const objectFilter = filter?.property === "object" ? String(filter.value ?? "") : "";
    let results: Record<string, unknown>[] = [];
    const datasetPage = datasetSearchPage(dataset);
    if (datasetPage) results.push(datasetPage);
    const datasetDb = datasetSearchDatabase(dataset);
    if (datasetDb) results.push(datasetDb);
    for (const [key, created] of createdPages.entries()) {
      if (createdPageOwner.get(key) !== dataset.key) continue;
      results.push({
        object: "page",
        id: created.id,
        url: created.url,
        created_time: created.created_time,
        last_edited_time: created.last_edited_time,
        parent: created.parent,
        properties: created.properties,
      });
    }
    for (const [key, created] of createdDatabases.entries()) {
      if (createdDatabaseOwner.get(key) !== dataset.key) continue;
      results.push(created);
    }
    if (query) {
      results = results.filter((item) =>
        searchResultTitle(item).toLowerCase().includes(query),
      );
    }
    if (objectFilter) {
      results = results.filter((item) => item.object === objectFilter);
    }
    sendJson(res, 200, {
      object: "list",
      results,
      has_more: false,
      next_cursor: null,
    });
    return;
  }

  const databaseQuery = pathname.match(/^\/v1\/databases\/([^/]+)\/query$/);
  if (method === "POST" && databaseQuery) {
    const queryId = databaseQuery[1];
    const isDatasetDb = Boolean(dataset.databaseId) && sameId(queryId, dataset.databaseId);
    const isCreatedDb = createdDatabaseOwner.get(idKey(queryId)) === dataset.key;
    if (!isDatasetDb && !isCreatedDb) {
      notionError(res, 404, "object_not_found", "Could not find database.");
      return;
    }
    sendJson(res, 200, {
      object: "list",
      results: isDatasetDb && dataset.page ? [queryPageObject(dataset)] : [],
      has_more: false,
      next_cursor: null,
    });
    return;
  }

  if (method === "POST" && pathname === "/v1/databases") {
    const parent = (body?.parent ?? {}) as Record<string, unknown>;
    const parentPageId = typeof parent.page_id === "string" ? parent.page_id : "";
    if (!parentPageId || !pageOwnedBy(dataset, parentPageId)) {
      notionError(res, 404, "object_not_found", "Could not find page.");
      return;
    }
    const title = plainRichText(body?.title) || "Untitled database";
    const id = nextCreatedDatabaseId(dataset);
    const rawProps = (body?.properties ?? {}) as Record<string, unknown>;
    const properties: Record<string, unknown> = {};
    for (const [name, value] of Object.entries(rawProps)) {
      const prop = (value ?? {}) as Record<string, unknown>;
      const type = Object.keys(prop)[0] ?? "unknown";
      properties[name] = { id: name.toLowerCase(), name, type, [type]: prop[type] ?? {} };
    }
    const created: Record<string, unknown> = {
      object: "database",
      id,
      url: notionUrl(id),
      created_time: "2026-12-20T10:00:00.000Z",
      last_edited_time: "2026-12-20T10:00:00.000Z",
      parent: { type: "page_id", page_id: parentPageId },
      title: richText(title),
      description: [],
      properties,
    };
    createdDatabaseOwner.set(idKey(id), dataset.key);
    createdDatabases.set(idKey(id), created);
    sendJson(res, 200, created);
    return;
  }

  const databaseGet = pathname.match(/^\/v1\/databases\/([^/]+)$/);
  if (method === "GET" && databaseGet) {
    const dbId = databaseGet[1];
    if (dataset.databaseId && sameId(dbId, dataset.databaseId)) {
      sendJson(res, 200, datasetDatabaseObject(dataset));
      return;
    }
    const created = createdDatabases.get(idKey(dbId));
    if (created && createdDatabaseOwner.get(idKey(dbId)) === dataset.key) {
      sendJson(res, 200, created);
      return;
    }
    notionError(res, 404, "object_not_found", "Could not find database.");
    return;
  }

  if (method === "POST" && pathname === "/v1/pages") {
    const parent = (body?.parent ?? {}) as Record<string, unknown>;
    const properties = body?.properties ?? {};
    if (typeof parent.database_id === "string") {
      const matchesDataset =
        Boolean(dataset.databaseId) && sameId(parent.database_id, dataset.databaseId);
      const matchesCreated = createdDatabaseOwner.get(idKey(parent.database_id)) === dataset.key;
      if (!matchesDataset && !matchesCreated) {
        notionError(res, 404, "object_not_found", "Could not find database.");
        return;
      }
    } else if (typeof parent.page_id === "string") {
      if (!pageOwnedBy(dataset, parent.page_id)) {
        notionError(res, 404, "object_not_found", "Could not find page.");
        return;
      }
    } else if (parent.workspace === true) {
      if (!dataset.workspaceLevel) {
        notionError(res, 400, "validation_error", "parent is required for internal connections.");
        return;
      }
    } else {
      notionError(res, 400, "validation_error", "parent is required.");
      return;
    }
    const title = pageTitleFromProperties(properties);
    const pageId = nextCreatedPageId(dataset);
    const created: Record<string, unknown> = {
      object: "page",
      id: pageId,
      url: notionUrl(pageId),
      created_time: "2026-12-20T10:00:00.000Z",
      last_edited_time: "2026-12-20T10:00:00.000Z",
      parent,
      properties,
    };
    const key = idKey(pageId);
    createdPageOwner.set(key, dataset.key);
    createdPages.set(key, { ...created, title });
    const initialChildren = Array.isArray(body?.children) ? body.children : [];
    pageBlocks.set(key, initialChildren);
    sendJson(res, 201, created);
    return;
  }

  const pageRoute = pathname.match(/^\/v1\/pages\/([^/]+)$/);
  if (pageRoute) {
    const pageId = pageRoute[1];
    if (!pageOwnedBy(dataset, pageId)) {
      notionError(res, 404, "object_not_found", "Could not find page.");
      return;
    }
    if (method === "GET") {
      if (dataset.page && sameId(pageId, dataset.page.id)) {
        sendJson(res, 200, datasetPageObject(dataset));
        return;
      }
      sendJson(res, 200, createdPages.get(idKey(pageId)) ?? datasetPageObject(dataset));
      return;
    }
    if (method === "PATCH") {
      const base = dataset.page && sameId(pageId, dataset.page.id)
        ? datasetPageObject(dataset)
        : { ...(createdPages.get(idKey(pageId)) ?? datasetPageObject(dataset)) };
      const existingProps = (base.properties ?? {}) as Record<string, unknown>;
      const incomingProps = (body?.properties ?? {}) as Record<string, unknown>;
      const mergedProps = { ...existingProps, ...incomingProps };
      const updated = {
        ...base,
        properties: mergedProps,
        archived: typeof body?.archived === "boolean" ? body.archived : false,
        last_edited_time: "2026-12-20T10:05:00.000Z",
      };
      createdPages.set(idKey(pageId), { ...updated, title: pageTitleFromProperties(mergedProps) });
      sendJson(res, 200, updated);
      return;
    }
  }

  const blockChildren = pathname.match(/^\/v1\/blocks\/([^/]+)\/children$/);
  if (blockChildren) {
    const blockId = blockChildren[1];
    if (method === "GET") {
      const blocks = blocksFor(dataset, blockId);
      if (blocks) {
        sendJson(res, 200, {
          object: "list",
          results: blocks,
          has_more: false,
          next_cursor: null,
        });
        return;
      }
      if (pageOwnedBy(dataset, blockId)) {
        sendJson(res, 200, {
          object: "list",
          results: pageBlocks.get(idKey(blockId)) ?? [],
          has_more: false,
          next_cursor: null,
        });
        return;
      }
      notionError(res, 404, "object_not_found", "Could not find block.");
      return;
    }
    if (method === "PATCH") {
      if (!pageOwnedBy(dataset, blockId)) {
        notionError(res, 404, "object_not_found", "Could not find block.");
        return;
      }
      const children = Array.isArray(body?.children) ? body.children : [];
      const key = idKey(blockId);
      pageBlocks.set(key, [...(pageBlocks.get(key) ?? []), ...children]);
      sendJson(res, 200, { object: "list", results: children });
      return;
    }
  }

  if (method === "POST" && /^\/v1\/blocks\/blk-bullet\/children$/.test(pathname)) {
    sendJson(res, 200, { object: "list", results: [] });
    return;
  }

  notionError(res, 404, "object_not_found", "Not found.");
}

function startMockNotionServer(): Promise<string> {
  return new Promise((resolve) => {
    server = createServer((req, res) => {
      void handleMockNotion(req, res).catch((err) => {
        sendJson(res, 500, { message: err instanceof Error ? err.message : String(err) });
      });
    });
    server.listen(0, "127.0.0.1", () => {
      const address = server.address() as AddressInfo;
      mockOrigin = `http://127.0.0.1:${address.port}`;
      resolve(`${mockOrigin}/v1`);
    });
  });
}

function stopMockServer(): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

const TEAM_A = createMaterializedTempTeam("notion-a");
const TEAM_B = createMaterializedTempTeam("notion-b");
const TEAM_C = createMaterializedTempTeam("notion-c");
const TEAM_D = createMaterializedTempTeam("notion-d");
const TEAM_E = createMaterializedTempTeam("notion-e");
const TEAM_OFF = createMaterializedTempTeam("notion-off");
const MEMORY_MEMBER = "memory-agent";

before(async () => {
  process.env.NOTION_API_BASE_URL = await startMockNotionServer();
  process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
  withTeam(TEAM_A, () => {
    updateTeam({ settings: { enabled_apps: ["notion"], installed_apps: ["notion"] } });
    updateTeamSecrets({ NOTION_API_TOKEN: ALPHA_TOKEN, NOTION_DATABASE_ID: DB_A });
  });
  withTeam(TEAM_B, () => {
    updateTeam({ settings: { enabled_apps: ["notion"], installed_apps: ["notion"] } });
    updateTeamSecrets({ NOTION_API_TOKEN: BETA_TOKEN, NOTION_DATABASE_ID: DB_B });
  });
  withTeam(TEAM_C, () => {
    updateTeam({ settings: { enabled_apps: ["notion"], installed_apps: ["notion"] } });
    updateTeamSecrets({ NOTION_API_TOKEN: GAMMA_TOKEN });
  });
  withTeam(TEAM_D, () => {
    updateTeam({ settings: { enabled_apps: ["notion"], installed_apps: ["notion"] } });
    updateTeamSecrets({ NOTION_API_TOKEN: DELTA_TOKEN });
  });
  withTeam(TEAM_E, () => {
    updateTeam({ settings: { enabled_apps: ["notion"], installed_apps: ["notion"] } });
    updateTeamSecrets({ NOTION_API_TOKEN: EPSILON_TOKEN });
  });
  await withTeam(TEAM_A, () =>
    createMember({
      id: MEMORY_MEMBER,
      name: "Memory Agent",
      description: "Tests the memory-notion skill.",
      provider: "cursor",
      model: "auto",
      skills: ["memory-notion"],
    }),
  );
  await withTeam(TEAM_A, () =>
    createMember({
      id: OTHER_AGENT,
      name: "Other Agent",
      description: "Another member on the same team.",
      provider: "cursor",
      model: "auto",
      skills: ["memory-notion"],
    }),
  );
  await withTeam(TEAM_A, () =>
    createMember({
      id: PLAIN_AGENT,
      name: "Plain Agent",
      description: "A member without the memory skill assigned.",
      provider: "cursor",
      model: "auto",
      skills: [],
    }),
  );
  await withTeam(TEAM_B, () =>
    createMember({
      id: MEMORY_MEMBER,
      name: "Memory Agent",
      description: "Tests the memory-notion skill.",
      provider: "cursor",
      model: "auto",
      skills: ["memory-notion"],
    }),
  );
  await withTeam(TEAM_C, () =>
    createMember({
      id: MEMORY_MEMBER,
      name: "Memory Agent",
      description: "Tests automatic Notion provisioning.",
      provider: "cursor",
      model: "auto",
      skills: ["memory-notion"],
    }),
  );
  await withTeam(TEAM_D, () =>
    createMember({
      id: MEMORY_MEMBER,
      name: "Memory Agent",
      description: "Tests workspace-level Notion provisioning.",
      provider: "cursor",
      model: "auto",
      skills: ["memory-notion"],
    }),
  );
});

after(async () => {
  await stopMockServer();
  if (originalBaseUrl === undefined) delete process.env.NOTION_API_BASE_URL;
  else process.env.NOTION_API_BASE_URL = originalBaseUrl;
  if (originalRewriteLocalhost === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
  else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = originalRewriteLocalhost;
  removeTempTeam(TEAM_A);
  removeTempTeam(TEAM_B);
  removeTempTeam(TEAM_C);
  removeTempTeam(TEAM_D);
  removeTempTeam(TEAM_E);
  removeTempTeam(TEAM_OFF);
});

beforeEach(() => {
  requests = [];
  reflectionRequests = [];
  reflectionPaths = [];
  createdPageOwner = new Map();
  createdPages = new Map();
  createdDatabaseOwner = new Map();
  createdDatabases = new Map();
  pageBlocks = new Map();
  createdCounter = 0;
  createdDbCounter = 0;
  for (const teamId of [TEAM_A, TEAM_B]) {
    withTeam(teamId, () => {
      for (const memberId of [MEMORY_MEMBER, OTHER_AGENT, PLAIN_AGENT]) {
        rmSync(join(memberWorkspaceDir(memberId), ".notion-memory.json"), { force: true });
      }
      rmSync(join(teamPaths().runtimeRoot, "notion-memory-team.json"), { force: true });
      rmSync(join(teamPaths().runtimeRoot, "notion-provision.json"), { force: true });
    });
  }
  for (const teamId of [TEAM_C, TEAM_D, TEAM_E]) {
    withTeam(teamId, () => {
      updateTeamSecrets({
        NOTION_PARENT_PAGE_ID: "-",
        NOTION_DATABASE_ID: "-",
        NOTION_TEAM_MEMORY_PAGE_ID: "-",
      });
      rmSync(join(memberWorkspaceDir(MEMORY_MEMBER), ".notion-memory.json"), { force: true });
      rmSync(join(teamPaths().runtimeRoot, "notion-memory-team.json"), { force: true });
      rmSync(join(teamPaths().runtimeRoot, "notion-provision.json"), { force: true });
    });
  }
});

describe("Notion ids and blocks", () => {
  it("normalizes ids and URLs and builds page links", () => {
    assert.equal(normalizeNotionId("11111111111111111111111111111111"), DB_A);
    assert.equal(
      normalizeNotionId(
        "https://www.notion.so/VisitorHive/Alpha-Onboarding-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?pvs=4",
      ),
      PAGE_A,
    );
    assert.equal(
      notionPageUrl(PAGE_A),
      "https://www.notion.so/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa",
    );
    assert.throws(() => normalizeNotionId("not a notion id"), /Invalid Notion page or database id\/URL/);
  });

  it("converts Markdown into Notion blocks and renders them back to readable text", () => {
    const blocks = markdownToNotionBlocks(
      [
        "# Heading",
        "",
        "Intro line",
        "continues here",
        "",
        "- bullet",
        "- [x] done",
        "1. first",
        "> quoted",
        "---",
        "```ts",
        "const x = 1;",
        "```",
      ].join("\n"),
    );
    assert.deepEqual(
      blocks.map((block) => block.type),
      [
        "heading_1",
        "paragraph",
        "bulleted_list_item",
        "to_do",
        "numbered_list_item",
        "quote",
        "divider",
        "code",
      ],
    );
    const todo = blocks[3].to_do as { checked?: boolean };
    assert.equal(todo.checked, true);
    const code = blocks[7].code as { language?: string };
    assert.equal(code.language, "typescript");

    const rendered = renderNotionBlocks(blocks as unknown as NotionBlock[]);
    assert.match(rendered, /# Heading/);
    assert.match(rendered, /Intro line\ncontinues here/);
    assert.match(rendered, /- bullet/);
    assert.match(rendered, /- \[x\] done/);
    assert.match(rendered, /1\. first/);
    assert.match(rendered, /> quoted/);
    assert.match(rendered, /---/);
    assert.match(rendered, /```typescript\nconst x = 1;\n```/);
  });

  it("flattens common Notion property types", () => {
    assert.equal(flattenNotionProperty({ type: "title", title: richText("Hello") }), "Hello");
    assert.equal(flattenNotionProperty({ type: "select", select: { name: "Active" } }), "Active");
    assert.deepEqual(
      flattenNotionProperty({ type: "multi_select", multi_select: [{ name: "ops" }, { name: "kb" }] }),
      ["ops", "kb"],
    );
    assert.equal(flattenNotionProperty({ type: "number", number: 4 }), 4);
    assert.equal(flattenNotionProperty({ type: "checkbox", checkbox: true }), true);
    assert.equal(flattenNotionProperty({ type: "date", date: { start: "2026-12-01" } }), "2026-12-01");
  });
});

describe("Notion credentials and per-team configuration", () => {
  it("validates pasted tokens against /users/me", async () => {
    const valid = await validateNotionToken(ALPHA_TOKEN);
    assert.equal(valid.ok, true);
    assert.equal(valid.source, "input");
    assert.equal(valid.bot_name, "Alpha Bot");
    assert.equal(valid.workspace_name, "Alpha Workspace");

    const invalid = await validateNotionToken(INVALID_TOKEN);
    assert.equal(invalid.ok, false);
    assert.match(String(invalid.error), /API token is invalid/);
  });

  it("validates the team's saved token when no candidate is provided", async () => {
    await withTeam(TEAM_A, async () => {
      const saved = await validateNotionToken();
      assert.equal(saved.ok, true);
      assert.equal(saved.source, "saved");
      assert.equal(saved.bot_name, "Alpha Bot");
    });
    await withTeam(TEAM_B, async () => {
      const saved = await validateNotionToken();
      assert.equal(saved.ok, true);
      assert.equal(saved.bot_name, "Beta Bot");
      assert.equal(saved.workspace_name, "Beta Workspace");
    });
  });

  it("uses each team's own Notion token and default database", async () => {
    const alpha = await withTeam(TEAM_A, () => queryNotionDatabase(undefined, { limit: 5 }));
    assert.equal(alpha.database_id, DB_A);
    assert.equal(alpha.count, 1);
    assert.equal(alpha.pages[0]?.title, "Alpha Onboarding");
    assert.equal(alpha.pages[0]?.properties.Status, "Active");
    assert.equal(alpha.pages[0]?.properties.Priority, 2);
    assert.deepEqual(alpha.pages[0]?.properties.Tags, ["ops", "kb"]);
    assert.equal(alpha.pages[0]?.properties.Reviewed, true);
    assert.equal(alpha.pages[0]?.properties.Due, "2026-12-01");

    const beta = await withTeam(TEAM_B, () => queryNotionDatabase(undefined, { limit: 5 }));
    assert.equal(beta.database_id, DB_B);
    assert.equal(beta.pages[0]?.title, "Beta Launch Notes");

    const queryRequests = requests.filter(
      (item) => item.method === "POST" && item.url.includes("/query"),
    );
    assert.equal(queryRequests.length, 2);
    assert.equal(queryRequests[0].authorization, `Bearer ${ALPHA_TOKEN}`);
    assert.ok(queryRequests[0].url.includes(DB_A));
    assert.equal(queryRequests[1].authorization, `Bearer ${BETA_TOKEN}`);
    assert.ok(queryRequests[1].url.includes(DB_B));
  });

  it("isolates searches and created pages between teams", async () => {
    const alphaSearch = await withTeam(TEAM_A, () =>
      searchNotion({ query: "alpha", type: "page", limit: 5 }),
    );
    assert.equal(alphaSearch.count, 1);
    assert.equal(alphaSearch.pages[0]?.title, "Alpha Onboarding");

    const betaSearch = await withTeam(TEAM_B, () => searchNotion({ query: "beta", limit: 5 }));
    assert.equal(betaSearch.count, 2);
    assert.equal(betaSearch.pages[0]?.title, "Beta Launch Notes");
    assert.equal(betaSearch.databases[0]?.title, "Beta Playbook");

    const searchRequests = requests.filter(
      (item) => item.method === "POST" && item.url === "/v1/search",
    );
    assert.equal(searchRequests[0].authorization, `Bearer ${ALPHA_TOKEN}`);
    assert.equal(searchRequests[1].authorization, `Bearer ${BETA_TOKEN}`);
    assert.deepEqual(searchRequests[0].body?.filter, { property: "object", value: "page" });

    const createdAlpha = await withTeam(TEAM_A, () =>
      createNotionPage({
        title: "Alpha Runbook",
        content: "# Steps\n- Do thing\n- [ ] Verify",
      }),
    );
    const createdBeta = await withTeam(TEAM_B, () =>
      createNotionPage({ title: "Beta Runbook", content: "Beta body" }),
    );

    const pagePosts = requests.filter((item) => item.method === "POST" && item.url === "/v1/pages");
    assert.equal(pagePosts.length, 2);
    assert.equal(pagePosts[0].authorization, `Bearer ${ALPHA_TOKEN}`);
    assert.deepEqual(pagePosts[0].body?.parent, { database_id: DB_A });
    assert.equal(
      (pagePosts[0].body?.properties as Record<string, { title: Array<{ text: { content: string } }> }>)
        .Name.title[0].text.content,
      "Alpha Runbook",
    );
    assert.equal((pagePosts[0].body?.children as unknown[]).length, 3);
    assert.equal(pagePosts[1].authorization, `Bearer ${BETA_TOKEN}`);
    assert.deepEqual(pagePosts[1].body?.parent, { database_id: DB_B });
    assert.equal(createdAlpha.parent_type, "database_id");
    assert.equal(createdAlpha.parent_id, DB_A);
    assert.equal(createdBeta.parent_id, DB_B);
    assert.match(createdAlpha.url, /^https:\/\/www\.notion\.so\//);
  });

  it("rejects cross-team database access with the team's token", async () => {
    await withTeam(TEAM_A, async () => {
      await assert.rejects(
        () => queryNotionDatabase(DB_B, { limit: 5 }),
        /Notion API error: Could not find database/,
      );
    });
  });

  it("enables chat tools per member assignment and per team configuration", async () => {
    const build = (
      permissions: { tools?: string[]; procedures?: string[] },
      secrets: Record<string, boolean> = { NOTION_API_TOKEN: true },
    ) =>
      withTeam(TEAM_A, () =>
        buildNotionMemberTools({
          memberId: "notion-member",
          secrets,
          apps: [{ id: "notion", assignment: { permissions } }],
        }).map((tool) => tool.name),
      );

    const all = build({
      tools: ["notion.search", "notion.pages.read", "notion.pages.write", "notion.databases"],
    });
    assert.deepEqual(all, [
      "notion_search",
      "notion_get_page",
      "notion_query_database",
      "notion_get_database",
      "notion_create_page",
      "notion_append_content",
      "notion_update_page",
    ]);

    assert.deepEqual(build({ tools: ["notion.search"] }, { NOTION_API_TOKEN: false }), []);
    assert.deepEqual(build({ tools: ["notion.search"] }), ["notion_search"]);
    assert.deepEqual(build({ procedures: ["notion.capture-knowledge"] }), [
      "notion_create_page",
      "notion_append_content",
      "notion_update_page",
    ]);
    assert.deepEqual(build({ tools: ["notion.search"] }, {}) , []);

    const unassigned = withTeam(TEAM_A, () =>
      buildNotionMemberTools({ memberId: "notion-member", secrets: { NOTION_API_TOKEN: true }, apps: [] }),
    );
    assert.deepEqual(unassigned, []);
  });
});

describe("Notion workspace operations", () => {
  it("searches and formats results", async () => {
    const result = await withTeam(TEAM_A, () => searchNotion({ query: "alpha", limit: 5 }));
    assert.equal(result.count, 2);
    assert.equal(result.pages[0]?.title, "Alpha Onboarding");
    assert.equal(result.databases[0]?.title, "Alpha Handbook");
    const text = formatNotionSearchResults(result);
    assert.match(text, /\[page\] Alpha Onboarding/);
    assert.match(text, /\[database\] Alpha Handbook/);
    assert.match(text, /id aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa/);
  });

  it("reads a page with nested blocks and formats its content", async () => {
    const page = await withTeam(TEAM_A, () => getNotionPage(notionPageUrl(PAGE_A)));
    assert.equal(page.id, PAGE_A);
    assert.equal(page.title, "Alpha Onboarding");
    assert.equal(page.parent_type, "database_id");
    assert.match(page.content, /# Alpha Onboarding/);
    assert.match(page.content, /Welcome to team Alpha\./);
    assert.match(page.content, /- Read the handbook/);
    assert.match(page.content, /  Nested detail/);
    assert.match(page.content, /```bash\nnpm run verify\n```/);
    const formatted = formatNotionPageDetail(page);
    assert.match(formatted, /# Alpha Onboarding/);
    assert.match(formatted, /url: https:\/\/www\.notion\.so\/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/);

    const pageRequest = requests.find((item) => item.method === "GET" && item.url === `/v1/pages/${PAGE_A}`);
    assert.equal(pageRequest?.authorization, `Bearer ${ALPHA_TOKEN}`);
  });

  it("maps Notion API errors into readable messages", async () => {
    await withTeam(TEAM_A, async () => {
      await assert.rejects(
        () => getNotionPage("dddddddd-dddd-dddd-dddd-dddddddddddd"),
        /Notion API error: Could not find page/,
      );
    });
  });

  it("inspects the team's default database schema", async () => {
    const database = await withTeam(TEAM_A, () => getNotionDatabase());
    assert.equal(database.title, "Alpha Handbook");
    assert.equal(database.properties.Name, "title");
    assert.equal(database.properties.Status, "select");
    assert.equal(database.description, "Alpha Handbook knowledge base");
    assert.match(formatNotionDatabaseDetails(database), /Name \(title\)/);
  });

  it("appends content and chunks more than 100 blocks", async () => {
    const simple = await withTeam(TEAM_A, () => appendNotionContent(PAGE_A, "- One\n- Two"));
    assert.equal(simple.blocks_added, 2);
    assert.equal(simple.page_id, PAGE_A);

    requests = [];
    const many = Array.from({ length: 105 }, (_, index) => `- item ${index + 1}`).join("\n");
    const large = await withTeam(TEAM_A, () => appendNotionContent(PAGE_A, many));
    assert.equal(large.blocks_added, 105);
    const posts = requests.filter(
      (item) => item.method === "PATCH" && item.url === `/v1/blocks/${PAGE_A}/children`,
    );
    assert.deepEqual(
      posts.map((item) => (item.body?.children as unknown[]).length),
      [100, 5],
    );
  });

  it("updates a page title and archive state", async () => {
    const updated = await withTeam(TEAM_A, () =>
      updateNotionPage({ pageId: PAGE_A, title: "Alpha Onboarding v2", archived: true }),
    );
    assert.equal(updated.title, "Alpha Onboarding v2");
    assert.equal(updated.archived, true);
    const patch = requests.find((item) => item.method === "PATCH" && item.url === `/v1/pages/${PAGE_A}`);
    assert.equal(patch?.authorization, `Bearer ${ALPHA_TOKEN}`);
    assert.equal(patch?.body?.archived, true);
    assert.equal(
      (patch?.body?.properties as Record<string, { title: Array<{ text: { content: string } }> }>)
        .Name.title[0].text.content,
      "Alpha Onboarding v2",
    );
  });
});


describe("Notion memory-notion skill", () => {
  it("ships the memory-notion skill with Notion memory guidance", () => {
    const skill = readSkill("memory-notion");
    assert.ok(skill);
    assert.equal(skill?.id, "memory-notion");
    assert.equal(skill?.name, "Memory (Notion)");
    assert.equal(readSkill("memory"), null);

    const guidance = catalogSkillGuidanceLines([
      { id: "memory-notion", name: skill?.name ?? "Memory (Notion)" },
    ]).join("\n");
    assert.match(guidance, /<skill_guidance id="memory-notion"[^>]*source="catalog">/);
    assert.match(guidance, /notion_memory_save/);
    assert.match(guidance, /notion_memory_recall/);
    assert.match(guidance, /Never save secrets/);
  });

  it("saves learnings into one per-member Notion page and recalls them", async () => {
    await withTeam(TEAM_A, async () => {
      const first = await saveNotionMemory(MEMORY_MEMBER, {
        content: "Always run npm run verify before reporting done.",
        title: "Verification habits",
        tags: ["testing"],
      });
      assert.match(first.page_id, /^cccccccc-cccc-cccc-cccc-[0-9a-f]{12}$/);
      assert.equal(first.kind, "learning");
      assert.deepEqual(first.tags, ["testing"]);
      assert.ok(first.blocks_added >= 4);

      const second = await saveNotionMemory(MEMORY_MEMBER, {
        content: "Stripe webhook retries use exponential backoff.",
        title: "Stripe retries",
        tags: ["billing"],
      });
      assert.equal(second.page_id, first.page_id);

      const pagePosts = requests.filter(
        (item) => item.method === "POST" && item.url === "/v1/pages",
      );
      assert.equal(pagePosts.length, 1);
      assert.equal(pagePosts[0].authorization, `Bearer ${ALPHA_TOKEN}`);
      assert.deepEqual(pagePosts[0].body?.parent, { database_id: DB_A });
      const titleProp = (
        pagePosts[0].body?.properties as Record<
          string,
          { title: Array<{ text: { content: string } }> }
        >
      ).Name.title[0].text.content;
      assert.equal(titleProp, notionMemoryPageTitle(MEMORY_MEMBER));

      const verify = await recallNotionMemory(MEMORY_MEMBER, {
        query: "how do I verify changes?",
        limit: 5,
      });
      assert.equal(verify.found, true);
      assert.equal(verify.total, 2);
      assert.match(verify.text, /npm run verify/);
      assert.equal(verify.title, notionMemoryPageTitle(MEMORY_MEMBER));
      assert.equal(verify.page_id, first.page_id);

      const stripe = await recallNotionMemory(MEMORY_MEMBER, { query: "stripe webhook" });
      assert.match(stripe.text, /exponential backoff/);

      const context = (
        await notionMemoryContextLines(MEMORY_MEMBER, "How should I verify changes?")
      ).join("\n");
      assert.match(context, /two-level Notion memory are active/);
      assert.match(context, /### Memory review — Team memory \(shared with every member\)/);
      assert.match(context, /### Memory review — Your member memory \(private to you\)/);
      assert.match(context, /Agent Memory — Memory Agent/);
      assert.match(context, /npm run verify/);
      assert.equal(
        (await notionMemoryContextLines("no-skill-member")).length,
        0,
      );
    });
  });

  it("keeps member memory private and shares team memory across members", async () => {
    await withTeam(TEAM_A, async () => {
      const taco = await saveNotionMemory(MEMORY_MEMBER, {
        scope: "member",
        kind: "preference",
        title: "Taco Friday",
        content: "User loves tacos al pastor on Fridays. Keep this private.",
        tags: ["food"],
      });
      assert.equal(taco.scope, "member");

      const convention = await saveNotionMemory(MEMORY_MEMBER, {
        scope: "team",
        kind: "convention",
        title: "Release freeze",
        content: "Team convention: never deploy on Friday afternoons.",
        tags: ["release"],
      });
      assert.equal(convention.scope, "team");
      assert.notEqual(convention.page_id, taco.page_id);

      // Same member sees both levels, clearly separated.
      const levels = await recallMemoryLevels(MEMORY_MEMBER, {
        query: "tacos friday deploy",
        limit: 10,
      });
      assert.match(levels.member.text, /tacos al pastor/);
      assert.match(levels.team.text, /never deploy on Friday/);
      assert.notEqual(levels.member.page_id, levels.team.page_id);

      // Another member on the same team sees shared team memory...
      const otherTeam = await recallTeamNotionMemory(OTHER_AGENT, {
        query: "deploy friday",
        limit: 10,
      });
      assert.equal(otherTeam.found, true);
      assert.match(otherTeam.text, /never deploy on Friday/);
      assert.equal(otherTeam.title, notionTeamMemoryPageTitle());
      assert.equal(otherTeam.page_id, convention.page_id);

      // ...but never sees the first member's private taco memory.
      const otherMember = await recallNotionMemory(OTHER_AGENT, {
        query: "tacos",
        limit: 10,
      });
      assert.equal(otherMember.found, false);
      assert.doesNotMatch(otherMember.text, /tacos al pastor/i);

      const otherContext = (
        await notionMemoryContextLines(OTHER_AGENT, "When can we deploy?")
      ).join("\n");
      assert.match(otherContext, /Release freeze/);
      assert.match(otherContext, /never deploy on Friday/);
      assert.doesNotMatch(otherContext, /tacos al pastor/i);

      // The member without the skill assigned still gets two-level memory.
      const plainContext = (
        await notionMemoryContextLines(PLAIN_AGENT, "When can we deploy?")
      ).join("\n");
      assert.match(plainContext, /Release freeze/);
      assert.match(plainContext, /Memory review — Team memory/);

      const overview = await getNotionMemoryOverview();
      assert.equal(overview.ready, true);
      assert.equal(overview.team.page_id, convention.page_id);
      assert.equal(overview.team.count, 1);
      const memoryRow = overview.members.find((member) => member.member_id === MEMORY_MEMBER);
      assert.equal(memoryRow?.page_id, taco.page_id);
      assert.equal(memoryRow?.count, 1);

      // Combined tool recall respects scope and privacy.
      const allForOther = await recallMemory(OTHER_AGENT, {
        query: "tacos deploy",
        scope: "all",
        limit: 10,
      });
      assert.equal(allForOther.found, true);
      assert.match(allForOther.text, /\[team\].*never deploy on Friday/s);
      assert.doesNotMatch(allForOther.text, /tacos al pastor/i);
      const teamOnly = await recallMemory(MEMORY_MEMBER, { scope: "team", limit: 10 });
      assert.equal(teamOnly.found, true);
      assert.match(teamOnly.text, /never deploy on Friday/);
      assert.doesNotMatch(teamOnly.text, /tacos al pastor/i);
      const memberOnly = await recallMemory(MEMORY_MEMBER, { scope: "member", limit: 10 });
      assert.match(memberOnly.text, /tacos al pastor/);
      assert.doesNotMatch(memberOnly.text, /never deploy on Friday/);
    });
  });

  it("dedupes entries, supersedes corrected entries, and retires forgotten entries", async () => {
    await withTeam(TEAM_A, async () => {
      const first = await saveNotionMemory(MEMORY_MEMBER, {
        title: "Verify command",
        content: "Always run npm test before declaring done.",
        tags: ["testing"],
      });
      assert.equal(first.deduped, false);

      const duplicate = await saveNotionMemory(MEMORY_MEMBER, {
        title: "Verify command",
        content: "Always run npm test before declaring done.",
        tags: ["testing"],
      });
      assert.equal(duplicate.deduped, true);
      assert.equal(duplicate.entry_id, first.entry_id);
      assert.equal(duplicate.blocks_added, 0);

      const corrected = await correctNotionMemory(MEMORY_MEMBER, {
        entryId: first.entry_id,
        scope: "member",
        title: "Verify updated",
        content: "Always run npm run verify before declaring done.",
      });
      assert.equal(corrected.kind, "correction");
      assert.equal(corrected.scope, "member");

      const active = await recallMemory(MEMORY_MEMBER, { limit: 10 });
      assert.equal(active.total, 1);
      assert.equal(active.entries[0]?.id, corrected.entry_id);
      assert.equal(active.entries[0]?.kind, "correction");
      assert.deepEqual(active.entries[0]?.corrects, [first.entry_id]);
      assert.match(active.text, /npm run verify/);
      assert.doesNotMatch(active.text, /Always run npm test/);

      const forgotten = await forgetNotionMemory(MEMORY_MEMBER, {
        entryId: corrected.entry_id,
        scope: "member",
        reason: "No longer required.",
      });
      assert.equal(forgotten.kind, "retraction");

      const afterForget = await recallMemory(MEMORY_MEMBER, { limit: 10 });
      assert.equal(afterForget.found, false);
      assert.equal(afterForget.total, 0);
      assert.doesNotMatch(afterForget.text, /npm run verify/);
    });
  });

  it("reflects on completed turns into team and member memory", async () => {
    const previousSettings = withTeam(TEAM_A, () => structuredClone(readTeam().settings));
    reflectionReply = JSON.stringify({
      memories: [
        {
          scope: "team",
          kind: "convention",
          title: "Friday release freeze",
          content: "Team convention: no deploys after 2pm on Fridays.",
          tags: ["release"],
        },
        {
          scope: "member",
          kind: "preference",
          title: "Taco Fridays",
          content: "User prefers tacos al pastor on Fridays for lunch.",
          tags: ["food"],
        },
      ],
    });
    withTeam(TEAM_A, () => {
      updateTeam({
        settings: {
          enabled_providers: ["local"],
          local: { base_url: `${mockOrigin}/local` },
        },
      });
    });
    try {
      await withTeam(TEAM_A, async () => {
        await captureMemberTurnInNotion({
          memberId: MEMORY_MEMBER,
          chatId: "chat-reflect",
          userMessage: "Let's avoid Friday deploys and order tacos.",
          reply: "Understood: we will not deploy Friday after 2pm and will order tacos al pastor.",
          at: new Date().toISOString(),
          toolCalls: [
            {
              name: "shell",
              ok: true,
              input: { command: "date" },
              output: { stdout: "Friday" },
            },
          ],
          source: "chat",
        });
        await flushMemoryReflections();

        const memberRecall = await recallMemory(MEMORY_MEMBER, {
          query: "tacos friday",
          limit: 10,
        });
        assert.equal(memberRecall.found, true);
        assert.match(memberRecall.text, /tacos al pastor on Fridays/);
        assert.match(memberRecall.text, /no deploys after 2pm on Fridays/);

        const otherMember = await recallMemory(OTHER_AGENT, {
          query: "tacos",
          limit: 10,
        });
        assert.doesNotMatch(otherMember.text, /tacos al pastor/i);
        assert.match(otherMember.text, /no deploys after 2pm on Fridays/);
      });

      assert.ok(reflectionRequests.length >= 1);
      const prompt = JSON.stringify(reflectionRequests[0]);
      assert.match(prompt, /Tool calls/);
      assert.match(prompt, /input=/);
      assert.match(prompt, /command/);
      assert.match(prompt, /stdout/);
    } finally {
      withTeam(TEAM_A, () => {
        updateTeam({ settings: previousSettings });
      });
    }
  });

  it("falls back to the next configured provider when the first fails", async () => {
    const previousSettings = withTeam(TEAM_A, () => structuredClone(readTeam().settings));
    const previousDeepSeek = withTeam(TEAM_A, () => resolveSecret("DEEPSEEK_API_KEY"));
    reflectionReply = JSON.stringify({
      memories: [
        {
          scope: "member",
          kind: "learning",
          title: "Fallback lesson",
          content: "Reflection fell back to DeepSeek after the local model failed.",
          tags: [],
        },
      ],
    });
    withTeam(TEAM_A, () => {
      updateTeam({
        settings: {
          enabled_providers: ["local", "deepseek"],
          provider_priority: ["local", "deepseek"],
          local: { base_url: `${mockOrigin}/local-fail` },
          deepseek: { base_url: `${mockOrigin}/deepseek` },
        },
      });
      updateTeamSecrets({ DEEPSEEK_API_KEY: "sk-reflection-fallback" });
    });
    try {
      await withTeam(TEAM_A, async () => {
        await captureMemberTurnInNotion({
          memberId: MEMORY_MEMBER,
          chatId: "chat-reflect-fallback",
          userMessage: "Remember the fallback lesson for future turns.",
          reply: "Noted: I will keep the fallback lesson in mind.",
          at: new Date().toISOString(),
          toolCalls: [],
          source: "chat",
        });
        await flushMemoryReflections();
      });
      assert.equal(reflectionPaths[0], "/local-fail/chat/completions");
      assert.equal(reflectionPaths[1], "/deepseek/chat/completions");
      assert.equal(reflectionRequests.at(-1)?.model, "deepseek-flash");
      const recall = await withTeam(TEAM_A, () =>
        recallMemory(MEMORY_MEMBER, { query: "DeepSeek fallback", limit: 10 }),
      );
      assert.match(recall.text, /Reflection fell back to DeepSeek/);
    } finally {
      withTeam(TEAM_A, () => {
        updateTeam({ settings: previousSettings });
        updateTeamSecrets({ DEEPSEEK_API_KEY: previousDeepSeek || "-" });
      });
    }
  });

  it("guards memory pages from generic Notion tools and other members", async () => {
    await withTeam(TEAM_A, async () => {
      await saveNotionMemory(MEMORY_MEMBER, {
        scope: "member",
        content: "Private taco note that other members must never read.",
        title: "Private note",
      });
      await saveNotionMemory(MEMORY_MEMBER, {
        scope: "team",
        content: "Shared team note.",
        title: "Shared note",
      });

      const privateTitle = notionMemoryPageTitle(MEMORY_MEMBER);
      const teamTitle = notionTeamMemoryPageTitle();
      assert.equal(canMemberAccessMemoryPage(MEMORY_MEMBER, privateTitle), true);
      assert.equal(canMemberAccessMemoryPage(OTHER_AGENT, privateTitle), false);
      assert.equal(canMemberAccessMemoryPage(OTHER_AGENT, teamTitle), true);
      assert.throws(() => assertGenericMemoryPageWrite(privateTitle), /managed by the memory tools/);
      assert.throws(() => assertGenericMemoryPageWrite(teamTitle), /managed by the memory tools/);

      const tools = buildNotionMemberTools({
        memberId: OTHER_AGENT,
        secrets: { NOTION_API_TOKEN: true },
        apps: [
          {
            id: "notion",
            assignment: { permissions: { tools: ["notion.pages.write"] } },
          },
        ],
      });
      const createTool = tools.find((tool) => tool.name === "notion_create_page");
      assert.ok(createTool?.execute);
      await assert.rejects(
        () =>
          createTool.execute({
            title: privateTitle,
            content: "Should not be writable through generic tools.",
          }),
        /managed by the memory tools/,
      );
      await assert.rejects(
        () => createTool.execute({ title: teamTitle, content: "Bypass attempt." }),
        /managed by the memory tools/,
      );
    });
  });

  it("auto-captures completed turns and isolates memory per team", async () => {
    await withTeam(TEAM_A, async () => {
      await runPluginAfterMemberTurn({
        memberId: MEMORY_MEMBER,
        chatId: "chat-a",
        userMessage: "How do we verify changes?",
        reply: "Run npm run verify inside the container before declaring done.",
        at: new Date().toISOString(),
        toolCalls: [{ name: "shell", ok: true }],
        source: "chat",
      });
      const recalled = await recallNotionMemory(MEMORY_MEMBER, { query: "verify changes" });
      assert.equal(recalled.found, true);
      assert.match(recalled.text, /npm run verify/);
      assert.match(recalled.text, /shell \(ok\)/);
      assert.match(recalled.text, /Kind: turn/);
    });

    await withTeam(TEAM_B, async () => {
      const before = await recallNotionMemory(MEMORY_MEMBER, { query: "verify" });
      assert.equal(before.found, false);

      await captureMemberTurnInNotion({
        memberId: "no-skill-member",
        chatId: "chat-ignored",
        userMessage: "This turn should not be saved.",
        reply: "This reply is long enough to look substantive but the skill is missing.",
        at: new Date().toISOString(),
      });

      await saveNotionMemory(MEMORY_MEMBER, {
        content: "Beta-only convention: deploy after lunch.",
        title: "Beta deployment",
      });
      const recalled = await recallNotionMemory(MEMORY_MEMBER, { query: "deploy lunch" });
      assert.match(recalled.text, /Beta-only convention/);
    });

    const betaWrites = requests.filter(
      (item) =>
        item.method === "POST" &&
        item.url === "/v1/pages" &&
        item.authorization === `Bearer ${BETA_TOKEN}`,
    );
    assert.equal(betaWrites.length, 1);
    assert.deepEqual(betaWrites[0].body?.parent, { database_id: DB_B });
  });

  it("exposes memory tools to every team member when Notion memory is configured", async () => {
    const withSkill = withTeam(TEAM_A, () =>
      buildNotionMemberTools({
        memberId: MEMORY_MEMBER,
        secrets: { NOTION_API_TOKEN: true },
        apps: [],
      }),
    );
    assert.deepEqual(
      withSkill.map((tool) => tool.name),
      [
        "notion_memory_recall",
        "notion_memory_save",
        "notion_memory_correct",
        "notion_memory_forget",
      ],
    );
    const plainTools = withTeam(TEAM_A, () =>
      buildNotionMemberTools({
        memberId: PLAIN_AGENT,
        secrets: { NOTION_API_TOKEN: true },
        apps: [],
      }),
    );
    assert.deepEqual(
      plainTools.map((tool) => tool.name),
      [
        "notion_memory_recall",
        "notion_memory_save",
        "notion_memory_correct",
        "notion_memory_forget",
      ],
    );

    const saveTool = withSkill.find((tool) => tool.name === "notion_memory_save")!;
    const recallTool = withSkill.find((tool) => tool.name === "notion_memory_recall")!;
    const saved = (await withTeam(TEAM_A, () =>
      saveTool.execute({
        content: "Tool learning: compare logs before retrying.",
        title: "Logs first",
        tags: ["troubleshooting"],
      }),
    )) as Record<string, unknown>;
    assert.equal(saved.ok, true);
    assert.match(String(saved.summary), /Saved learning/);
    const recalled = (await withTeam(TEAM_A, () =>
      recallTool.execute({ query: "compare logs" }),
    )) as Record<string, unknown>;
    assert.match(String(recalled.text), /compare logs before retrying/);

    const withoutSkill = withTeam(TEAM_A, () =>
      buildNotionMemberTools({
        memberId: "no-skill-member",
        secrets: { NOTION_API_TOKEN: true },
        apps: [],
      }),
    );
    assert.deepEqual(withoutSkill, []);

    const withoutToken = withTeam(TEAM_A, () =>
      buildNotionMemberTools({
        memberId: MEMORY_MEMBER,
        secrets: { NOTION_API_TOKEN: false },
        apps: [],
      }),
    );
    assert.deepEqual(withoutToken, []);
    assert.equal(isNotionMemoryReady(MEMORY_MEMBER, { NOTION_API_TOKEN: false }), false);
  });
});

describe("Notion auto-provisioning", () => {
  it("provisions the workspace, knowledge database, memory pages, and secrets from a token alone", async () => {
    await withTeam(TEAM_C, async () => {
      assert.equal(isNotionMemoryReady(MEMORY_MEMBER), true);
      assert.equal(resolveSecret("NOTION_PARENT_PAGE_ID"), null);
      assert.equal(resolveSecret("NOTION_DATABASE_ID"), null);

      const result = await ensureNotionMemoryProvisioned({ includeMembers: true });
      assert.equal(result.ok, true, result.error ?? "");
      assert.equal(result.status, "provisioned");
      assert.ok(result.created.includes("hub_page"));
      assert.ok(result.created.includes("knowledge_database"));
      assert.ok(result.created.includes("team_memory_page"));
      assert.ok(result.created.includes("member_memory_page"));

      const hubId = resolveSecret("NOTION_PARENT_PAGE_ID");
      const dbId = resolveSecret("NOTION_DATABASE_ID");
      assert.ok(hubId);
      assert.ok(dbId);
      assert.equal(result.hub_page?.id, hubId);
      assert.equal(result.hub_page?.title, notionTeamWorkspacePageTitle());
      assert.equal(result.database?.id, dbId);
      assert.equal(result.database?.title, notionKnowledgeDatabaseTitle());
      assert.equal(result.team_memory_page?.title, notionTeamMemoryPageTitle());
      assert.equal(result.member_pages.length, 1);
      assert.equal(result.member_pages[0]?.title, notionMemoryPageTitle(MEMORY_MEMBER));

      const hubPost = requests.find(
        (item) =>
          item.method === "POST" &&
          item.url === "/v1/pages" &&
          (item.body?.parent as Record<string, unknown> | undefined)?.page_id === PAGE_GAMMA,
      );
      assert.ok(hubPost, "hub page should be created under the shared workspace page");
      const dbPost = requests.find(
        (item) => item.method === "POST" && item.url === "/v1/databases",
      );
      assert.deepEqual(dbPost?.body?.parent, { type: "page_id", page_id: hubId });
      assert.ok(JSON.stringify(dbPost?.body?.title).includes(notionKnowledgeDatabaseTitle()));
      const memoryPosts = requests.filter(
        (item) =>
          item.method === "POST" &&
          item.url === "/v1/pages" &&
          (item.body?.parent as Record<string, unknown> | undefined)?.database_id === dbId,
      );
      assert.equal(memoryPosts.length, 2);

      const overview = await getNotionMemoryOverview();
      assert.equal(overview.ready, true);
      assert.equal(overview.workspace.status, "provisioned");
      assert.equal(overview.workspace.hub_page?.id, hubId);
      assert.equal(overview.workspace.database?.id, dbId);
      assert.equal(overview.team.page_id, result.team_memory_page?.id);
      assert.equal(overview.members[0]?.page_id, result.member_pages[0]?.id);
      assert.equal(getNotionProvisionState()?.status, "provisioned");
    });
  });

  it("creates a workspace-level page when the integration has no shared pages yet", async () => {
    await withTeam(TEAM_D, async () => {
      const result = await ensureNotionMemoryProvisioned({ includeMembers: true });
      assert.equal(result.ok, true);
      assert.equal(result.status, "provisioned");
      assert.ok(result.created.includes("hub_page"));
      assert.ok(result.hub_page?.id);
      const hubPost = requests.find(
        (item) => item.method === "POST" && item.url === "/v1/pages",
      );
      assert.deepEqual(hubPost?.body?.parent, { type: "workspace", workspace: true });
      assert.equal(resolveSecret("NOTION_PARENT_PAGE_ID"), result.hub_page?.id);
      assert.ok(resolveSecret("NOTION_DATABASE_ID"));
    });
  });

  it("records a share-needed status when Notion rejects automatic page creation", async () => {
    await withTeam(TEAM_E, async () => {
      const result = await ensureNotionMemoryProvisioned({ includeMembers: true });
      assert.equal(result.ok, false);
      assert.equal(result.status, "needs_access");
      assert.match(String(result.error), /share any page/i);
      assert.match(String(result.error), /Connections/);
      assert.equal(resolveSecret("NOTION_PARENT_PAGE_ID"), null);
      assert.equal(resolveSecret("NOTION_DATABASE_ID"), null);
      const state = getNotionProvisionState();
      assert.equal(state?.status, "needs_access");
      assert.match(String(state?.error), /re-run Notion setup/i);
    });
  });

  it("is idempotent when setup runs again", async () => {
    await withTeam(TEAM_C, async () => {
      const first = await ensureNotionMemoryProvisioned({ includeMembers: true });
      assert.equal(first.ok, true, first.error ?? "");
      requests = [];

      const second = await ensureNotionMemoryProvisioned({ includeMembers: true });
      assert.equal(second.ok, true, second.error ?? "");
      assert.deepEqual(second.created, []);
      assert.equal(second.hub_page?.id, first.hub_page?.id);
      assert.equal(second.database?.id, first.database?.id);
      assert.equal(second.team_memory_page?.id, first.team_memory_page?.id);
      assert.equal(second.member_pages[0]?.id, first.member_pages[0]?.id);
      const writes = requests.filter(
        (item) =>
          item.method === "POST" &&
          (item.url === "/v1/pages" || item.url === "/v1/databases"),
      );
      assert.equal(writes.length, 0);
    });
  });

  it("auto-provisions on the first memory save without manual setup", async () => {
    await withTeam(TEAM_C, async () => {
      const saved = await saveNotionMemory(MEMORY_MEMBER, {
        content: "Auto-provisioning makes the first memory save work.",
        title: "Auto setup",
      });
      assert.ok(saved.page_id);
      assert.ok(resolveSecret("NOTION_PARENT_PAGE_ID"));
      assert.ok(resolveSecret("NOTION_DATABASE_ID"));
      const pagePosts = requests.filter(
        (item) => item.method === "POST" && item.url === "/v1/pages",
      );
      // Hub page + the member's memory page; Team Memory is created when needed.
      assert.equal(pagePosts.length, 2);
      assert.equal(getNotionProvisionState()?.status, "provisioned");
      const levels = await recallMemoryLevels(MEMORY_MEMBER);
      assert.equal(levels.member.found, true);
      assert.match(levels.member.text, /Auto-provisioning makes the first memory save work/);
    });
  });

  it("auto-provisions a destination before member tools create pages", async () => {
    await withTeam(TEAM_C, async () => {
      const tools = buildNotionMemberTools({
        memberId: MEMORY_MEMBER,
        secrets: { NOTION_API_TOKEN: true },
        apps: [{ id: "notion", assignment: { permissions: { tools: ["notion.pages.write"] } } }],
      });
      const createTool = tools.find((tool) => tool.name === "notion_create_page");
      assert.ok(createTool?.execute);
      const output = (await createTool.execute({
        title: "Runbook: auto setup",
      })) as Record<string, unknown>;
      assert.equal(output.ok, true);
      assert.equal(output.parent_type, "database_id");
      assert.ok(resolveSecret("NOTION_DATABASE_ID"));
      assert.ok(resolveSecret("NOTION_PARENT_PAGE_ID"));
    });
  });

  it("auto-provisions in the background when team secrets are saved", async () => {
    const { default: notionPlugin } = await import("../plugin.js");
    notionPlugin.onTeamSecretsUpdated?.(TEAM_C);
    await flushNotionProvisioning();
    await withTeam(TEAM_C, async () => {
      assert.ok(resolveSecret("NOTION_PARENT_PAGE_ID"));
      assert.ok(resolveSecret("NOTION_DATABASE_ID"));
      const state = getNotionProvisionState();
      assert.equal(state?.status, "provisioned");
      assert.ok(state?.hub_page?.id);
      assert.ok(state?.database?.id);
      assert.ok(state?.team_memory_page?.id);
      assert.equal(state?.member_pages.length, 1);
      const overview = await getNotionMemoryOverview();
      assert.equal(overview.workspace.status, "provisioned");
      assert.equal(overview.workspace.hub_page?.title, notionTeamWorkspacePageTitle());
      assert.equal(overview.workspace.database?.title, notionKnowledgeDatabaseTitle());
    });
  });
});

describe("Notion knowledge graph", () => {
  it("maps the workspace, two-level memory, corrections, tags, and knowledge pages into nodes and edges", async () => {
    await withTeam(TEAM_A, async () => {
      const teamSaved = await saveNotionMemory(MEMORY_MEMBER, {
        scope: "team",
        title: "Team convention: brief answers",
        content: "Keep answers concise for the whole team.",
        tags: ["conventions", "style"],
      });
      const memberSaved = await saveNotionMemory(MEMORY_MEMBER, {
        scope: "member",
        title: "Tacos preference",
        content: "I like al pastor tacos.",
        tags: ["tacos"],
      });
      const corrected = await correctNotionMemory(MEMORY_MEMBER, {
        entryId: teamSaved.entry_id,
        scope: "team",
        title: "Team convention updated",
        content: "Allow short code snippets as well.",
        tags: ["conventions"],
      });

      const graph = await getNotionKnowledgeGraph();
      assert.equal(graph.ready, true);
      assert.equal(graph.reason, null);
      const find = (predicate: (node: (typeof graph.nodes)[number]) => boolean) =>
        graph.nodes.find(predicate);
      const hasEdge = (source: string, target: string, kind: string) =>
        graph.edges.some((edge) => edge.source === source && edge.target === target && edge.kind === kind);

      const workspace = find((node) => node.kind === "workspace");
      assert.ok(workspace);
      const database = find((node) => node.kind === "database");
      assert.ok(database);
      assert.equal(database?.id, `database:${DB_A}`);
      const teamMemory = find((node) => node.kind === "team_memory");
      assert.ok(teamMemory);
      const memberMemory = find(
        (node) => node.kind === "member_memory" && node.member_id === MEMORY_MEMBER,
      );
      assert.ok(memberMemory);

      const teamEntry = find(
        (node) => node.kind === "team_entry" && node.entry_id === teamSaved.entry_id,
      );
      const correctionEntry = find(
        (node) => node.kind === "team_entry" && node.entry_id === corrected.entry_id,
      );
      const memberEntry = find(
        (node) => node.kind === "member_entry" && node.entry_id === memberSaved.entry_id,
      );
      assert.ok(teamEntry);
      assert.ok(correctionEntry);
      assert.ok(memberEntry);
      assert.equal(teamEntry?.superseded, true);
      assert.equal(correctionEntry?.superseded, false);
      assert.equal(memberEntry?.member_id, MEMORY_MEMBER);
      assert.equal(memberEntry?.page_id, memberMemory?.page_id);

      assert.equal(hasEdge(workspace!.id, database!.id, "contains"), true);
      assert.equal(hasEdge(workspace!.id, teamMemory!.id, "contains"), true);
      assert.equal(hasEdge(workspace!.id, memberMemory!.id, "contains"), true);
      assert.equal(hasEdge(teamMemory!.id, teamEntry!.id, "contains"), true);
      assert.equal(hasEdge(memberMemory!.id, memberEntry!.id, "contains"), true);
      assert.equal(hasEdge(correctionEntry!.id, teamEntry!.id, "corrects"), true);
      assert.equal(hasEdge(teamEntry!.id, "tag:conventions", "tagged"), true);
      assert.equal(hasEdge(memberEntry!.id, "tag:tacos", "tagged"), true);
      assert.equal(
        find((node) => node.kind === "tag" && node.id === "tag:tacos")?.label,
        "#tacos",
      );

      const knowledgePage = find(
        (node) => node.kind === "knowledge_page" && node.page_id === PAGE_A,
      );
      assert.ok(knowledgePage);
      assert.equal(hasEdge(database!.id, knowledgePage!.id, "contains"), true);

      assert.equal(
        graph.nodes
          .filter((node) => node.kind === "member_entry")
          .every((node) => node.member_id === MEMORY_MEMBER),
        true,
      );
      assert.ok(graph.stats.team_entries >= 2);
      assert.ok(graph.stats.member_entries >= 1);
      assert.ok(graph.stats.superseded_entries >= 1);
      assert.ok(graph.stats.tags >= 2);
      assert.equal(graph.stats.nodes, graph.nodes.length);
      assert.equal(graph.stats.edges, graph.edges.length);
    });
  });

  it("returns a clear unavailable reason when Notion is not configured", async () => {
    await withTeam(TEAM_OFF, async () => {
      const graph = await getNotionKnowledgeGraph();
      assert.equal(graph.ready, false);
      assert.match(String(graph.reason), /Notion app is not enabled|NOTION_API_TOKEN/);
      assert.deepEqual(graph.nodes, []);
      assert.deepEqual(graph.edges, []);
    });
  });
});

describe("Notion workflow steps and chat shortcuts", () => {
  const helpers: WorkflowExecuteHelpers = {
    configString: (step, key) => String(step.config[key] ?? ""),
    isTruthyWhen: (value) => value === "true" || value === "1",
    log: () => {},
  };
  const ctx = { input: {}, steps: {}, previous: null };
  const step = (type: string, config: Record<string, unknown>): WorkflowStep => ({
    id: "step-1",
    name: type,
    type: type as WorkflowStep["type"],
    config,
  });

  it("registers the app workflow steps", () => {
    assert.deepEqual(
      workflowSteps.map((item) => item.type),
      [
        "notion.search",
        "notion.get_page",
        "notion.query_database",
        "notion.create_page",
        "notion.append_content",
        "notion.update_page",
      ],
    );
  });

  it("executes search, read, query, create, append, and update steps for the current team", async () => {
    const searchOut = (await withTeam(TEAM_A, () =>
      executeAppWorkflowStep(step("notion.search", { query: "alpha", limit: "5" }), ctx, helpers),
    )) as Record<string, unknown>;
    assert.equal(searchOut.count, 2);
    assert.equal(searchOut.empty, false);
    assert.equal(searchOut.title, "Alpha Onboarding");
    assert.match(String(searchOut.text), /Alpha Handbook/);

    const pageOut = (await withTeam(TEAM_A, () =>
      executeAppWorkflowStep(step("notion.get_page", { page_id: PAGE_A }), ctx, helpers),
    )) as Record<string, unknown>;
    assert.equal(pageOut.title, "Alpha Onboarding");
    assert.match(String(pageOut.content), /Welcome to team Alpha\./);

    const queryOut = (await withTeam(TEAM_A, () =>
      executeAppWorkflowStep(step("notion.query_database", { limit: "5" }), ctx, helpers),
    )) as Record<string, unknown>;
    assert.equal(queryOut.count, 1);
    assert.equal(queryOut.database_id, DB_A);
    assert.equal(queryOut.title, "Alpha Onboarding");

    const createOut = (await withTeam(TEAM_A, () =>
      executeAppWorkflowStep(
        step("notion.create_page", { title: "Workflow Note", content: "# Captured\n- detail" }),
        ctx,
        helpers,
      ),
    )) as Record<string, unknown>;
    assert.equal(createOut.title, "Workflow Note");
    assert.equal(createOut.blocks_added, 2);
    assert.match(String(createOut.text), /Created Notion page "Workflow Note"/);

    const appendOut = (await withTeam(TEAM_A, () =>
      executeAppWorkflowStep(
        step("notion.append_content", { page_id: PAGE_A, content: "- appended note" }),
        ctx,
        helpers,
      ),
    )) as Record<string, unknown>;
    assert.equal(appendOut.blocks_added, 1);

    const updateOut = (await withTeam(TEAM_A, () =>
      executeAppWorkflowStep(
        step("notion.update_page", { page_id: PAGE_A, title: "Updated", archived: "true" }),
        ctx,
        helpers,
      ),
    )) as Record<string, unknown>;
    assert.equal(updateOut.title, "Updated");
    assert.equal(updateOut.archived, true);
  });

  it("parses Notion page URLs, ids, and search intents", () => {
    assert.equal(
      parseNotionPageId(
        "Summarize https://www.notion.so/team/Alpha-Onboarding-aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa?pvs=4",
      ),
      PAGE_A,
    );
    assert.equal(parseNotionPageId(`fetch notion page ${PAGE_A}`), PAGE_A);
    assert.equal(parseNotionPageId("hello there"), null);

    assert.deepEqual(parseNotionSearchRequest('search Notion for "onboarding checklist"'), {
      query: "onboarding checklist",
      limit: 10,
    });
    assert.deepEqual(parseNotionSearchRequest("find our onboarding docs in notion"), {
      query: "onboarding docs",
      limit: 10,
    });
    assert.deepEqual(parseNotionSearchRequest("what's in our Notion knowledge base?"), {
      limit: 10,
    });
    assert.equal(parseNotionSearchRequest("what's the weather?"), null);
  });
});
