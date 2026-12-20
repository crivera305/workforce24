import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync, unlinkSync } from "node:fs";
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
  ensureMemberLayout,
  ensureMemberWorkspace,
  listMemberConfigIds,
  memberRuntimeRoot,
  teamPaths,
} from "../paths.js";
import type { MemberDef } from "../types.js";
import { readYamlFile, writeTextFile, writeYamlFile } from "../yaml.js";
import { readMemberPermissions } from "./assignments.js";
import { listAppIds, resolveAppDir, resolveSkillDir } from "./catalog.js";
import { listDirIds, memberIdPattern } from "./shared.js";
import type { MemberGuidanceFile } from "../types.js";
import { listWorkflows } from "./workflows.js";

export function listMemberIds(): string[] {
  return listMemberConfigIds();
}

function normalizeMemberAssignments(raw: Partial<MemberDef>): MemberDef {
  const appIdSet = new Set(listAppIds());
  const apps = new Set<string>();
  const skills: string[] = [];
  for (const id of Array.isArray(raw.apps) ? raw.apps.map(String) : []) {
    if (appIdSet.has(id)) apps.add(id);
    else if (resolveSkillDir(id)) skills.push(id);
  }
  for (const id of Array.isArray(raw.skills) ? raw.skills.map(String) : []) {
    if (appIdSet.has(id)) apps.add(id);
    else skills.push(id);
  }
  const local_backend =
    raw.local_backend === "splash" || raw.local_backend === "lmstudio"
      ? raw.local_backend
      : undefined;
  return {
    id: String(raw.id || ""),
    name: String(raw.name || raw.id || ""),
    description: String(raw.description || ""),
    provider: raw.provider,
    local_backend,
    model: String(raw.model || "auto"),
    delegation: { autonomous: Boolean(raw.delegation?.autonomous) },
    apps: [...apps],
    skills: [...new Set(skills)],
  };
}

export function readMember(id: string): MemberDef {
  ensureMemberLayout(id);
  const raw = readYamlFile<MemberDef & { role?: string }>(
    join(teamPaths().membersRoot, id, "member.yaml"),
  );
  // `role` is no longer part of the member model; drop it from older files.
  delete raw.role;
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

export function listMemberTemplates(): Array<{ id: string; name: string; description: string }> {
  return listMemberTemplateIds().map((id) => {
    const t = readYamlFile<Partial<MemberDef>>(join(catalogMembersRoot, id, "member.yaml"));
    return {
      id,
      name: t.name ?? id,
      description: t.description ?? "",
    };
  });
}

export function memberExists(id: string): boolean {
  ensureMemberLayout(id);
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
    } catch {
      // Skip unreadable file entries.
    }
  }
  return files;
}

export async function updateMember(
  id: string,
  patch: {
    name?: string;
    description?: string;
    provider?: ModelProvider | string;
    model?: string;
    local_backend?: string;
    autonomous?: boolean;
    agents_md?: string;
    instructions?: string;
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
  };
  writeYamlFile(join(destDir, "member.yaml"), member);
  ensureMemberWorkspace(id);
  return member;
}

export async function createMember(input: {
  id: string;
  name: string;
  description: string;
  provider?: ModelProvider | string;
  model: string;
  autonomous?: boolean;
  apps?: string[];
  skills?: string[];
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
  const member: MemberDef = {
    id: input.id,
    name: input.name || template?.name || input.id,
    description: input.description || template?.description || "",
    provider,
    model,
    delegation: { autonomous: input.autonomous ?? template?.delegation?.autonomous ?? false },
    apps,
    skills,
  };

  const dir = join(teamPaths().membersRoot, input.id);
  if (templateDir) {
    // Copy the template, then write the team's own member.yaml over it.
    cpSync(templateDir, dir, { recursive: true });
    writeYamlFile(join(dir, "member.yaml"), member);
    if (!existsSync(join(dir, "AGENTS.md"))) {
      writeTextFile(join(dir, "AGENTS.md"), defaultMemberAgentsMd());
    }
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
    } catch {
      // ignore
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
      } catch {
        // ignore
      }
    }
  }

  // 4) Optionally purge runtime state (workspace, chats, logs, app secrets)
  if (opts.purgeWorkspace) {
    const runtimeDir = memberRuntimeRoot(id);
    if (existsSync(runtimeDir)) {
      rmSync(runtimeDir, { recursive: true, force: true });
    }
    // Legacy scattered paths (pre-encapsulation)
    const legacyWs = join(teamPaths().runtimeRoot, "member-workspaces", id);
    if (existsSync(legacyWs)) rmSync(legacyWs, { recursive: true, force: true });
    const legacyChats = join(teamPaths().chatsRoot, id);
    if (existsSync(legacyChats)) rmSync(legacyChats, { recursive: true, force: true });
    const legacyLog = join(teamPaths().runtimeRoot, "member-logs", `${id}.ndjson`);
    if (existsSync(legacyLog)) unlinkSync(legacyLog);
  }

  return { ok: true, deleted_id: id };
}
