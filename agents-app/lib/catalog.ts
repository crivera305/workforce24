import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { extrasDir } from "./config.js";
import { listMarketplaceMembers, type MarketplaceMember } from "../../teams-app/bot/lib/marketplace-store.js";
import { listApps as listTeamApps, readApp } from "../../teams-app/bot/lib/team/catalog.js";
import { computeRecurringNextRunAt } from "../../teams-app/bot/lib/schedules.js";

export type RosterRole = {
  id: string;
  name: string;
  category: string;
  initials: string;
  tone: string;
  desc: string;
  skills: string[];
  apps: string[];
  prompts: string[];
  instructions: string;
  /** True when the agent was created by the workspace owner (not a catalog template). */
  custom?: boolean;
};

/** A user-created, standalone agent stored on the workspace (Sintra-style). */
export type CustomAgentDef = {
  id: string;
  name: string;
  category: string;
  tone: string;
  initials: string;
  desc: string;
  skills: string[];
  prompts: string[];
  apps: string[];
  instructions: string;
  created_at: string;
  updated_at: string;
};

export const CUSTOM_AGENT_TONES = [
  "clay",
  "sky",
  "sage",
  "violet",
  "rose",
  "sand",
  "teal",
  "stone",
  "plum",
  "slate",
] as const;

const CUSTOM_CATEGORY_TONES: Record<string, string> = {
  Marketing: "rose",
  Support: "sky",
  Sales: "sage",
  Engineering: "violet",
  Finance: "sand",
  Operations: "teal",
  Data: "slate",
  Team: "plum",
};

export function defaultToneForCategory(category: string): string {
  return CUSTOM_CATEGORY_TONES[category] || "stone";
}

type RosterExtra = Partial<RosterRole> & { id: string };
type AppExtra = {
  id: string;
  name: string;
  mark: string;
  tone: string;
  category: string;
  desc: string;
};

export type AppCatalogItem = {
  id: string;
  name: string;
  mark: string;
  tone: string;
  category: string;
  desc: string;
  tools: string[];
  procedures: string[];
  inCatalog: boolean;
};

function readExtras<T>(fileName: string): T[] {
  const path = join(extrasDir, fileName);
  if (!existsSync(path)) return [];
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8"));
    return Array.isArray(parsed) ? (parsed as T[]) : [];
  } catch {
    return [];
  }
}

const ROSTER_EXTRAS = readExtras<RosterExtra>("roster-extras.json");
const APPS_EXTRAS = readExtras<AppExtra>("apps-extras.json");

export function initialsFor(name: string): string {
  const parts = name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2);
  if (!parts.length) return "AI";
  return parts.map((p) => p[0]!.toUpperCase()).join("");
}

const CATEGORY_TONES: Record<string, string> = {
  Marketing: "rose",
  Support: "blue",
  Sales: "emerald",
  Engineering: "violet",
  Finance: "amber",
  Operations: "cyan",
};

let cachedMarketplace: MarketplaceMember[] | null = null;

function marketplaceMembers(): MarketplaceMember[] {
  if (cachedMarketplace) return cachedMarketplace;
  try {
    cachedMarketplace = listMarketplaceMembers();
  } catch {
    cachedMarketplace = [];
  }
  return cachedMarketplace;
}

/** Refresh marketplace cache (used by tests and after catalog changes). */
export function clearCatalogCaches(): void {
  cachedMarketplace = null;
}

let cachedRoster: RosterRole[] | null = null;

