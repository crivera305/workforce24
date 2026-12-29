import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync } from "node:fs";
import { join } from "node:path";
import {
  assertSupportedModel,
  defaultModelForProvider,
  normalizeProvider,
  type ModelProvider,
} from "../models.js";
import { isMemberDisabled, isMemberInstalled } from "../team-settings.js";
import {
  catalogMembersRoot,
  currentTeamId,
  ensureMemberWorkspace,
  listMemberConfigIds,
  memberRuntimeRoot,
  teamPaths,
} from "../paths.js";
import type { AppPermissions, MemberDef, MemberVoiceConfig } from "../types.js";
import { readYamlFile, writeTextFile, writeYamlFile } from "../yaml.js";
import {
  normalizeMemberCategory,
} from "../member-categories.js";
import { normalizeMemberLanguage } from "../member-language.js";
import { normalizeAppPermissions, readMemberPermissions } from "./assignments.js";
import { listAppIds, readApp, resolveAppDir, resolveSkillDir } from "./catalog.js";
import { listDirIds, memberIdPattern } from "./shared.js";
import type { MemberGuidanceFile } from "../types.js";
import { listWorkflows } from "./workflows.js";

function clampNumber(value: unknown, fallback: number, min: number, max: number): number {
  const n = typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN;
  if (!Number.isFinite(n)) return fallback;
  return Math.round(Math.min(max, Math.max(min, n)) * 100) / 100;
}

export const DEFAULT_MEMBER_VOICE: MemberVoiceConfig = {
  enabled: false,
  auto_speak: true,
  voice_uri: "",
  voice_name: "",
  lang: "en-US",
  rate: 1,
  pitch: 1,
  volume: 1,
};

/** Normalize a partial voice patch onto a base config, clamping ranges. */
export function normalizeMemberVoiceConfig(
  raw: unknown,
  base: MemberVoiceConfig = DEFAULT_MEMBER_VOICE,
): MemberVoiceConfig {
  const input = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const pickString = (key: keyof MemberVoiceConfig, fallback: string, max = 200): string => {
    if (!(key in input)) return fallback;
    const value = typeof input[key] === "string" ? (input[key] as string).trim() : "";
    return value ? value.slice(0, max) : key === "lang" ? fallback : "";
  };
  return {
    enabled:
      typeof input.enabled === "boolean" ? input.enabled : base.enabled,
    auto_speak:
      typeof input.auto_speak === "boolean" ? input.auto_speak : base.auto_speak,
    voice_uri: pickString("voice_uri", base.voice_uri),
    voice_name: pickString("voice_name", base.voice_name),
    lang: pickString("lang", base.lang, 32) || DEFAULT_MEMBER_VOICE.lang,
    rate: clampNumber(input.rate ?? base.rate, base.rate, 0.5, 2),
    pitch: clampNumber(input.pitch ?? base.pitch, base.pitch, 0, 2),
    volume: clampNumber(input.volume ?? base.volume, base.volume, 0, 1),
  };
}

export function listMemberIds(): string[] {
  return listMemberConfigIds();
}

function normalizeMemberAssignments(raw: Partial<MemberDef>): MemberDef {
  const appIdSet = new Set(listAppIds());
  const apps = new Set<string>();
  const skills: string[] = [];
  for (const id of Array.isArray(raw.apps) ? raw.apps.map(String) : []) {
    if (appIdSet.has(id)) apps.add(id);
  }
  for (const id of Array.isArray(raw.skills) ? raw.skills.map(String) : []) {
    if (!appIdSet.has(id)) skills.push(id);
  }
  const local_backend =
    raw.local_backend === "splash" || raw.local_backend === "lmstudio"
      ? raw.local_backend
      : undefined;
  const hasVoice = raw.voice && typeof raw.voice === "object";
  const id = String(raw.id || "");
  const name = String(raw.name || raw.id || "");
  const description = String(raw.description || "");
  return {
    id,
    name,
    description,
    category: normalizeMemberCategory(raw.category, "Operations"),
    language: normalizeMemberLanguage(raw.language),
    provider: raw.provider,
    local_backend,
    model: String(raw.model || "auto"),
    delegation: { autonomous: Boolean(raw.delegation?.autonomous) },
    apps: [...apps],
    skills: [...new Set(skills)],
    ...(typeof raw.memory_enabled === "boolean"
      ? { memory_enabled: raw.memory_enabled }
      : {}),
    ...(typeof raw.webhook_enabled === "boolean"
      ? { webhook_enabled: raw.webhook_enabled }
      : {}),
    ...(typeof raw.starter_prompt_pending === "boolean"
      ? { starter_prompt_pending: raw.starter_prompt_pending }
      : {}),
    ...(hasVoice ? { voice: normalizeMemberVoiceConfig(raw.voice) } : {}),
  };
}

