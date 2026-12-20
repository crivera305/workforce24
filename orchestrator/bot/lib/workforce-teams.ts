import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { listMembers, listWorkflows } from "./org.js";
import { readOrganization } from "./team-settings.js";
import { listTeamIds, stateRoot, teamExists, withTeam } from "./paths.js";
import { readYamlFile, writeYamlFile } from "./yaml.js";

export type WorkforceTeamKind = "local" | "remote";

export type WorkforceTeam = {
  id: string;
  name: string;
  description?: string;
  kind: WorkforceTeamKind;
  team_id?: string;
  url?: string;
  bearer_token?: string;
  created_at: string;
  updated_at: string;
};

export type WorkforceTeamPublic = Omit<WorkforceTeam, "bearer_token"> & {
  has_token: boolean;
};

export type WorkforceTeamHealth = {
  ok: boolean;
  status: "online" | "offline";
  latency_ms: number;
  members?: number;
  workflows?: number;
  error?: string;
};

type TeamsStore = {
  teams: WorkforceTeam[];
};

const TEAMS_FILE = join(stateRoot, "workforce", "teams.yaml");

function normalizeRemoteUrl(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!trimmed) throw new Error("Remote Team URL is required.");
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Remote Team URL must be a valid http:// or https:// URL.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("Remote Team URL must use http:// or https://.");
  }
  return parsed.toString().replace(/\/+$/, "");
}

function readStore(): TeamsStore {
  if (!existsSync(TEAMS_FILE)) {
    // Auto-seed existing local organizations on first access so Workforce is immediately useful.
    const now = new Date().toISOString();
    const seeded: WorkforceTeam[] = [];
    for (const orgId of listTeamIds()) {
      try {
        const org = withTeam(orgId, () => readOrganization());
        seeded.push({
          id: `local-${orgId}`,
          name: org.name || orgId,
          description: org.description || "",
          kind: "local",
          team_id: orgId,
          created_at: now,
          updated_at: now,
        });
      } catch {
        // skip unreadable orgs
      }
    }
    const store: TeamsStore = { teams: seeded };
    writeYamlFile(TEAMS_FILE, store);
    return store;
  }
  const raw = readYamlFile<{ teams?: Array<Record<string, unknown>> }>(TEAMS_FILE);
  const teams = (Array.isArray(raw?.teams) ? raw.teams : []).map((row) => {
    // Migrate legacy `org_id` → `team_id` (directory was renamed orgs/ → team/).
    const legacyOrgId = typeof row.org_id === "string" ? row.org_id : undefined;
    const teamId =
      typeof row.team_id === "string" && row.team_id.trim()
        ? row.team_id
        : legacyOrgId;
    const { org_id: _legacy, ...rest } = row;
    return {
      ...(rest as unknown as WorkforceTeam),
      ...(teamId ? { team_id: teamId } : {}),
    };
  });
  return { teams };
}

function writeStore(store: TeamsStore): void {
  writeYamlFile(TEAMS_FILE, store);
}

export function toPublicTeam(team: WorkforceTeam): WorkforceTeamPublic {
  const { bearer_token, ...rest } = team;
  return {
    ...rest,
    has_token: Boolean(bearer_token && bearer_token.trim().length > 0),
  };
}

export function listWorkforceTeams(): WorkforceTeam[] {
  return readStore().teams;
}

export function getWorkforceTeam(id: string): WorkforceTeam | null {
  return readStore().teams.find((t) => t.id === id) ?? null;
}

