import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { currentTeamId, teamPaths } from "../../../../bot/lib/paths.js";
import {
  isAppEnabled,
  readTeam,
  resolveSecret,
  updateTeamSecrets,
} from "../../../../bot/lib/team-settings.js";
import {
  createNotionDatabase,
  createNotionPage,
  createWorkspaceNotionPage,
  getNotionDatabase,
  getNotionPage,
  hasNotionDestination,
  normalizeNotionId,
  notionPageUrl,
  searchNotion,
} from "./notion.js";

const PROVISION_STATE_FILE = "notion-provision.json";
const RESERVED_PAGE_TITLE = /^(Agent Memory|Team Memory|Team Workspace|Team Knowledge) — /i;

export type NotionProvisionStatus =
  | "not_connected"
  | "pending"
  | "provisioned"
  | "needs_access"
  | "error";

export type NotionProvisionPageRef = {
  id: string;
  url: string;
  title: string;
};

export type NotionProvisionMemberPageRef = NotionProvisionPageRef & {
  member_id: string;
  name: string;
};

export type NotionProvisionState = {
  team_id: string;
  status: NotionProvisionStatus;
  error: string | null;
  hub_page: NotionProvisionPageRef | null;
  database: NotionProvisionPageRef | null;
  team_memory_page: NotionProvisionPageRef | null;
  member_pages: NotionProvisionMemberPageRef[];
  created: string[];
  provisioned_at: string | null;
  updated_at: string;
};

export type NotionWorkspaceSummary = {
  status: NotionProvisionStatus;
  error: string | null;
  hub_page: NotionProvisionPageRef | null;
  database: NotionProvisionPageRef | null;
  provisioned_at: string | null;
};

export type NotionProvisionResult = {
  ok: boolean;
  status: NotionProvisionStatus;
  error: string | null;
  hub_page: NotionProvisionPageRef | null;
  database: NotionProvisionPageRef | null;
  created: string[];
  state: NotionProvisionState | null;
};

class NotionNeedsAccessError extends Error {}

const provisionLocks = new Map<string, Promise<void>>();
const pendingProvisioning = new Set<Promise<void>>();

export function notionTeamWorkspacePageTitle(): string {
  const teamId = currentTeamId();
  const name = readTeam().name || teamId;
  return `Team Workspace — ${name} (${teamId})`;
}

export function notionKnowledgeDatabaseTitle(): string {
  const teamId = currentTeamId();
  const name = readTeam().name || teamId;
  return `Team Knowledge — ${name} (${teamId})`;
}

function statePath(): string {
  return join(teamPaths().runtimeRoot, PROVISION_STATE_FILE);
}

