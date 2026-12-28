import { CREDIT_COSTS } from "./config.js";
import { billingSummary, maxAgentsForWorkspace, type BillingSummary } from "./billing.js";
import {
  customAgentToRole,
  listApps,
  listRoster,
  scheduleSummaryForLabel,
  SCHEDULE_SPECS,
  type RosterRole,
} from "./catalog.js";
import { readWorkspace, type WorkspaceMeta, type WorkspacePlan } from "./store.js";
import { agentNameFor, agentRoleFor } from "./workspace.js";
import {
  listChats,
  listChatSummaries,
} from "../../teams-app/bot/lib/member-chat.js";
import { getMemory, listMemories } from "../../teams-app/bot/lib/memory.js";
import { readMember, memberExists } from "../../teams-app/bot/lib/team/members.js";
import { memberLastActivity } from "../../teams-app/bot/lib/team/member-summary.js";
import { withTeam } from "../../teams-app/bot/lib/paths.js";
import {
  allProvidersCatalog,
  isProviderConfigured,
  readTeam,
  listConfiguredEnabledProviders,
} from "../../teams-app/bot/lib/team-settings.js";
import type { ModelProvider } from "../../teams-app/bot/lib/providers.js";

export type BrainItemView = {
  id: string;
  scope: "team" | "member";
  memberId: string | null;
  memberName: string | null;
  title: string;
  content: string;
  preview: string;
  tags: string[];
  createdAt: string;
  updatedAt: string;
};

export type AgentView = {
  id: string;
  name: string;
  category: string;
  initials: string;
  tone: string;
  desc: string;
  skills: string[];
  prompts: string[];
  instructions: string;
  provider: string;
  model: string;
  modelLabel: string;
  apps: string[];
  allowedApps: string[];
  chatId: string | null;
  lastActive: string | null;
  lastActiveLabel: string | null;
  hired: boolean;
  /** True for owner-created custom agents (not catalog templates). */
  custom: boolean;
};

export type WorkspaceView = {
  id: string;
  name: string;
  plan: WorkspacePlan;
  credits: number;
  onboarded: boolean;
  maxAgents: number;
  creditCosts: typeof CREDIT_COSTS;
  billing: BillingSummary;
  agents: AgentView[];
  apps: Array<{
    id: string;
    name: string;
    mark: string;
    tone: string;
    category: string;
    desc: string;
    connected: boolean;
    tools: string[];
  }>;
  roster: RosterRole[];
  automations: Array<{
    id: string;
    name: string;
    agent: string;
    agentName: string;
    schedule: string;
    scheduleSummary: string;
    prompt: string;
    enabled: boolean;
    trigger: "recurring" | "event";
    event: string | null;
    lastRun: string | null;
    nextRunAt: string | null;
    chatId: string | null;
    createdAt: string;
  }>;
  brain: BrainItemView[];
  activity: Array<{ id: string; text: string; at: string }>;
  scheduleOptions: Array<{ label: string; summary: string; kind: "recurring" | "event" }>;
  model: {
    provider: string;
    model: string;
    configuredProviders: string[];
    enabledProviders: string[];
    needsSetup: boolean;
    providers: ProviderView[];
  };
  createdAt: string;
};

export type ProviderView = {
  id: string;
  label: string;
  secret: string;
  blurb: string;
  hint: string;
  defaultModel: string;
  defaultBaseUrl: string | null;
  requiresSecret: boolean;
  configured: boolean;
  enabled: boolean;
  selected: boolean;
};

function rosterRoleFor(meta: WorkspaceMeta, roleId: string): RosterRole | null {
  return agentRoleFor(meta, roleId);
}

function agentProviderInfo(meta: WorkspaceMeta, roleId: string): { provider: string; model: string } {
  try {
    return withTeam(meta.id, () => {
      if (!memberExists(roleId)) return { provider: "", model: "" };
      const member = readMember(roleId);
      return { provider: String(member.provider || ""), model: String(member.model || "") };
    });
  } catch {
    return { provider: "", model: "" };
  }
}

function chatIdFor(meta: WorkspaceMeta, roleId: string): string | null {
  return meta.chats[roleId] ?? null;
}

function lastActivityFor(meta: WorkspaceMeta, roleId: string): { at: string | null; label: string | null } {
  try {
    return withTeam(meta.id, () => {
      const chatId = meta.chats[roleId];
      let at: string | null = null;
      if (chatId) {
        const chat = listChatSummaries(roleId).find((c) => c.id === chatId);
        if (chat) at = chat.updated_at;
      }
      const last = memberLastActivity(roleId);
      if (last && (!at || last.at > at)) at = last.at;
      if (!at) return { at: null, label: null };
      if (last && last.at === at && last.kind === "execution") {
        return { at, label: last.workflow_name || "Workflow run" };
      }
      const chat = chatId ? listChatSummaries(roleId).find((c) => c.id === chatId) : null;
      return { at, label: chat?.title || "Chat" };
    });
  } catch {
    return { at: null, label: null };
  }
}