export function listRoster(): RosterRole[] {
  if (cachedRoster) return cachedRoster;
  const marketplaceById = new Map(marketplaceMembers().map((m) => [m.id, m]));
  const extrasById = new Map(ROSTER_EXTRAS.map((r) => [r.id, r]));
  const orderedIds = [
    ...ROSTER_EXTRAS.map((r) => r.id).filter((id) => marketplaceById.has(id)),
    ...marketplaceMembers()
      .map((m) => m.id)
      .filter((id) => !extrasById.has(id)),
  ];
  const uniqueIds = [...new Set(orderedIds)];
  cachedRoster = uniqueIds.map((id) => {
    const member = marketplaceById.get(id)!;
    const extra = extrasById.get(id);
    const name = extra?.name || member.name || id;
    const category = extra?.category || "Operations";
    return {
      id,
      name,
      category,
      initials: extra?.initials || initialsFor(name),
      tone: extra?.tone || CATEGORY_TONES[category] || "stone",
      desc: extra?.desc || member.description || "",
      skills: Array.isArray(extra?.skills) ? extra!.skills : (member.skills ?? []),
      apps: Array.isArray(extra?.apps) ? extra!.apps : (member.apps ?? []),
      prompts: Array.isArray(extra?.prompts) ? extra!.prompts : [],
      instructions: extra?.instructions || "",
    };
  });
  return cachedRoster;
}

export function getRosterRole(roleId: string): RosterRole | null {
  const id = String(roleId || "").trim();
  if (!id) return null;
  return listRoster().find((role) => role.id === id) ?? null;
}

export function roleName(roleId: string): string {
  return getRosterRole(roleId)?.name ?? roleId;
}

export function customAgentToRole(def: CustomAgentDef): RosterRole {
  return {
    id: def.id,
    name: def.name,
    category: def.category,
    initials: def.initials || initialsFor(def.name),
    tone: def.tone || defaultToneForCategory(def.category),
    desc: def.desc,
    skills: def.skills ?? [],
    apps: def.apps ?? [],
    prompts: def.prompts ?? [],
    instructions: def.instructions,
    custom: true,
  };
}

/** Resolve an agent id against the workspace's custom agents first, then the catalog roster. */
export function resolveAgentRole(
  roleId: string,
  customAgents?: Record<string, CustomAgentDef>,
): RosterRole | null {
  const custom = customAgents?.[roleId];
  if (custom) return customAgentToRole(custom);
  return getRosterRole(roleId);
}

export function listApps(): AppCatalogItem[] {
  const extrasById = new Map(APPS_EXTRAS.map((a) => [a.id, a]));
  let teamApps: ReturnType<typeof listTeamApps> = [];
  try {
    teamApps = listTeamApps();
  } catch {
    teamApps = [];
  }
  const teamById = new Map(teamApps.map((a) => [a.id, a]));
  const orderedIds = [
    ...APPS_EXTRAS.map((a) => a.id).filter((id) => teamById.has(id)),
    ...teamApps.map((a) => a.id).filter((id) => !extrasById.has(id)),
  ];
  return [...new Set(orderedIds)].map((id) => {
    const summary = teamById.get(id);
    const extra = extrasById.get(id);
    return {
      id,
      name: extra?.name || summary?.name || id,
      mark: extra?.mark || initialsFor(summary?.name || id).slice(0, 1),
      tone: extra?.tone || "stone",
      category: extra?.category || "App",
      desc: extra?.desc || summary?.description || "",
      tools: summary?.tools ?? [],
      procedures: summary?.procedures ?? [],
      inCatalog: Boolean(summary),
    };
  });
}

export function getAppCatalogItem(appId: string): AppCatalogItem | null {
  return listApps().find((app) => app.id === appId) ?? null;
}

/** Permissions to grant when assigning an app to a member. */
export function appAssignmentFor(appId: string): { tools: string[]; procedures: string[] } | null {
  const summary = readApp(appId);
  if (!summary) return null;
  return { tools: [...summary.tools], procedures: [...summary.procedures] };
}

// ---------------------------------------------------------------------------
// Automation schedule labels (matches the Agents UI select options)
// ---------------------------------------------------------------------------

export type ScheduleSpec =
  | { kind: "recurring"; label: string; days: number[]; time: string; summary: string }
  | { kind: "event"; label: string; event: string; summary: string };

