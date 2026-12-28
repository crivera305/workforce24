import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { randomBytes } from "node:crypto";
import { DEFAULT_APP_IDS, DEFAULT_CREDITS, workspacesDir } from "./config.js";
import type { CustomAgentDef } from "./catalog.js";
import { defaultWorkspaceBilling, type WorkspaceBilling } from "./pricing.js";
import { readEncryptedJsonFile, writeEncryptedJsonFile } from "../../teams-app/bot/lib/data-crypto.js";

/** Agents is the product; pricing tiers and billing live under WorkspaceMeta.billing. */
export type WorkspacePlan = "agents";

export type WorkspaceAutomation = {
  id: string;
  name: string;
  agent: string;
  /** Display label from the Agents UI schedule options (e.g. "Every weekday at 9:00"). */
  schedule: string;
  prompt: string;
  enabled: boolean;
  last_run: string | null;
  next_run_at: string | null;
  trigger: "recurring" | "event";
  event?: string;
  /** Dedicated member chat used to execute this automation. */
  chat_id: string | null;
  created_at: string;
};

export type WorkspaceActivity = {
  id: string;
  text: string;
  at: string;
};

export type WorkspaceMeta = {
  version: 1;
  agent_overrides: Record<string, AgentOverride>;
  id: string;
  owner_user_id: string;
  owner_username: string;
  name: string;
  plan: WorkspacePlan;
  credits: number;
  onboarded: boolean;
  billing_cycle_start: string;
  /** Agent role id → hired. */
  agents: string[];
  /** Connected app id → boolean. */
  apps: Record<string, boolean>;
  /** Agent role id → connected apps the agent is allowed to use. */
  agent_apps: Record<string, string[]>;
  /** Agent role id → Teams member chat id. */
  chats: Record<string, string>;
  /** Custom (user-created) agents keyed by agent id. */
  custom_agents: Record<string, CustomAgentDef>;
  automations: WorkspaceAutomation[];
  activity: WorkspaceActivity[];
  /** Plan tier, subscription state, and payment history. */
  billing: WorkspaceBilling;
  created_at: string;
  updated_at: string;
};

export function newId(prefix: string): string {
  return `${prefix}-${randomBytes(5).toString("hex")}`;
}

export function newWorkspaceId(): string {
  return `ags-${randomBytes(5).toString("hex")}`;
}

export function defaultAppsMap(): Record<string, boolean> {
  const map: Record<string, boolean> = {};
  for (const id of DEFAULT_APP_IDS) map[id] = true;
  return map;
}

function workspacePath(wsId: string): string {
  return join(workspacesDir, `${wsId}.json`);
}

function ensureDir(): void {
  if (!existsSync(workspacesDir)) {
    mkdirSync(workspacesDir, { recursive: true, mode: 0o700 });
  }
}

export function readWorkspace(wsId: string): WorkspaceMeta | null {
  if (!wsId || !/^ags-[a-z0-9]+$/.test(wsId)) return null;
  const path = workspacePath(wsId);
  if (!existsSync(path)) return null;
  try {
    const meta = readEncryptedJsonFile<WorkspaceMeta>(path);
    // Forward-compatible defaults for workspaces saved by older builds.
    if (!meta.custom_agents || typeof meta.custom_agents !== "object") meta.custom_agents = {};
    if (!meta.agent_apps || typeof meta.agent_apps !== "object") meta.agent_apps = {};
    if (!meta.agent_overrides || typeof meta.agent_overrides !== "object") meta.agent_overrides = {};
    // Older builds stored "starter"/"teams" plan values; Agents only has the Agents plan.
    if (meta.plan !== "agents") meta.plan = "agents";
    meta.billing = {
      ...defaultWorkspaceBilling(),
      ...(meta.billing && typeof meta.billing === "object" ? meta.billing : {}),
    };
    if (!Array.isArray(meta.billing.payments)) meta.billing.payments = [];
    if (!Number.isFinite(Number(meta.billing.topup_credits))) meta.billing.topup_credits = 0;
    meta.billing.topup_credits = Math.max(0, Math.floor(Number(meta.billing.topup_credits) || 0));
    return meta;
  } catch {
    return null;
  }
}

/** Owner-level overrides applied on top of catalog templates (name/instructions/tone). */
export type AgentOverride = {
  name?: string;
  desc?: string;
  instructions?: string;
  tone?: string;
  category?: string;
  skills?: string[];
  prompts?: string[];
};

export function writeWorkspace(meta: WorkspaceMeta): WorkspaceMeta {
  ensureDir();
  meta.updated_at = new Date().toISOString();
  writeEncryptedJsonFile(workspacePath(meta.id), meta, 0o600);
  return meta;
}

export function listWorkspaceIds(): string[] {
  if (!existsSync(workspacesDir)) return [];
  return readdirSync(workspacesDir)
    .filter((name) => /^ags-[a-z0-9]+\.json$/.test(name))
    .map((name) => name.replace(/\.json$/, ""))
    .sort();
}

export function listWorkspaces(): WorkspaceMeta[] {
  const out: WorkspaceMeta[] = [];
  for (const id of listWorkspaceIds()) {
    const meta = readWorkspace(id);
    if (meta) out.push(meta);
  }
  return out;
}

export function findWorkspaceForUser(userId: string): WorkspaceMeta | null {
  const matches = listWorkspaces().filter((ws) => ws.owner_user_id === userId);
  if (!matches.length) return null;
  matches.sort((a, b) => b.created_at.localeCompare(a.created_at));
  return matches[0]!;
}

export function pushActivity(meta: WorkspaceMeta, text: string): void {
  const cleaned = String(text || "").trim();
  if (!cleaned) return;
  meta.activity.unshift({ id: newId("act"), text: cleaned, at: new Date().toISOString() });
  if (meta.activity.length > 40) meta.activity.length = 40;
}

export function createInitialMeta(input: {
  id: string;
  ownerUserId: string;
  ownerUsername: string;
  name: string;
}): WorkspaceMeta {
  const now = new Date().toISOString();
  return {
    version: 1,
    id: input.id,
    owner_user_id: input.ownerUserId,
    owner_username: input.ownerUsername,
    name: input.name.trim() || "My workspace",
    plan: "agents",
    credits: DEFAULT_CREDITS,
    onboarded: false,
    billing_cycle_start: now,
    agents: [],
    apps: defaultAppsMap(),
    agent_apps: {},
    chats: {},
    custom_agents: {},
    agent_overrides: {},
    automations: [],
    activity: [],
    billing: defaultWorkspaceBilling(),
    created_at: now,
    updated_at: now,
  };
}
