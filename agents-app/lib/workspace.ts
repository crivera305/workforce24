import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  CHAT_PROVIDER_PRIORITY,
  DEFAULT_CREDITS,
  PLATFORM_CHAT_PROVIDER,
} from "./config.js";
import {
  chargeCreditsInMeta,
  effectiveEntitlements,
  ensureBilling,
  maxAgentsForWorkspace,
  reconcileCreditsIfDue,
} from "./billing.js";
import {
  CUSTOM_AGENT_TONES,
  customAgentToRole,
  defaultBrainEntries,
  defaultToneForCategory,
  getRosterRole,
  initialsFor,
  listApps,
  listRoster,
  resolveAgentRole,
  resolveScheduleSpec,
  nextRunAtForLabel,
  starterPromptForRole,
  appAssignmentFor,
  type CustomAgentDef,
  type RosterRole,
} from "./catalog.js";
import {
  createInitialMeta,
  listWorkspaces,
  newId,
  pushActivity,
  readWorkspace,
  writeWorkspace,
  type AgentOverride,
  type WorkspaceAutomation,
  type WorkspaceMeta,
} from "./store.js";
import { normalizeMemberCategory } from "../../teams-app/bot/lib/member-categories.js";
import {
  DEFAULT_TEAM_ID,
  listTeamIds,
  teamExists,
  teamPaths,
  withTeam,
} from "../../teams-app/bot/lib/paths.js";
import {
  createTeam,
  readTeam,
  readTeamSecrets,
  listConfiguredEnabledProviders,
  updateTeam,
  updateTeamSecrets,
} from "../../teams-app/bot/lib/team-settings.js";
import {
  assignMemberApp,
  unassignMemberApp,
} from "../../teams-app/bot/lib/team/assignments.js";
import { readMember, updateMember } from "../../teams-app/bot/lib/team/members.js";
import {
  createMember,
  deleteMember,
  memberExists,
} from "../../teams-app/bot/lib/team.js";
import { defaultModelForProvider, LOCAL_SPLASH_STATIC_MODELS } from "../../teams-app/bot/lib/models.js";
import { getProviderDefinition, type ModelProvider } from "../../teams-app/bot/lib/providers.js";
import { listApps as listTeamApps, resolveAppDir } from "../../teams-app/bot/lib/team/catalog.js";
import { saveMemory } from "../../teams-app/bot/lib/memory.js";
import { marketplaceMembersRoot } from "../../teams-app/bot/lib/paths.js";
import { readYamlFile, writeTextFile, writeYamlFile } from "../../teams-app/bot/lib/yaml.js";
import { ApiError, badRequest, notFound, paymentRequired } from "./http.js";

export function platformTeamId(): string | null {
  const explicit = process.env.AGENTS_PLATFORM_TEAM?.trim();
  if (explicit && teamExists(explicit)) return explicit;
  if (teamExists(DEFAULT_TEAM_ID)) return DEFAULT_TEAM_ID;
  const first = listTeamIds()[0];
  return first && teamExists(first) ? first : null;
}

export type ChatProviderSelection = { provider: ModelProvider; model: string };

type PlatformProviderSnapshot = {
  teamId: string;
  settings: ReturnType<typeof readTeam>["settings"];
  secrets: Record<string, string>;
};

const PROVIDER_SECRET_KEYS = [
  "DEEPSEEK_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "CURSOR_API_KEY",
  "LOCAL_API_KEY",
] as const;

const PROVIDER_BASE_URL_SECTIONS = ["openai", "anthropic", "deepseek", "local"] as const;

/** Read the platform team's provider configuration + encrypted provider keys. */
function readPlatformProviderSnapshot(): PlatformProviderSnapshot | null {
  const baseId = platformTeamId();
  if (!baseId) return null;
  try {
    return withTeam(baseId, () => {
      const team = readTeam();
      const teamSecrets = readTeamSecrets();
      const secrets: Record<string, string> = {};
      for (const key of PROVIDER_SECRET_KEYS) {
        // Same precedence Teams uses in resolveSecret(): team secrets file first,
        // then process env (`.env.local` supplies both containers via env_file).
        const fromTeam = typeof teamSecrets[key] === "string" ? teamSecrets[key]!.trim() : "";
        const value = fromTeam || process.env[key]?.trim() || "";
        if (value) secrets[key] = value;
      }
      return { teamId: baseId, settings: team.settings, secrets };
    });
  } catch {
    return null;
  }
}