export function readMember(id: string): MemberDef {
  const raw = readYamlFile<MemberDef>(
    join(teamPaths().membersRoot, id, "member.yaml"),
  );
  return normalizeMemberAssignments(raw);
}

export function listMembers(): MemberDef[] {
  return listMemberIds().map(readMember);
}

/** Workflow ids linked to a member, through the workflow's members list or the member's permissions. */
export function linkedWorkflowIds(memberId: string): string[] {
  const permissions = readMemberPermissions(memberId);
  return listWorkflows()
    .filter((w) => (w.members ?? []).includes(memberId) || (permissions.workflows ?? []).includes(w.id))
    .map((w) => w.id);
}

export function listMemberTemplateIds(): string[] {
  return listDirIds(catalogMembersRoot, "member.yaml").filter(
    (id) => isMemberInstalled(id) && !isMemberDisabled(id),
  );
}

export function listMemberTemplates(): Array<{
  id: string;
  name: string;
  description: string;
  category: string;
}> {
  return listMemberTemplateIds().map((id) => {
    const t = readYamlFile<Partial<MemberDef>>(join(catalogMembersRoot, id, "member.yaml"));
    const name = t.name ?? id;
    const description = t.description ?? "";
    return {
      id,
      name,
      description,
      category: normalizeMemberCategory(t.category, "Operations"),
    };
  });
}

export function memberExists(id: string): boolean {
  return existsSync(join(teamPaths().membersRoot, id, "member.yaml"));
}

/** Standard generic AGENTS.md entrypoint written to each member root. */
export function defaultMemberAgentsMd(): string {
  return [
    "# AGENTS.md",
    "",
    "Entrypoint for this member. Follow the referenced files in order.",
    "",
    "## Core files",
    "",
    "- [`instructions.md`](./instructions.md) — Role, goals, priorities, and operating instructions.",
    "- [`member.yaml`](./member.yaml) — Identity, model configuration, and assigned apps/skills.",
    "- [`permissions.yaml`](./permissions.yaml) — Granted tools, workflows, and delegation rules.",
    "",
    "## Modular guidance",
    "",
    "- `policies/` — Guardrails, compliance, security, and escalation policies (`*.md` files loaded automatically).",
    "- `rules/` — Domain rules, coding/operational standards, and formatting conventions (`*.md` files loaded automatically).",
    "",
  ].join("\n");
}