export function createWorkforceTeam(input: {
  name?: string;
  description?: string;
  kind: WorkforceTeamKind;
  team_id?: string;
  url?: string;
  bearer_token?: string;
}): WorkforceTeam {
  const store = readStore();
  const kind: WorkforceTeamKind = input.kind === "remote" ? "remote" : "local";
  const now = new Date().toISOString();

  let name = (input.name || "").trim();
  const description = (input.description || "").trim();
  let team_id: string | undefined;
  let url: string | undefined;
  let bearer_token: string | undefined;

  if (kind === "local") {
    team_id = (input.team_id || "").trim();
    if (!team_id || !teamExists(team_id)) {
      throw new Error(`Local team "${team_id || "(empty)"}" does not exist.`);
    }
    if (store.teams.some((t) => t.kind === "local" && t.team_id === team_id)) {
      throw new Error(`Local team "${team_id}" is already connected.`);
    }
    if (!name) {
      const org = withTeam(team_id, () => readOrganization());
      name = org.name || team_id;
    }
  } else {
    url = normalizeRemoteUrl(input.url || "");
    if (!name) {
      name = new URL(url).host;
    }
    if (input.bearer_token?.trim()) {
      bearer_token = input.bearer_token.trim();
    }
  }

  const team: WorkforceTeam = {
    id: randomUUID(),
    name,
    ...(description ? { description } : {}),
    kind,
    ...(team_id ? { team_id } : {}),
    ...(url ? { url } : {}),
    ...(bearer_token ? { bearer_token } : {}),
    created_at: now,
    updated_at: now,
  };

  store.teams.push(team);
  writeStore(store);
  return team;
}

export function updateWorkforceTeam(
  id: string,
  patch: {
    name?: string;
    description?: string;
    url?: string;
    bearer_token?: string;
  },
): WorkforceTeam {
  const store = readStore();
  const idx = store.teams.findIndex((t) => t.id === id);
  if (idx === -1) throw new Error(`Connected team "${id}" not found.`);
  const existing = store.teams[idx];

  const updated: WorkforceTeam = {
    ...existing,
    name: patch.name !== undefined ? patch.name.trim() || existing.name : existing.name,
    description:
      patch.description !== undefined ? patch.description.trim() : existing.description,
    updated_at: new Date().toISOString(),
  };

  if (existing.kind === "remote") {
    if (patch.url !== undefined) {
      updated.url = normalizeRemoteUrl(patch.url);
    }
    if (patch.bearer_token !== undefined) {
      const trimmed = patch.bearer_token.trim();
      if (trimmed) updated.bearer_token = trimmed;
      else delete updated.bearer_token;
    }
  }

  store.teams[idx] = updated;
  writeStore(store);
  return updated;
}

export function deleteWorkforceTeam(id: string): boolean {
  const store = readStore();
  const before = store.teams.length;
  store.teams = store.teams.filter((t) => t.id !== id);
  if (store.teams.length === before) return false;
  writeStore(store);
  return true;
}

export async function checkWorkforceTeamHealth(
  team: WorkforceTeam,
): Promise<WorkforceTeamHealth> {
  const started = Date.now();
  if (team.kind === "local") {
    if (!team.team_id || !teamExists(team.team_id)) {
      return {
        ok: false,
        status: "offline",
        latency_ms: Date.now() - started,
        error: `Local team "${team.team_id || ""}" not found.`,
      };
    }
    try {
      const summary = withTeam(team.team_id, () => ({
        members: listMembers().length,
        workflows: listWorkflows().length,
      }));
      return {
        ok: true,
        status: "online",
        latency_ms: Date.now() - started,
        members: summary.members,
        workflows: summary.workflows,
      };
    } catch (err) {
      return {
        ok: false,
        status: "offline",
        latency_ms: Date.now() - started,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }

  // Remote Team health check
  const target = `${(team.url || "").replace(/\/+$/, "")}/api/health`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const headers: Record<string, string> = { accept: "application/json" };
    if (team.bearer_token) {
      headers.authorization = `Bearer ${team.bearer_token}`;
    }
    const res = await fetch(target, { method: "GET", headers, signal: controller.signal });
    const latency_ms = Date.now() - started;
    if (!res.ok) {
      return {
        ok: false,
        status: "offline",
        latency_ms,
        error: `HTTP ${res.status}`,
      };
    }
    return {
      ok: true,
      status: "online",
      latency_ms,
    };
  } catch (err) {
    return {
      ok: false,
      status: "offline",
      latency_ms: Date.now() - started,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}