/** Pick the platform-managed chat provider/model used by every Agents workspace. */
export function pickChatProvider(): ChatProviderSelection {
  const baseId = platformTeamId();
  let configured: ModelProvider[] = [];
  if (baseId) {
    try {
      withTeam(baseId, () => {
        configured = listConfiguredEnabledProviders();
      });
    } catch {
      configured = [];
    }
  }
  // Prefer providers backed by real credentials; `local` is reported as
  // "configured" whenever a base URL exists, so only pick it as a last resort.
  const secretBacked = CHAT_PROVIDER_PRIORITY.filter(
    (id) => id !== "local" && configured.includes(id),
  );
  const preferred = getProviderDefinition(PLATFORM_CHAT_PROVIDER)?.id;
  const provider: ModelProvider =
    (preferred && secretBacked.includes(preferred) ? preferred : undefined) ??
    secretBacked[0] ??
    (configured.includes("local") ? "local" : CHAT_PROVIDER_PRIORITY[0]!);
  let model = getProviderDefinition(provider)?.defaultModel || "";
  if (!model) {
    if (provider === "local") {
      model =
        (baseId
          ? withTeam(baseId, () => {
              try {
                return readTeam().settings?.local?.default_model || "";
              } catch {
                return "";
              }
            })
          : "") || LOCAL_SPLASH_STATIC_MODELS[0]?.id || "auto";
    } else {
      model = "auto";
    }
  }
  return { provider, model };
}

export function ensureWorkspaceTeam(meta: Pick<WorkspaceMeta, "id" | "name">): void {
  if (teamExists(meta.id)) return;
  createTeam({ id: meta.id, name: meta.name });
  configureWorkspaceTeam(meta.id, meta.name);
}

/**
 * Copy the platform team's provider credentials + routing settings into a
 * workspace team so agents run on the platform-funded provider (DeepSeek by
 * default) without workspace owners configuring keys.
 */
function applyPlatformProviderToTeam(wsId: string): ChatProviderSelection {
  const selection = pickChatProvider();
  const snapshot = readPlatformProviderSnapshot();
  if (!snapshot || snapshot.teamId === wsId) return selection;

  withTeam(wsId, () => {
    const existingSecrets = readTeamSecrets();
    const secretPatch: Record<string, string> = {};
    for (const [key, value] of Object.entries(snapshot.secrets)) {
      if (existingSecrets[key] !== value) secretPatch[key] = value;
    }
    if (Object.keys(secretPatch).length) updateTeamSecrets(secretPatch as never);

    const settings = readTeam().settings;
    const settingsPatch: Record<string, unknown> = {};
    let changed = false;

    if (settings?.default_provider !== selection.provider) {
      settingsPatch.default_provider = selection.provider;
      changed = true;
    }
    const enabled = settings?.enabled_providers ?? [];
    if (!enabled.includes(selection.provider)) {
      settingsPatch.enabled_providers = [...enabled, selection.provider];
      changed = true;
    }
    const priority = settings?.provider_priority ?? [];
    if (priority[0] !== selection.provider) {
      settingsPatch.provider_priority = [
        selection.provider,
        ...priority.filter((id) => id !== selection.provider),
      ];
      changed = true;
    }
    const baseRuntime = snapshot.settings?.providers?.[selection.provider];
    const desiredRuntime = {
      ...(baseRuntime ?? {}),
      api_enabled: true,
      harness_enabled: true,
    };
    if (
      JSON.stringify(settings?.providers?.[selection.provider] ?? {}) !==
      JSON.stringify(desiredRuntime)
    ) {
      settingsPatch.providers = { [selection.provider]: desiredRuntime };
      changed = true;
    }
    for (const key of PROVIDER_BASE_URL_SECTIONS) {
      const baseSection = snapshot.settings?.[key];
      if (!baseSection) continue;
      if (JSON.stringify(settings?.[key] ?? null) !== JSON.stringify(baseSection)) {
        settingsPatch[key] = baseSection;
        changed = true;
      }
    }
    if (changed) updateTeam({ settings: settingsPatch as never });
  });

  return selection;
}

function setMemberChatProviderSync(agentId: string, selection: ChatProviderSelection): void {
  const memberPath = join(teamPaths().membersRoot, agentId, "member.yaml");
  if (!existsSync(memberPath)) return;
  const member = readYamlFile<Record<string, unknown>>(memberPath);
  if (member.provider === selection.provider && member.model === selection.model) return;
  member.provider = selection.provider;
  member.model = selection.model;
  writeYamlFile(memberPath, member);
}

/**
 * Ensure a workspace team exists and is wired to the platform-managed provider
 * (encrypted key copy, enabled/default provider settings, and agent provider
 * pointers). Safe to call on every request.
 */
export function syncWorkspacePlatformProvider(
  meta: Pick<WorkspaceMeta, "id" | "name"> & Partial<Pick<WorkspaceMeta, "agents">>,
): ChatProviderSelection {
  ensureWorkspaceTeam(meta);
  const selection = applyPlatformProviderToTeam(meta.id);
  for (const agentId of meta.agents ?? []) {
    try {
      withTeam(meta.id, () => setMemberChatProviderSync(agentId, selection));
    } catch {
      // A malformed or removed member id should not break workspace loading.
    }
  }
  return selection;
}

/** Pick the platform-managed chat provider for a workspace team. */
export function pickWorkspaceChatProvider(
  meta: Pick<WorkspaceMeta, "id" | "name"> & Partial<Pick<WorkspaceMeta, "agents">>,
): ChatProviderSelection {
  try {
    return syncWorkspacePlatformProvider(meta);
  } catch {
    return pickChatProvider();
  }
}