export function readMemberGuidanceDir(
  memberDir: string,
  baseRel: string,
  folder: "policies" | "rules",
): MemberGuidanceFile[] {
  const dir = join(memberDir, folder);
  if (!existsSync(dir)) return [];
  let entries: string[];
  try {
    entries = readdirSync(dir)
      .filter((name) => name.toLowerCase().endsWith(".md"))
      .sort((a, b) => a.localeCompare(b));
  } catch {
    return [];
  }
  const files: MemberGuidanceFile[] = [];
  for (const name of entries) {
    const full = join(dir, name);
    try {
      if (!statSync(full).isFile()) continue;
      files.push({
        name,
        path: `${baseRel}/${folder}/${name}`,
        content: readFileSync(full, "utf8"),
      });
    } catch (err) {
      // Skip unreadable file entries, but leave a trace for diagnosis.
      console.warn(
        `[members] skipping unreadable guidance file ${full}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return files;
}

export async function updateMember(
  id: string,
  patch: {
    name?: string;
    description?: string;
    category?: string;
    language?: string;
    provider?: ModelProvider | string;
    model?: string;
    local_backend?: string;
    autonomous?: boolean;
    agents_md?: string;
    instructions?: string;
    memory_enabled?: boolean;
    webhook_enabled?: boolean;
    voice?: Partial<MemberVoiceConfig> | Record<string, unknown>;
  },
): Promise<MemberDef> {
  if (!memberExists(id)) {
    throw new Error(`Unknown member "${id}".`);
  }

  const member = readMember(id);
  if (typeof patch.name === "string") {
    const name = patch.name.trim();
    if (!name) throw new Error("name cannot be empty");
    member.name = name;
  }
  if (typeof patch.description === "string") {
    const description = patch.description.trim();
    if (!description) throw new Error("description cannot be empty");
    member.description = description;
  }
  if (typeof patch.category === "string") {
    const category = normalizeMemberCategory(patch.category, "");
    if (!category) throw new Error("category cannot be empty");
    member.category = category;
  }
  if (patch.language !== undefined) {
    member.language = normalizeMemberLanguage(patch.language);
  }
  if (patch.provider !== undefined) {
    member.provider = normalizeProvider(patch.provider);
  }
  const provider = normalizeProvider(member.provider);
  member.provider = provider;
  if (patch.local_backend === "splash" || patch.local_backend === "lmstudio") {
    member.local_backend = patch.local_backend;
  } else if (patch.local_backend === "") {
    delete member.local_backend;
  }
  if (typeof patch.model === "string") {
    member.model = await assertSupportedModel(patch.model, provider);
  } else if (patch.provider !== undefined) {
    // Provider changed without an explicit model: pick a valid default.
    member.model = await assertSupportedModel(
      defaultModelForProvider(provider),
      provider,
    );
  }
  if (typeof patch.autonomous === "boolean") {
    member.delegation = { autonomous: patch.autonomous };
  }
  if (typeof patch.memory_enabled === "boolean") {
    member.memory_enabled = patch.memory_enabled;
  }
  if (typeof patch.webhook_enabled === "boolean") {
    member.webhook_enabled = patch.webhook_enabled;
  }
  if (patch.voice && typeof patch.voice === "object") {
    member.voice = normalizeMemberVoiceConfig(
      patch.voice,
      member.voice ? normalizeMemberVoiceConfig(member.voice) : DEFAULT_MEMBER_VOICE,
    );
  }

  const dir = join(teamPaths().membersRoot, id);
  writeYamlFile(join(dir, "member.yaml"), member);
  if (typeof patch.agents_md === "string") {
    writeTextFile(join(dir, "AGENTS.md"), patch.agents_md);
  }
  if (typeof patch.instructions === "string") {
    writeTextFile(join(dir, "instructions.md"), patch.instructions);
  }
  return member;
}

function nextDuplicateMemberId(sourceId: string): string {
  const base = `${sourceId}-copy`;
  if (!memberExists(base)) return base;
  for (let n = 2; n < 1000; n++) {
    const candidate = `${sourceId}-copy-${n}`;
    if (!memberExists(candidate)) return candidate;
  }
  throw new Error(`Could not allocate a duplicate id for "${sourceId}".`);
}

/** Clone an team member (definition, instructions, permissions, skills). Chats are not copied. */
export async function duplicateMember(
  sourceId: string,
  input: { id?: string; name?: string } = {},
): Promise<MemberDef> {
  if (!memberExists(sourceId)) {
    throw new Error(`Unknown member "${sourceId}".`);
  }

  const source = readMember(sourceId);
  const id = (input.id || nextDuplicateMemberId(sourceId)).trim();
  if (!memberIdPattern.test(id)) {
    throw new Error(`Invalid member id "${id}". Use lowercase letters, numbers, and hyphens.`);
  }
  if (memberExists(id)) {
    throw new Error(`Member "${id}" already exists.`);
  }

  const sourceDir = join(teamPaths().membersRoot, sourceId);
  const destDir = join(teamPaths().membersRoot, id);
  cpSync(sourceDir, destDir, { recursive: true });

  const name =
    (input.name || "").trim() ||
    (source.name.endsWith(" (copy)") ? source.name : `${source.name} (copy)`);
  const member: MemberDef = {
    ...source,
    id,
    name,
    // Inbound webhooks stay off on a fresh duplicate until explicitly enabled.
    webhook_enabled: false,
    // Duplicates begin onboarding from scratch on their first Home visit.
    starter_prompt_pending: true,
  };
  writeYamlFile(join(destDir, "member.yaml"), member);
  ensureMemberWorkspace(id);
  return member;
}

/** Mark a member's onboarding starter prompt as consumed once its first user chat starts. */
export function clearMemberStarterPromptPending(memberId: string): MemberDef | null {
  if (!memberExists(memberId)) return null;
  const member = readMember(memberId);
  if (member.starter_prompt_pending !== true) return member;
  member.starter_prompt_pending = false;
  writeYamlFile(join(teamPaths().membersRoot, memberId, "member.yaml"), member);
  return member;
}

function writeMemberAppAssignments(
  memberDir: string,
  apps: string[],
  appPermissions?: Record<string, Partial<AppPermissions>> | null,
  opts: { onlyMissing?: boolean } = {},
): void {
  if (!apps.length) return;
  const assignedDir = join(memberDir, "assigned-apps");
  mkdirSync(assignedDir, { recursive: true });
  for (const appId of apps) {
    const app = readApp(appId);
    if (!app) continue;
    const explicit = appPermissions?.[appId];
    const hasExplicit = explicit && typeof explicit === "object";
    const assignmentPath = join(assignedDir, `${appId}.yaml`);
    if (opts.onlyMissing && !hasExplicit && existsSync(assignmentPath)) {
      const existing = readYamlFile<{ permissions?: Partial<AppPermissions> }>(assignmentPath);
      const existingTools = Array.isArray(existing.permissions?.tools) ? existing.permissions.tools : [];
      const existingProcedures = Array.isArray(existing.permissions?.procedures)
        ? existing.permissions.procedures
        : [];
      // Preserve templates that already configure capabilities, but fill
      // assignments that were copied with no tools/procedures.
      if (existingTools.length || existingProcedures.length) continue;
    }
    writeYamlFile(assignmentPath, {
      app_id: appId,
      permissions: normalizeAppPermissions(app, hasExplicit ? explicit : null, "all"),
    });
  }
}

export async function createMember(input: {
  id: string;
  name: string;
  description: string;
  category?: string;
  language?: string;
  provider?: ModelProvider | string;
  model: string;
  autonomous?: boolean;
  apps?: string[];
  skills?: string[];
  memory_enabled?: boolean;
  webhook_enabled?: boolean;
  /** Optional per-member voice reply configuration. */
  voice?: Partial<MemberVoiceConfig>;
  /** Optional tool/procedure grants per app; omitted apps default to all catalog capabilities. */
  app_permissions?: Record<string, Partial<AppPermissions>>;
  /** Copy instructions, permissions, and assigned apps/skills from a shared catalog template. */
  template?: string;
}): Promise<MemberDef> {
  if (!memberIdPattern.test(input.id)) {
    throw new Error(`Invalid member id "${input.id}". Use lowercase letters, numbers, and hyphens.`);
  }
  if (memberExists(input.id)) {
    throw new Error(`Member "${input.id}" already exists.`);
  }

  const templateDir = input.template ? join(catalogMembersRoot, input.template) : null;
  if (templateDir && !existsSync(join(templateDir, "member.yaml"))) {
    throw new Error(`Unknown member template "${input.template}".`);
  }
  if (input.template && !isMemberInstalled(input.template)) {
    throw new Error(`Member template "${input.template}" is not installed.`);
  }
  if (input.template && isMemberDisabled(input.template)) {
    throw new Error(`Member template "${input.template}" is disabled.`);
  }
  const template = templateDir
    ? normalizeMemberAssignments(
        readYamlFile<Partial<MemberDef>>(join(templateDir, "member.yaml")),
      )
    : null;

  const apps = input.apps ?? template?.apps ?? [];
  const skills = input.skills ?? template?.skills ?? [];
  for (const appId of apps) {
    if (!resolveAppDir(appId)) {
      throw new Error(`Unknown app "${appId}". Add it to the catalog or this team first.`);
    }
  }
  for (const skillId of skills) {
    if (!resolveSkillDir(skillId)) {
      throw new Error(`Unknown skill "${skillId}". Add it to the catalog or this team first.`);
    }
  }

  const provider = normalizeProvider(input.provider ?? template?.provider);
  const model = await assertSupportedModel(
    input.model || template?.model || defaultModelForProvider(provider),
    provider,
  );
  const memberName = input.name || template?.name || input.id;
  const memberDescription = input.description || template?.description || "";
  const member: MemberDef = {
    id: input.id,
    name: memberName,
    description: memberDescription,
    category: normalizeMemberCategory(input.category ?? template?.category, "Operations"),
    language: normalizeMemberLanguage(input.language ?? template?.language),
    provider,
    model,
    delegation: { autonomous: input.autonomous ?? template?.delegation?.autonomous ?? false },
    apps,
    skills,
    ...(input.memory_enabled !== undefined
      ? { memory_enabled: input.memory_enabled }
      : template?.memory_enabled !== undefined
        ? { memory_enabled: template.memory_enabled }
        : {}),
    // Member webhooks are opt-in; templates never enable them by default.
    ...(input.webhook_enabled !== undefined ? { webhook_enabled: input.webhook_enabled } : {}),
    // New members get the onboarding starter prompt prefilled on their first visit.
    starter_prompt_pending: true,
    ...(input.voice || template?.voice
      ? { voice: normalizeMemberVoiceConfig(input.voice ?? template?.voice) }
      : {}),
  };

  const dir = join(teamPaths().membersRoot, input.id);
  if (templateDir) {
    // Copy the template, then write the team's own member.yaml over it.
    cpSync(templateDir, dir, { recursive: true });
    writeYamlFile(join(dir, "member.yaml"), member);
    if (!existsSync(join(dir, "AGENTS.md"))) {
      writeTextFile(join(dir, "AGENTS.md"), defaultMemberAgentsMd());
    }
    // Templates may omit app assignments or ship them without capabilities;
    // fill any missing assignment with the app's full catalog capabilities.
    writeMemberAppAssignments(dir, apps, input.app_permissions, { onlyMissing: true });
    ensureMemberWorkspace(member.id);
    return member;
  }

  writeYamlFile(join(dir, "member.yaml"), member);
  writeTextFile(join(dir, "AGENTS.md"), defaultMemberAgentsMd());
  writeTextFile(
    join(dir, "instructions.md"),
    `# ${member.name}\n\n${member.description}\n`,
  );
  writeYamlFile(join(dir, "permissions.yaml"), {
    members: [],
    knowledge: [],
    tools: [],
    workflows: [],
  });

  // Assigned apps get their tools and procedures enabled by default so the
  // member can act in chat as soon as it is created.
  writeMemberAppAssignments(dir, apps, input.app_permissions);

  for (const skillId of skills) {
    writeYamlFile(join(dir, "assigned-skills", `${skillId}.yaml`), {
      skill_id: skillId,
      permissions: {
        tools: [],
        procedures: [],
      },
    });
  }

  ensureMemberWorkspace(member.id);
  return member;
}

/** Team id the current request or tool call is scoped to. */
export function activeTeamId(): string {
  return currentTeamId();
}

/** Permanently delete a member and clean up references across other members and workflows. */
export function deleteMember(
  id: string,
  opts: { purgeWorkspace?: boolean } = {},
): { ok: boolean; deleted_id: string } {
  if (!memberExists(id)) throw new Error(`Unknown member "${id}".`);

  // 1) Remove member config directory
  const memberDir = join(teamPaths().membersRoot, id);
  if (existsSync(memberDir)) {
    rmSync(memberDir, { recursive: true, force: true });
  }

  // 2) Remove from other members' delegation lists
  for (const peerId of listMemberIds()) {
    if (peerId === id) continue;
    try {
      const perms = readMemberPermissions(peerId);
      if (perms.members && perms.members.includes(id)) {
        perms.members = perms.members.filter((eId) => eId !== id);
        writeYamlFile(join(teamPaths().membersRoot, peerId, "permissions.yaml"), perms);
      }
    } catch (err) {
      console.warn(
        `[members] could not remove deleted member ${id} from ${peerId} permissions: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  // 3) Remove from workflows
  for (const wf of listWorkflows()) {
    if (wf.members && wf.members.includes(id)) {
      wf.members = wf.members.filter((eId) => eId !== id);
      try {
        const wfDir = join(teamPaths().workflowsRoot, wf.id);
        if (existsSync(join(wfDir, "workflow.yaml"))) {
          writeYamlFile(join(wfDir, "workflow.yaml"), wf);
        }
      } catch (err) {
        console.warn(
          `[members] could not remove deleted member ${id} from workflow ${wf.id}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }
  }

  // 4) Optionally purge runtime state (workspace, chats, logs, app secrets)
  if (opts.purgeWorkspace) {
    const runtimeDir = memberRuntimeRoot(id);
    if (existsSync(runtimeDir)) {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
  }

  return { ok: true, deleted_id: id };
}