export const SCHEDULE_SPECS: ScheduleSpec[] = [
  {
    kind: "recurring",
    label: "Every weekday at 9:00",
    days: [1, 2, 3, 4, 5],
    time: "09:00",
    summary: "Weekdays · 9:00 AM",
  },
  {
    kind: "recurring",
    label: "Every Monday at 8:00",
    days: [1],
    time: "08:00",
    summary: "Mondays · 8:00 AM",
  },
  {
    kind: "recurring",
    label: "Every Friday at 16:00",
    days: [5],
    time: "16:00",
    summary: "Fridays · 4:00 PM",
  },
  {
    kind: "event",
    label: "On new HubSpot ticket",
    event: "hubspot.ticket.created",
    summary: "Event · hubspot.ticket.created",
  },
  {
    kind: "event",
    label: "On new GitHub Dependabot alert",
    event: "github.dependabot.alert",
    summary: "Event · github.dependabot.alert",
  },
  {
    kind: "event",
    label: "On a Slack mention",
    event: "slack.mention",
    summary: "Event · slack.mention",
  },
];

export const DEFAULT_SCHEDULE_LABEL = SCHEDULE_SPECS[0]!.label;

export function resolveScheduleSpec(label: string): ScheduleSpec {
  const wanted = String(label || "").trim().toLowerCase();
  const match = SCHEDULE_SPECS.find((spec) => spec.label.toLowerCase() === wanted);
  if (match) return match;
  // Accept the display summary ("Weekdays · 9:00 AM") as well.
  const summaryMatch = SCHEDULE_SPECS.find((spec) => spec.summary.toLowerCase() === wanted);
  return summaryMatch ?? SCHEDULE_SPECS[0]!;
}

export function localTimezoneOffsetMinutes(fromMs: number = Date.now()): number {
  // JS getTimezoneOffset is minutes west of UTC; schedules expect minutes east.
  return -new Date(fromMs).getTimezoneOffset();
}

export function nextRunAtForLabel(label: string, fromMs: number = Date.now()): string | null {
  const spec = resolveScheduleSpec(label);
  if (spec.kind !== "recurring") return null;
  const next = computeRecurringNextRunAt({
    interval_minutes: 1440,
    days_of_week: spec.days,
    time_of_day: spec.time,
    timezone_offset_minutes: localTimezoneOffsetMinutes(fromMs),
  }, fromMs);
  return next;
}

export function scheduleSummaryForLabel(label: string): string {
  return resolveScheduleSpec(label).summary;
}

// ---------------------------------------------------------------------------
// Defaults seeded into new workspaces
// ---------------------------------------------------------------------------

export function defaultBrainEntries(workspaceName: string): Array<{ title: string; tag: string; body: string }> {
  const company = workspaceName.trim() || "your business";
  return [
    {
      title: "Company overview",
      tag: "Company",
      body: `${company} — what we sell, who we serve, and the metrics that matter each week. Edit this Brain note so every agent shares the same context.`,
    },
    {
      title: "Voice & tone",
      tag: "Brand",
      body: "Direct, helpful, no fluff. Lead with the outcome, keep sentences short, and always include a clear next step.",
    },
    {
      title: "Operating rules",
      tag: "Ops",
      body: "Agents draft first and ask before anything irreversible. Every outbound message needs a human review until you say otherwise.",
    },
  ];
}

export function starterPromptForRole(role: RosterRole): { name: string; prompt: string } {
  const firstPrompt = role.prompts.find((p) => p.trim()) || "";
  if (firstPrompt.trim()) {
    return { name: `${role.name} · daily brief`, prompt: firstPrompt.trim() };
  }
  return {
    name: `${role.name} · daily check-in`,
    prompt: `Review my priorities for ${role.name.toLowerCase()} work today and summarize the top three actions I should take.`,
  };
}