/** Enable catalog packages and wire the platform provider for a new workspace team. */
export function configureWorkspaceTeam(wsId: string, name: string): void {
  const rosterIds = listRoster().map((role) => role.id);
  const appIds = listApps().map((app) => app.id);
  withTeam(wsId, () => {
    updateTeam({
      name,
      settings: {
        installed_members: rosterIds,
        installed_apps: appIds,
        installed_workflows: [],
      },
    });
  });
  applyPlatformProviderToTeam(wsId);
}

export function syncTeamApps(meta: WorkspaceMeta): void {
  ensureWorkspaceTeam(meta);
  const enabled = Object.entries(meta.apps)
    .filter(([, connected]) => connected === true)
    .map(([appId]) => appId);
  const catalogIds = listApps().map((app) => app.id);
  withTeam(meta.id, () => {
    updateTeam({
      settings: {
        enabled_apps: enabled,
        installed_apps: catalogIds,
        installed_members: [
          ...listRoster().map((role) => role.id),
          ...Object.keys(meta.custom_agents ?? {}),
        ],
      },
    });
  });
}

/**
 * Resolve an agent's display definition: custom agents first, then catalog
 * templates with any workspace-level overrides applied.
 */
export function agentRoleFor(meta: WorkspaceMeta, roleId: string): RosterRole | null {
  const custom = meta.custom_agents?.[roleId];
  if (custom) return customAgentToRole(custom);
  const base = resolveAgentRole(roleId);
  if (!base) return null;
  const o = meta.agent_overrides?.[roleId];
  if (!o) return base;
  return {
    ...base,
    name: o.name?.trim() || base.name,
    desc: o.desc?.trim() || base.desc,
    category: o.category?.trim() || base.category,
    tone: o.tone?.trim() || base.tone,
    instructions: o.instructions?.trim() || base.instructions,
    skills: Array.isArray(o.skills) && o.skills.length ? o.skills : base.skills,
    prompts: Array.isArray(o.prompts) && o.prompts.length ? o.prompts : base.prompts,
  };
}

export function agentNameFor(meta: WorkspaceMeta, roleId: string): string {
  return agentRoleFor(meta, roleId)?.name ?? roleId;
}

/**
 * Serialize agent-limit-sensitive mutations per workspace so concurrent
 * requests cannot both pass the limit check and exceed the plan's agent limit.
 */
const workspaceLocks = new Map<string, Promise<unknown>>();

function withWorkspaceLock<T>(wsId: string, task: () => Promise<T> | T): Promise<T> {
  const prev = workspaceLocks.get(wsId) ?? Promise.resolve();
  const next = prev.catch(() => undefined).then(task);
  workspaceLocks.set(wsId, next);
  void next.finally(() => {
    if (workspaceLocks.get(wsId) === next) workspaceLocks.delete(wsId);
  }).catch(() => undefined);
  return next;
}

/**
 * Trim a workspace created by an older build (for example while Teams upgrades
 * were still offered) back to the effective plan limit. Keeps the first
 * allowed agents and cleans up metadata + team members for any extras.
 * Workspaces that have had a paid subscription keep their agents if a plan
 * lapses; they just cannot hire past the limit until they renew.
 */