export function serializeAgent(meta: WorkspaceMeta, roleId: string): AgentView | null {
  const role = rosterRoleFor(meta, roleId);
  if (!role) return null;
  const info = agentProviderInfo(meta, roleId);
  const activity = lastActivityFor(meta, roleId);
  const allowedApps = meta.agent_apps[roleId] ?? role.apps;
  // Custom agents can be granted any connected app; catalog agents stay scoped
  // to their template's app set.
  const permittedApps = role.custom
    ? allowedApps
    : allowedApps.filter((appId) => role.apps.includes(appId));
  return {
    id: role.id,
    name: role.name,
    category: role.category,
    initials: role.initials,
    tone: role.tone,
    desc: role.desc,
    skills: role.skills,
    prompts: role.prompts,
    instructions: role.instructions,
    provider: info.provider,
    model: info.model,
    modelLabel: info.model ? `${info.provider}/${info.model}` : "",
    apps: permittedApps.filter((appId) => meta.apps[appId] === true),
    allowedApps,
    chatId: chatIdFor(meta, roleId),
    lastActive: activity.at,
    lastActiveLabel: activity.label,
    hired: true,
    custom: Boolean(role.custom),
  };
}

export function serializeBrain(meta: WorkspaceMeta, opts: { query?: string } = {}): BrainItemView[] {
  try {
    return withTeam(meta.id, () => {
      const listing = listMemories({
        scope: "all",
        query: opts.query?.trim() || null,
      });
      return listing.entries.map((entry) => {
        let content = entry.preview;
        try {
          const full = getMemory({
            scope: entry.scope,
            memberId: entry.member_id,
            id: entry.id,
          });
          if (full?.content) content = full.content;
        } catch {
          // fall back to the summary preview
        }
        return {
          id: entry.id,
          scope: entry.scope,
          memberId: entry.member_id,
          memberName: entry.member_name ?? null,
          title: entry.title || "Untitled",
          content,
          preview: entry.preview,
          tags: entry.tags ?? [],
          createdAt: entry.created_at,
          updatedAt: entry.updated_at,
        };
      });
    });
  } catch (err) {
    console.warn("[agents] brain listing failed:", err instanceof Error ? err.message : err);
    return [];
  }
}

export function serializeWorkspace(meta: WorkspaceMeta): WorkspaceView {
  const customRoles = Object.values(meta.custom_agents ?? {}).map(customAgentToRole);
  const roster = [
    ...listRoster().map((role) => agentRoleFor(meta, role.id) ?? role),
    ...customRoles,
  ];
  const apps = listApps();
  let modelInfo = {
    provider: "",
    model: "",
    configuredProviders: [] as string[],
    enabledProviders: [] as string[],
    needsSetup: true,
    providers: [] as ProviderView[],
  };
  try {
    modelInfo = withTeam(meta.id, () => {
      const team = readTeam();
      let configured: string[] = [];
      try {
        configured = listConfiguredEnabledProviders();
      } catch {
        configured = [];
      }
      const enabled = [...(team.settings?.enabled_providers ?? [])];
      const selectedProvider = String(team.settings?.default_provider || "");
      const providers: ProviderView[] = allProvidersCatalog().map((p) => {
        const id = p.id as ModelProvider;
        let configuredStatus = false;
        try {
          configuredStatus = isProviderConfigured(id);
        } catch {
          configuredStatus = false;
        }
        return {
          id: p.id,
          label: p.label,
          secret: p.secret,
          blurb: p.blurb,
          hint: p.hint,
          defaultModel: p.default_model,
          defaultBaseUrl: p.default_base_url,
          requiresSecret: p.requires_secret,
          configured: configuredStatus,
          enabled: enabled.includes(id),
          selected: selectedProvider === id,
        };
      });
      return {
        provider: selectedProvider,
        model: "",
        configuredProviders: configured,
        enabledProviders: enabled,
        // A hosted provider is what makes agents reply out of the box in a
        // standalone Agents deployment; local models need a running server.
        needsSetup: !configured.some((id) => id !== "local"),
        providers,
      };
    });
  } catch {
    // ignore
  }
  const firstAgent = meta.agents[0] ? agentProviderInfo(meta, meta.agents[0]) : null;
  if (firstAgent?.model) modelInfo.model = firstAgent.model;

  return {
    id: meta.id,
    name: meta.name,
    plan: meta.plan,
    credits: meta.credits,
    onboarded: meta.onboarded,
    maxAgents: maxAgentsForWorkspace(meta),
    creditCosts: CREDIT_COSTS,
    billing: billingSummary(meta),
    agents: meta.agents
      .map((roleId) => serializeAgent(meta, roleId))
      .filter((a): a is AgentView => Boolean(a)),
    apps: apps.map((app) => ({
      id: app.id,
      name: app.name,
      mark: app.mark,
      tone: app.tone,
      category: app.category,
      desc: app.desc,
      connected: meta.apps[app.id] === true,
      tools: app.tools,
    })),
    roster,
    automations: meta.automations.map((aut) => ({
      id: aut.id,
      name: aut.name,
      agent: aut.agent,
      agentName: agentNameFor(meta, aut.agent),
      schedule: aut.schedule,
      scheduleSummary: scheduleSummaryForLabel(aut.schedule),
      prompt: aut.prompt,
      enabled: aut.enabled,
      trigger: aut.trigger,
      event: aut.event ?? null,
      lastRun: aut.last_run,
      nextRunAt: aut.next_run_at,
      chatId: aut.chat_id,
      createdAt: aut.created_at,
    })),
    brain: serializeBrain(meta),
    activity: meta.activity,
    scheduleOptions: SCHEDULE_SPECS.map((s) => ({ label: s.label, summary: s.summary, kind: s.kind })),
    model: modelInfo,
    createdAt: meta.created_at,
  };
}

/** Lightweight re-read + serialize. */
export function workspaceViewFor(wsId: string): WorkspaceView | null {
  const meta = readWorkspace(wsId);
  return meta ? serializeWorkspace(meta) : null;
}