export function getNotionProvisionState(): NotionProvisionState | null {
  const path = statePath();
  if (!existsSync(path)) return null;
  try {
    const raw = JSON.parse(readFileSync(path, "utf8")) as Partial<NotionProvisionState>;
    if (raw.team_id !== currentTeamId()) return null;
    return {
      team_id: raw.team_id,
      status: raw.status ?? "pending",
      error: typeof raw.error === "string" ? raw.error : null,
      hub_page: raw.hub_page ?? null,
      database: raw.database ?? null,
      team_memory_page: raw.team_memory_page ?? null,
      member_pages: Array.isArray(raw.member_pages) ? raw.member_pages : [],
      created: Array.isArray(raw.created) ? raw.created : [],
      provisioned_at: typeof raw.provisioned_at === "string" ? raw.provisioned_at : null,
      updated_at: typeof raw.updated_at === "string" ? raw.updated_at : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function writeProvisionState(state: NotionProvisionState): void {
  const path = statePath();
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, `${JSON.stringify(state, null, 2)}\n`, "utf8");
}

export function updateNotionProvisionState(patch: Partial<NotionProvisionState>): NotionProvisionState {
  const previous = getNotionProvisionState();
  const now = new Date().toISOString();
  const next: NotionProvisionState = {
    team_id: currentTeamId(),
    status: patch.status ?? previous?.status ?? "pending",
    error: patch.error !== undefined ? patch.error : previous?.error ?? null,
    hub_page: patch.hub_page !== undefined ? patch.hub_page : previous?.hub_page ?? null,
    database: patch.database !== undefined ? patch.database : previous?.database ?? null,
    team_memory_page:
      patch.team_memory_page !== undefined
        ? patch.team_memory_page
        : previous?.team_memory_page ?? null,
    member_pages:
      patch.member_pages !== undefined ? patch.member_pages : previous?.member_pages ?? [],
    created: patch.created !== undefined ? patch.created : previous?.created ?? [],
    provisioned_at:
      patch.provisioned_at !== undefined
        ? patch.provisioned_at
        : previous?.provisioned_at ?? null,
    updated_at: now,
  };
  writeProvisionState(next);
  return next;
}

function withProvisionLock<T>(fn: () => Promise<T>): Promise<T> {
  const key = `${currentTeamId()}:notion:workspace`;
  const prev = provisionLocks.get(key) ?? Promise.resolve();
  const run = prev.catch(() => undefined).then(fn);
  const tail = run.then(
    () => undefined,
    () => undefined,
  );
  provisionLocks.set(key, tail);
  return run.finally(() => {
    if (provisionLocks.get(key) === tail) provisionLocks.delete(key);
  });
}

/** Track background provisioning so tests and scripts can wait for it. */
export function trackNotionProvisioning(task: Promise<unknown>): void {
  const tracked = task
    .then(
      () => undefined,
      () => undefined,
    )
    .finally(() => {
      pendingProvisioning.delete(tracked);
    });
  pendingProvisioning.add(tracked);
}

export async function flushNotionProvisioning(): Promise<void> {
  while (pendingProvisioning.size > 0) {
    await Promise.allSettled([...pendingProvisioning]);
  }
}

function hasNotionConnection(secrets?: Record<string, unknown>): boolean {
  if (secrets) return Boolean(secrets.NOTION_API_TOKEN);
  if (!isAppEnabled("notion")) return false;
  return Boolean(resolveSecret("NOTION_API_TOKEN")?.trim());
}

function isNotFoundError(err: unknown): boolean {
  const message = err instanceof Error ? err.message : String(err);
  return /object_not_found|could not find|not found/i.test(message);
}

function normalizedSecretId(key: string): string | null {
  const raw = resolveSecret(key)?.trim();
  if (!raw) return null;
  try {
    return normalizeNotionId(raw);
  } catch {
    return raw;
  }
}

function hubPageIntro(): string {
  const teamId = currentTeamId();
  const teamName = readTeam().name || teamId;
  return [
    `## ${teamName} knowledge workspace`,
    `- Auto-provisioned for team **${teamName}** (${teamId}).`,
    "- Holds the shared knowledge database, the shared Team Memory page, and each member's private Agent Memory page.",
    "- Memory entries are historical data. Never store secrets, API tokens, or passwords here.",
  ].join("\n");
}

function workspaceAccessMessage(providerMessage: string): string {
  return [
    "Notion could not create a workspace page automatically",
    `(${providerMessage}).`,
    "Share any page with this integration in Notion (page ••• menu → Connections → add this integration), then re-run Notion setup.",
  ].join(" ");
}

async function resolveHubPage(created: string[]): Promise<NotionProvisionPageRef | null> {
  const configuredParent = resolveSecret("NOTION_PARENT_PAGE_ID")?.trim();
  if (configuredParent) {
    const id = normalizeNotionId(configuredParent);
    const page = await getNotionPage(id, { maxBlocks: 1 });
    return { id: page.id, url: page.url, title: page.title };
  }

  const cached = getNotionProvisionState()?.hub_page ?? null;
  if (cached?.id) {
    try {
      const page = await getNotionPage(cached.id, { maxBlocks: 1 });
      updateTeamSecrets({ NOTION_PARENT_PAGE_ID: page.id });
      return { id: page.id, url: page.url, title: page.title };
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
      // Cached hub page was removed in Notion; rediscover or recreate it.
    }
  }

  // When only a knowledge database is configured, no workspace hub page is needed.
  if (resolveSecret("NOTION_DATABASE_ID")?.trim()) return null;

  const title = notionTeamWorkspacePageTitle();
  const existingSearch = await searchNotion({ query: title, type: "page", limit: 20 });
  const existing = existingSearch.pages.find((page) => page.title.trim() === title);
  if (existing) {
    updateTeamSecrets({ NOTION_PARENT_PAGE_ID: existing.id });
    return { id: existing.id, url: existing.url, title: existing.title };
  }

  const accessible = await searchNotion({ type: "page", limit: 50 });
  const parentCandidate = accessible.pages.find(
    (page) => !RESERVED_PAGE_TITLE.test(page.title.trim()),
  );
  if (parentCandidate) {
    const page = await createNotionPage({
      title,
      content: hubPageIntro(),
      parentPageId: parentCandidate.id,
    });
    created.push("hub_page");
    updateTeamSecrets({ NOTION_PARENT_PAGE_ID: page.id });
    return { id: page.id, url: page.url, title: page.title || title };
  }

  try {
    const page = await createWorkspaceNotionPage({ title, content: hubPageIntro() });
    created.push("hub_page");
    updateTeamSecrets({ NOTION_PARENT_PAGE_ID: page.id });
    return { id: page.id, url: page.url, title: page.title || title };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (/validation_error|parent|restricted|permission|unauthorized|object_not_found|not found|internal/i.test(message)) {
      throw new NotionNeedsAccessError(workspaceAccessMessage(message));
    }
    throw err;
  }
}

async function resolveKnowledgeDatabase(
  hub: NotionProvisionPageRef | null,
  created: string[],
): Promise<NotionProvisionPageRef> {
  const configuredDatabase = resolveSecret("NOTION_DATABASE_ID")?.trim();
  if (configuredDatabase) {
    const id = normalizeNotionId(configuredDatabase);
    const database = await getNotionDatabase(id);
    return { id: database.id, url: database.url, title: database.title };
  }

  const cached = getNotionProvisionState()?.database ?? null;
  if (cached?.id) {
    try {
      const database = await getNotionDatabase(cached.id);
      updateTeamSecrets({ NOTION_DATABASE_ID: database.id });
      return { id: database.id, url: database.url, title: database.title };
    } catch (err) {
      if (!isNotFoundError(err)) throw err;
    }
  }

  const title = notionKnowledgeDatabaseTitle();
  const search = await searchNotion({ query: title, type: "database", limit: 20 });
  const existing = search.databases.find((database) => database.title.trim() === title);
  if (existing) {
    updateTeamSecrets({ NOTION_DATABASE_ID: existing.id });
    return { id: existing.id, url: existing.url, title: existing.title };
  }

  if (!hub) {
    throw new Error("Could not resolve a Notion parent page for the knowledge database.");
  }
  const database = await createNotionDatabase({
    parentPageId: hub.id,
    title,
  });
  created.push("knowledge_database");
  updateTeamSecrets({ NOTION_DATABASE_ID: database.id });
  return { id: database.id, url: database.url, title: database.title };
}

/**
 * Ensure the team has a Notion workspace destination: a hub page (when a parent
 * page is configured or must be created) and a knowledge database. Persists any
 * auto-created ids into team secrets so no manual copy/paste is required.
 * Idempotent; never throws for Notion API failures (records the error state).
 */
export function ensureNotionWorkspaceProvisioned(): Promise<NotionProvisionResult> {
  if (!hasNotionConnection()) {
    return Promise.resolve({
      ok: false,
      status: "not_connected",
      error: "Notion is not connected for this team.",
      hub_page: null,
      database: null,
      created: [],
      state: getNotionProvisionState(),
    });
  }
  return withProvisionLock(async () => {
    const created: string[] = [];
    let hub: NotionProvisionPageRef | null = null;
    let database: NotionProvisionPageRef | null = null;
    try {
      hub = await resolveHubPage(created);
      database = await resolveKnowledgeDatabase(hub, created);
      const now = new Date().toISOString();
      const previous = getNotionProvisionState();
      const state = updateNotionProvisionState({
        status: "provisioned",
        error: null,
        hub_page: hub,
        database,
        team_memory_page: previous?.team_memory_page ?? null,
        member_pages: previous?.member_pages ?? [],
        created,
        provisioned_at: now,
      });
      return {
        ok: true,
        status: "provisioned",
        error: null,
        hub_page: hub,
        database,
        created,
        state,
      };
    } catch (err) {
      const rawMessage = err instanceof Error ? err.message : String(err);
      const status: NotionProvisionStatus =
        err instanceof NotionNeedsAccessError ? "needs_access" : "error";
      const error = rawMessage;
      const previous = getNotionProvisionState();
      const state = updateNotionProvisionState({
        status,
        error,
        hub_page: hub ?? previous?.hub_page ?? null,
        database: database ?? previous?.database ?? null,
        team_memory_page: previous?.team_memory_page ?? null,
        member_pages: previous?.member_pages ?? [],
        created,
        provisioned_at: previous?.provisioned_at ?? null,
      });
      return {
        ok: false,
        status,
        error,
        hub_page: state.hub_page,
        database: state.database,
        created,
        state,
      };
    }
  });
}

/**
 * Ensure new pages have a destination before creating one. No-op when the team
 * already configured NOTION_DATABASE_ID or NOTION_PARENT_PAGE_ID.
 */
export async function ensureNotionDestination(): Promise<void> {
  if (hasNotionDestination()) return;
  const result = await ensureNotionWorkspaceProvisioned();
  if (!hasNotionDestination()) {
    throw new Error(
      result.error ||
        "Notion workspace auto-provisioning could not find or create a destination page.",
    );
  }
}

/** Best-effort workspace status for UI rendering. */
export function getNotionWorkspaceSummary(
  secrets?: Record<string, unknown>,
): NotionWorkspaceSummary {
  if (!hasNotionConnection(secrets)) {
    return {
      status: "not_connected",
      error: null,
      hub_page: null,
      database: null,
      provisioned_at: null,
    };
  }
  const state = getNotionProvisionState();
  const configuredParent = normalizedSecretId("NOTION_PARENT_PAGE_ID");
  const configuredDatabase = normalizedSecretId("NOTION_DATABASE_ID");
  const hubFallback = configuredParent
    ? {
        id: configuredParent,
        url: notionPageUrl(configuredParent),
        title: notionTeamWorkspacePageTitle(),
      }
    : null;
  const databaseFallback = configuredDatabase
    ? {
        id: configuredDatabase,
        url: notionPageUrl(configuredDatabase),
        title: notionKnowledgeDatabaseTitle(),
      }
    : null;
  if (state) {
    return {
      status: state.status,
      error: state.error,
      hub_page: state.hub_page ?? hubFallback,
      database: state.database ?? databaseFallback,
      provisioned_at: state.provisioned_at,
    };
  }
  if (configuredParent || configuredDatabase) {
    return {
      status: "provisioned",
      error: null,
      hub_page: hubFallback,
      database: databaseFallback,
      provisioned_at: null,
    };
  }
  return {
    status: "pending",
    error: null,
    hub_page: null,
    database: null,
    provisioned_at: null,
  };
}