export function pruneAgentsOverLimit(meta: WorkspaceMeta): WorkspaceMeta {
  const maxAgents = maxAgentsForWorkspace(meta);
  const seen = new Set<string>();
  const unique = meta.agents.filter((id) => {
    if (!id || seen.has(id)) return false;
    seen.add(id);
    return true;
  });
  if (unique.length <= maxAgents && unique.length === meta.agents.length) return meta;
  if (ensureBilling(meta).subscription_id) return meta;

  const kept = unique.slice(0, maxAgents);
  const removed = unique.slice(maxAgents);
  meta.agents = kept;
  if (!removed.length) return writeWorkspace(meta);

  const removedSet = new Set(removed);
  const removedNames = removed.map((id) => agentNameFor(meta, id));
  meta.automations = (meta.automations ?? []).filter((a) => !removedSet.has(a.agent));
  ensureWorkspaceTeam(meta);
  for (const id of removed) {
    delete meta.agent_apps[id];
    delete meta.chats[id];
    delete meta.custom_agents?.[id];
    delete meta.agent_overrides?.[id];
    try {
      withTeam(meta.id, () => {
        if (memberExists(id)) deleteMember(id, { purgeWorkspace: true });
      });
    } catch (err) {
      console.warn(
        `[agents] could not remove over-limit member ${id}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  pushActivity(meta, `Removed ${removedNames.join(", ")} over the ${maxAgents}-agent limit`);
  return writeWorkspace(meta);
}

/** Repair every stored workspace that exceeds its plan's agent limit. */
export function repairOverLimitWorkspaces(): string[] {
  const repaired: string[] = [];
  for (const meta of listWorkspaces()) {
    const limit = maxAgentsForWorkspace(meta);
    if (meta.agents.length <= limit) continue;
    const beforeCount = meta.agents.length;
    const result = pruneAgentsOverLimit(meta);
    if (result.agents.length < beforeCount) repaired.push(meta.id);
  }
  return repaired;
}

export type CustomAgentInput = {
  name?: string;
  category?: string;
  description?: string;
  desc?: string;
  instructions?: string;
  tone?: string;
  apps?: string[];
  skills?: string[] | string;
  prompts?: string[];
  provider?: string;
  model?: string;
};

const CUSTOM_AGENT_DEFAULT_PROMPTS = ["Give me a quick status update", "What should we focus on next?"];
const CUSTOM_AGENT_NAME_MAX = 60;
const CUSTOM_AGENT_DESC_MAX = 400;
const CUSTOM_AGENT_INSTRUCTIONS_MAX = 8000;

function parseTagList(value: unknown, max = 8): string[] {
  const raw = Array.isArray(value)
    ? value.map(String)
    : typeof value === "string"
      ? value.split(",")
      : [];
  const out: string[] = [];
  for (const item of raw) {
    const clean = item.trim().slice(0, 40);
    if (clean && !out.includes(clean)) out.push(clean);
    if (out.length >= max) break;
  }
  return out;
}

function memberInstructionsFile(name: string, instructions: string): string {
  return `# ${name}\n\n${instructions.trim()}\n`;
}

function slugifyAgentName(name: string): string {
  return (
    name
      .toLowerCase()
      .normalize("NFKD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 36)
      .replace(/-+$/g, "") || "agent"
  );
}

function uniqueCustomAgentId(meta: WorkspaceMeta, name: string): string {
  const base = `custom-${slugifyAgentName(name)}`;
  const taken = (id: string): boolean =>
    Boolean(getRosterRole(id)) ||
    meta.agents.includes(id) ||
    Boolean(meta.custom_agents?.[id]) ||
    withTeam(meta.id, () => memberExists(id));
  let candidate = base;
  let n = 2;
  while (taken(candidate)) {
    candidate = `${base}-${n}`;
    n += 1;
  }
  return candidate;
}

function sanitizeCustomAgentInput(input: CustomAgentInput): {
  name: string;
  category: string;
  desc: string;
  instructions: string;
  tone: string;
  skills: string[];
  prompts: string[];
} {
  const name = String(input.name ?? "").trim().slice(0, CUSTOM_AGENT_NAME_MAX);
  if (!name) throw badRequest("Give your agent a name.", "name_required");
  const category = normalizeMemberCategory(input.category, "Operations");
  const rawDesc = String(input.description ?? input.desc ?? "").trim();
  const desc = (rawDesc || `${name} is a custom ${category.toLowerCase()} agent.`).slice(
    0,
    CUSTOM_AGENT_DESC_MAX,
  );
  const rawInstructions = String(input.instructions ?? "").trim().slice(0, CUSTOM_AGENT_INSTRUCTIONS_MAX);
  const instructions =
    rawInstructions ||
    `You are ${name}. ${desc}\n\nRead the shared Brain for company context before you reply. Draft first and ask before anything irreversible.`;
  const toneRaw = String(input.tone ?? "").trim();
  const tone = (CUSTOM_AGENT_TONES as readonly string[]).includes(toneRaw)
    ? toneRaw
    : defaultToneForCategory(category);
  const skills = parseTagList(input.skills, 6);
  const prompts = parseTagList(input.prompts, 4);
  return {
    name,
    category,
    desc,
    instructions,
    tone,
    skills,
    prompts: prompts.length ? prompts : [...CUSTOM_AGENT_DEFAULT_PROMPTS],
  };
}

function requestedAgentApps(meta: WorkspaceMeta, apps: unknown): string[] {
  const catalogIds = new Set(listApps().map((a) => a.id));
  const wanted = Array.isArray(apps)
    ? apps.map(String)
    : Object.keys(meta.apps).filter((appId) => meta.apps[appId] === true);
  return [
    ...new Set(wanted.filter((appId) => meta.apps[appId] === true && catalogIds.has(appId))),
  ];
}

/**
 * Create a standalone custom agent (Sintra-style) in the workspace: provisions
 * a real Teams member with the owner's instructions and app permissions.
 */
export async function createCustomAgentInWorkspace(
  meta: WorkspaceMeta,
  input: CustomAgentInput,
  opts: { starter?: boolean } = {},
): Promise<{ meta: WorkspaceMeta; role: RosterRole }> {
  if (opts.starter) return createCustomAgentInWorkspaceUnlocked(meta, input, opts);
  return withWorkspaceLock(meta.id, () =>
    createCustomAgentInWorkspaceUnlocked(reloadWorkspace(meta.id), input, opts),
  );
}

async function createCustomAgentInWorkspaceUnlocked(
  meta: WorkspaceMeta,
  input: CustomAgentInput,
  opts: { starter?: boolean } = {},
): Promise<{ meta: WorkspaceMeta; role: RosterRole }> {
  const clean = sanitizeCustomAgentInput(input);
  const maxAgents = maxAgentsForWorkspace(meta);
  if (!opts.starter && meta.agents.length >= maxAgents) {
    const ent = effectiveEntitlements(meta);
    const hint = ent.subscribed
      ? "Remove an employee to hire another."
      : "Start the plan in Billing for all 32 AI employees.";
    throw badRequest(
      `Your ${ent.name} plan includes up to ${maxAgents} agents. ${hint}`,
      "agent_limit",
    );
  }
  ensureWorkspaceTeam(meta);
  const id = uniqueCustomAgentId(meta, clean.name);
  const selection = pickWorkspaceChatProvider(meta);
  const fullInstructions = memberInstructionsFile(clean.name, clean.instructions);
  await withTeam(meta.id, async () => {
    await createMember({
      id,
      name: clean.name,
      description: clean.desc,
      category: clean.category,
      provider: selection.provider,
      model: selection.model,
      apps: [],
      skills: [],
      memory_enabled: true,
    });
    await updateMember(id, { instructions: fullInstructions });
  });
  const now = new Date().toISOString();
  if (!meta.custom_agents) meta.custom_agents = {};
  const allowedApps = requestedAgentApps(meta, input.apps);
  const def: CustomAgentDef = {
    id,
    name: clean.name,
    category: clean.category,
    tone: clean.tone,
    initials: initialsFor(clean.name),
    desc: clean.desc,
    skills: clean.skills,
    prompts: clean.prompts,
    apps: allowedApps,
    instructions: clean.instructions,
    created_at: now,
    updated_at: now,
  };
  meta.custom_agents[id] = def;
  meta.agents.push(id);
  meta.agent_apps[id] = allowedApps;
  syncTeamApps(meta);
  syncMemberApps(meta, id);
  pushActivity(meta, `Created agent ${clean.name}`);
  const written = writeWorkspace(meta);
  return { meta: written, role: customAgentToRole(def) };
}

/** Edit a custom agent or override a catalog agent's identity/instructions. */
export async function updateAgentInWorkspace(
  meta: WorkspaceMeta,
  agentId: string,
  patch: CustomAgentInput,
): Promise<{ meta: WorkspaceMeta; role: RosterRole }> {
  if (!meta.agents.includes(agentId)) {
    throw notFound(`Agent "${agentId}" is not hired in this workspace.`, "not_hired");
  }
  ensureWorkspaceTeam(meta);
  const custom = meta.custom_agents?.[agentId];
  const base = custom ? customAgentToRole(custom) : getRosterRole(agentId);
  if (!base) throw notFound(`Unknown agent "${agentId}".`, "unknown_role");

  if (patch.name !== undefined && !String(patch.name).trim()) {
    throw badRequest("Give your agent a name.", "name_required");
  }
  const name =
    patch.name !== undefined
      ? String(patch.name).trim().slice(0, CUSTOM_AGENT_NAME_MAX)
      : base.name;
  const category =
    patch.category !== undefined
      ? normalizeMemberCategory(patch.category, base.category)
      : base.category;
  const desc =
    patch.description !== undefined || patch.desc !== undefined
      ? String(patch.description ?? patch.desc ?? "").trim().slice(0, CUSTOM_AGENT_DESC_MAX) || base.desc
      : custom?.desc || base.desc;
  const instructionsProvided = patch.instructions !== undefined;
  const instructions =
    instructionsProvided
      ? String(patch.instructions ?? "").trim().slice(0, CUSTOM_AGENT_INSTRUCTIONS_MAX) || base.instructions
      : custom?.instructions || base.instructions;
  const toneRaw = String(patch.tone ?? "").trim();
  const tone =
    patch.tone !== undefined
      ? (CUSTOM_AGENT_TONES as readonly string[]).includes(toneRaw)
        ? toneRaw
        : defaultToneForCategory(category)
      : custom?.tone || base.tone;
  const skills =
    patch.skills !== undefined ? parseTagList(patch.skills, 6) : custom?.skills ?? base.skills;
  const prompts =
    patch.prompts !== undefined && parseTagList(patch.prompts, 4).length
      ? parseTagList(patch.prompts, 4)
      : custom?.prompts ?? base.prompts;

  const memberPatch: {
    name?: string;
    description?: string;
    category?: string;
    instructions?: string;
    provider?: string;
    model?: string;
  } = {};
  if (name !== base.name) memberPatch.name = name;
  if (desc !== base.desc) memberPatch.description = desc;
  if (category !== base.category) memberPatch.category = category;
  const needsMemberUpdate =
    Boolean(custom) || name !== base.name || desc !== base.desc || category !== base.category || instructionsProvided;
  if (instructionsProvided || (custom && name !== base.name)) {
    memberPatch.instructions = memberInstructionsFile(name, instructions);
  }
  if (needsMemberUpdate && Object.keys(memberPatch).length) {
    await withTeam(meta.id, async () => {
      if (!memberExists(agentId)) return;
      await updateMember(agentId, memberPatch);
    });
  }

  if (custom) {
    custom.name = name;
    custom.category = category;
    custom.tone = tone;
    custom.desc = desc;
    custom.instructions = instructions;
    custom.skills = skills;
    custom.prompts = prompts;
    custom.initials = initialsFor(name);
    custom.updated_at = new Date().toISOString();
    if (patch.apps !== undefined) {
      const allowed = requestedAgentApps(meta, patch.apps);
      custom.apps = allowed;
      meta.agent_apps[agentId] = allowed;
      syncMemberApps(meta, agentId);
    }
    meta.custom_agents[agentId] = custom;
  } else {
    if (!meta.agent_overrides) meta.agent_overrides = {};
    const override: AgentOverride = { ...(meta.agent_overrides[agentId] ?? {}) };
    if (name !== (getRosterRole(agentId)?.name ?? name)) override.name = name;
    if (desc !== (getRosterRole(agentId)?.desc ?? desc)) override.desc = desc;
    if (category !== (getRosterRole(agentId)?.category ?? category)) override.category = category;
    if (tone !== (getRosterRole(agentId)?.tone ?? tone)) override.tone = tone;
    if (instructionsProvided) override.instructions = instructions;
    if (patch.skills !== undefined) override.skills = skills;
    if (patch.prompts !== undefined) override.prompts = prompts;
    if (patch.apps !== undefined) {
      meta.agent_apps[agentId] = requestedAgentApps(meta, patch.apps);
      syncMemberApps(meta, agentId);
    }
    meta.agent_overrides[agentId] = override;
  }
  pushActivity(meta, `Updated agent ${name}`);
  const written = writeWorkspace(meta);
  return { meta: written, role: agentRoleFor(written, agentId)! };
}

function copyMarketplaceInstructions(roleId: string): void {
  const source = join(marketplaceMembersRoot, roleId, "instructions.md");
  if (!existsSync(source)) return;
  const destDir = join(teamPaths().membersRoot, roleId);
  mkdirSync(destDir, { recursive: true });
  writeTextFile(join(destDir, "instructions.md"), readFileSync(source, "utf8"));
}

function assignAppWithFullPermissions(memberId: string, appId: string): boolean {
  if (!resolveAppDir(appId)) return false;
  const permissions = appAssignmentFor(appId);
  if (!permissions) return false;
  assignMemberApp(memberId, appId, permissions);
  return true;
}

/** Reconcile a member's assigned apps with the workspace app connections + allowed list. */
export function syncMemberApps(meta: WorkspaceMeta, memberId: string): void {
  ensureWorkspaceTeam(meta);
  withTeam(meta.id, () => {
    if (!memberExists(memberId)) return;
    const role = agentRoleFor(meta, memberId);
    const allowed = new Set(meta.agent_apps[memberId] ?? role?.apps ?? []);
    const current = new Set(readMember(memberId).apps ?? []);
    const catalogIds = new Set(listTeamApps().map((app) => app.id));
    for (const appId of catalogIds) {
      const shouldHave = meta.apps[appId] === true && allowed.has(appId);
      if (shouldHave) {
        assignAppWithFullPermissions(memberId, appId);
      } else if (current.has(appId)) {
        unassignMemberApp(memberId, appId);
      }
    }
  });
}

/**
 * Re-provision a hired workspace agent whose Teams member record is missing
 * (for example a workspace restored from metadata or an interrupted hire).
 */
export async function ensureWorkspaceAgentProvisioned(
  meta: WorkspaceMeta,
  agentId: string,
): Promise<{ meta: WorkspaceMeta; provisioned: boolean }> {
  if (!meta.agents.includes(agentId)) {
    throw notFound(`Agent "${agentId}" is not hired in this workspace.`, "not_hired");
  }
  ensureWorkspaceTeam(meta);
  const selection = syncWorkspacePlatformProvider(meta);
  if (withTeam(meta.id, () => memberExists(agentId))) {
    return { meta, provisioned: false };
  }
  const role = agentRoleFor(meta, agentId);
  if (!role) {
    throw notFound(
      `Member "${agentId}" is not provisioned and its role is missing. Hire the agent again.`,
      "member_missing",
    );
  }
  await withTeam(meta.id, async () => {
    await createMember({
      id: role.id,
      name: role.name,
      description: role.desc,
      category: role.category,
      provider: selection.provider,
      model: selection.model,
      apps: [],
      skills: [],
      memory_enabled: true,
    });
    if (role.instructions.trim()) {
      await updateMember(role.id, {
        instructions: memberInstructionsFile(role.name, role.instructions),
      });
    } else {
      copyMarketplaceInstructions(role.id);
    }
  });
  syncTeamApps(meta);
  syncMemberApps(meta, agentId);
  return { meta, provisioned: true };
}

/** Repair any missing member records across all hired agents in a workspace. */
export async function ensureWorkspaceAgentsProvisioned(meta: WorkspaceMeta): Promise<WorkspaceMeta> {
  ensureWorkspaceTeam(meta);
  syncWorkspacePlatformProvider(meta);
  for (const agentId of meta.agents) {
    if (!withTeam(meta.id, () => memberExists(agentId))) {
      await ensureWorkspaceAgentProvisioned(meta, agentId);
    }
  }
  return meta;
}

export type HireResult = { meta: WorkspaceMeta; hired: boolean; role: RosterRole };

/**
 * Hire a roster role into a workspace: provisions a real Teams member (chat,
 * memory, instructions, connected app assignments) and records it in meta.
 */
export async function hireAgentInWorkspace(
  meta: WorkspaceMeta,
  roleId: string,
  opts: { starter?: boolean } = {},
): Promise<HireResult> {
  if (opts.starter) return hireAgentInWorkspaceUnlocked(meta, roleId, opts);
  return withWorkspaceLock(meta.id, () =>
    hireAgentInWorkspaceUnlocked(reloadWorkspace(meta.id), roleId, opts),
  );
}

async function hireAgentInWorkspaceUnlocked(
  meta: WorkspaceMeta,
  roleId: string,
  opts: { starter?: boolean } = {},
): Promise<HireResult> {
  const role = getRosterRole(roleId);
  if (!role) throw notFound(`Unknown agent role "${roleId}".`, "unknown_role");
  if (meta.agents.includes(role.id)) return { meta, hired: false, role };
  const maxAgents = maxAgentsForWorkspace(meta);
  if (!opts.starter && meta.agents.length >= maxAgents) {
    const ent = effectiveEntitlements(meta);
    const hint = ent.subscribed
      ? "Remove an employee to hire another."
      : "Start the plan in Billing for all 32 AI employees.";
    throw badRequest(
      `Your ${ent.name} plan includes up to ${maxAgents} agents. ${hint}`,
      "agent_limit",
    );
  }

  ensureWorkspaceTeam(meta);
  const selection = pickWorkspaceChatProvider(meta);
  await withTeam(meta.id, async () => {
    if (!memberExists(role.id)) {
      await createMember({
        id: role.id,
        name: role.name,
        description: role.desc,
        category: role.category,
        provider: selection.provider,
        model: selection.model,
        apps: [],
        skills: [],
        memory_enabled: true,
      });
      if (role.instructions.trim()) {
        await updateMember(role.id, { instructions: memberInstructionsFile(role.name, role.instructions) });
      } else {
        copyMarketplaceInstructions(role.id);
      }
    }
  });

  meta.agents.push(role.id);
  meta.agent_apps[role.id] = role.apps.filter((appId) => meta.apps[appId] === true);
  syncTeamApps(meta);
  syncMemberApps(meta, role.id);
  pushActivity(meta, `Hired ${role.name}`);
  return { meta: writeWorkspace(meta), hired: true, role };
}

export function seedWorkspaceBrain(meta: WorkspaceMeta, authorName = "Workforce24"): void {
  ensureWorkspaceTeam(meta);
  withTeam(meta.id, () => {
    for (const entry of defaultBrainEntries(meta.name)) {
      saveMemory({
        scope: "team",
        title: entry.title,
        content: entry.body,
        tags: [entry.tag],
        authorName,
      });
    }
  });
}

export function buildStarterAutomations(meta: WorkspaceMeta, roleIds: string[]): WorkspaceAutomation[] {
  const created: WorkspaceAutomation[] = [];
  const now = new Date().toISOString();
  for (const roleId of roleIds) {
    const role = agentRoleFor(meta, roleId);
    if (!role) continue;
    const starter = starterPromptForRole(role);
    const spec = resolveScheduleSpec("Every weekday at 9:00");
    const scheduleLabel = spec.label;
    created.push({
      id: newId("aut"),
      name: starter.name,
      agent: roleId,
      schedule: scheduleLabel,
      prompt: starter.prompt,
      enabled: true,
      last_run: null,
      next_run_at: nextRunAtForLabel(scheduleLabel),
      trigger: spec.kind === "event" ? "event" : "recurring",
      ...(spec.kind === "event" ? { event: spec.event } : {}),
      chat_id: null,
      created_at: now,
    });
  }
  return created;
}

export async function createWorkspaceForUser(input: {
  id: string;
  name: string;
  ownerUserId: string;
  ownerUsername: string;
  ownerName?: string;
}): Promise<WorkspaceMeta> {
  ensureWorkspaceTeam(input);
  const meta = createInitialMeta({
    id: input.id,
    ownerUserId: input.ownerUserId,
    ownerUsername: input.ownerUsername,
    name: input.name,
  });
  writeWorkspace(meta);
  seedWorkspaceBrain(meta, input.ownerName?.trim() || "Workforce24");
  syncTeamApps(meta);
  return writeWorkspace(meta);
}

export async function syncAgentAppsAfterHire(meta: WorkspaceMeta): Promise<WorkspaceMeta> {
  for (const agentId of meta.agents) syncMemberApps(meta, agentId);
  syncTeamApps(meta);
  return writeWorkspace(meta);
}

export function toggleWorkspaceApp(meta: WorkspaceMeta, appId: string, connected: boolean): WorkspaceMeta {
  const app = listApps().find((a) => a.id === appId);
  if (!app) throw notFound(`Unknown app "${appId}".`, "unknown_app");
  for (const id of listApps().map((a) => a.id)) {
    if (meta.apps[id] === undefined) meta.apps[id] = false;
  }
  meta.apps[appId] = Boolean(connected);
  syncTeamApps(meta);
  for (const agentId of meta.agents) syncMemberApps(meta, agentId);
  pushActivity(meta, `${connected ? "Connected" : "Disconnected"} ${app.name}`);
  return writeWorkspace(meta);
}

export function setWorkspaceAgentApp(
  meta: WorkspaceMeta,
  agentId: string,
  appId: string,
  allowed: boolean,
): WorkspaceMeta {
  if (!meta.agents.includes(agentId)) {
    throw notFound(`Agent "${agentId}" is not hired in this workspace.`, "not_hired");
  }
  const app = listApps().find((a) => a.id === appId);
  if (!app) throw notFound(`Unknown app "${appId}".`, "unknown_app");
  const role = agentRoleFor(meta, agentId);
  const set = new Set(meta.agent_apps[agentId] ?? role?.apps ?? []);
  if (allowed) set.add(appId);
  else set.delete(appId);
  meta.agent_apps[agentId] = [...set];
  syncMemberApps(meta, agentId);
  pushActivity(meta, `${allowed ? "Allowed" : "Removed"} ${app.name} for ${role?.name ?? agentId}`);
  return writeWorkspace(meta);
}

const CUSTOM_PLACEHOLDER_PREFIX = "__custom_";

export async function completeOnboarding(
  meta: WorkspaceMeta,
  input: {
    agentIds: string[];
    apps?: Record<string, boolean>;
    customAgents?: CustomAgentInput[];
  },
): Promise<WorkspaceMeta> {
  return withWorkspaceLock(meta.id, () =>
    completeOnboardingUnlocked(reloadWorkspace(meta.id), input),
  );
}

async function completeOnboardingUnlocked(
  meta: WorkspaceMeta,
  input: {
    agentIds: string[];
    apps?: Record<string, boolean>;
    customAgents?: CustomAgentInput[];
  },
): Promise<WorkspaceMeta> {
  const customDefs = Array.isArray(input.customAgents) ? input.customAgents : [];
  const wanted = [...new Set(input.agentIds.map((id) => String(id || "").trim()).filter(Boolean))];
  if (!wanted.length) throw badRequest("Hire at least one agent to finish setup.", "no_agents");
  const maxAgents = maxAgentsForWorkspace(meta);
  if (wanted.length > maxAgents) {
    throw badRequest(`Choose up to ${maxAgents} agents to start.`, "too_many_agents");
  }
  for (const roleId of wanted) {
    if (roleId.startsWith(CUSTOM_PLACEHOLDER_PREFIX)) {
      const index = Number(roleId.slice(CUSTOM_PLACEHOLDER_PREFIX.length));
      if (!Number.isInteger(index) || !customDefs[index]) {
        throw notFound(`Unknown agent role "${roleId}".`, "unknown_role");
      }
    } else if (!getRosterRole(roleId)) {
      throw notFound(`Unknown agent role "${roleId}".`, "unknown_role");
    }
  }
  if (input.apps && typeof input.apps === "object") {
    for (const app of listApps()) {
      if (app.id in input.apps) meta.apps[app.id] = Boolean(input.apps[app.id]);
    }
  }
  meta.agents = [];
  meta.agent_apps = {};
  meta.custom_agents = {};
  meta.agent_overrides = {};
  meta.automations = [];
  for (const roleId of wanted) {
    if (roleId.startsWith(CUSTOM_PLACEHOLDER_PREFIX)) {
      const index = Number(roleId.slice(CUSTOM_PLACEHOLDER_PREFIX.length));
      const def = customDefs[index]!;
      const connectedApps = Object.keys(meta.apps).filter((appId) => meta.apps[appId] === true);
      const apps =
        def.apps !== undefined
          ? def.apps.filter((appId) => meta.apps[appId] === true)
          : connectedApps;
      const created = await createCustomAgentInWorkspace(meta, { ...def, apps }, { starter: true });
      meta = created.meta;
      continue;
    }
    await hireAgentInWorkspace(meta, roleId, { starter: true });
  }
  meta.automations = buildStarterAutomations(meta, meta.agents);
  meta.onboarded = true;
  meta.plan = "agents";
  if (!effectiveEntitlements(meta).subscribed) {
    meta.credits = DEFAULT_CREDITS;
    meta.billing_cycle_start = new Date().toISOString();
  }
  pushActivity(meta, `Workspace ${meta.name} is ready with ${meta.agents.length} agent${meta.agents.length === 1 ? "" : "s"}`);
  return writeWorkspace(meta);
}

export function requireCredits(meta: WorkspaceMeta, cost: number, actionLabel: string): void {
  if (meta.credits < cost) {
    throw paymentRequired(
      `Not enough credits for ${actionLabel} (needs ${cost}). Add credits or upgrade in Billing to keep going.`,
      "insufficient_credits",
    );
  }
}

export function chargeCredits(meta: WorkspaceMeta, cost: number): void {
  chargeCreditsInMeta(meta, cost);
}

/** Roll monthly plan credits while a subscription is active (trial credits never renew). */
export function resetCreditsIfDue(meta: WorkspaceMeta, nowMs: number = Date.now()): WorkspaceMeta | null {
  return reconcileCreditsIfDue(meta, nowMs);
}

export function reloadWorkspace(wsId: string): WorkspaceMeta {
  const meta = readWorkspace(wsId);
  if (!meta) throw new ApiError(404, "Workspace not found.", "workspace_missing");
  return meta;
}
