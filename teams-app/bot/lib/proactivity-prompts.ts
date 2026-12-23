import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MEMBER_CATEGORIES } from "./member-categories.js";
import { catalogRoot } from "./paths.js";

export type ProactivityPrompt = {
  id: string;
  title: string;
  prompt: string;
  category: string;
  tags: string[];
  recommended?: boolean;
  apps?: string[];
};

let cachedPrompts: ProactivityPrompt[] | null = null;

/** Canonical proactive prompt library shared with the chat prompt picker. */
export function loadProactivityPrompts(): ProactivityPrompt[] {
  if (cachedPrompts) return cachedPrompts;
  const raw = readFileSync(join(catalogRoot, "proactivity-prompts.json"), "utf8");
  const parsed = JSON.parse(raw) as unknown;
  if (!Array.isArray(parsed)) {
    throw new Error("catalog/proactivity-prompts.json must contain an array.");
  }
  cachedPrompts = parsed.filter(
    (item): item is ProactivityPrompt =>
      Boolean(item) &&
      typeof item === "object" &&
      typeof (item as ProactivityPrompt).id === "string" &&
      typeof (item as ProactivityPrompt).title === "string" &&
      typeof (item as ProactivityPrompt).prompt === "string",
  );
  return cachedPrompts;
}

function normalizeAppIds(appIds: Iterable<string>): Set<string> {
  const ids = new Set<string>();
  for (const id of appIds) {
    const trimmed = String(id || "").trim();
    if (trimmed) ids.add(trimmed);
  }
  return ids;
}

/** Required app ids that the member has not connected. */
export function proactivityPromptMissingApps(
  item: ProactivityPrompt,
  connectedAppIds: Iterable<string>,
): string[] {
  const required = Array.isArray(item.apps)
    ? item.apps.map((appId) => String(appId || "").trim()).filter(Boolean)
    : [];
  if (!required.length) return [];
  const connected = normalizeAppIds(connectedAppIds);
  return required.filter((appId) => !connected.has(appId));
}

/** Prompts whose required apps are all connected to the member. */
export function eligibleProactivityPrompts(
  connectedAppIds: Iterable<string>,
): ProactivityPrompt[] {
  const ids = [...normalizeAppIds(connectedAppIds)];
  return loadProactivityPrompts().filter(
    (item) => proactivityPromptMissingApps(item, ids).length === 0,
  );
}

function sortPrompts(items: ProactivityPrompt[]): ProactivityPrompt[] {
  return [...items].sort(
    (a, b) =>
      Number(Boolean(b.recommended)) - Number(Boolean(a.recommended)) ||
      String(a.title).localeCompare(String(b.title)),
  );
}

function formatPromptLine(item: ProactivityPrompt): string {
  const recommended = item.recommended ? "[Recommended] " : "";
  const apps =
    Array.isArray(item.apps) && item.apps.length
      ? ` (apps: ${item.apps.join(", ")})`
      : "";
  const tags =
    Array.isArray(item.tags) && item.tags.length
      ? ` [tags: ${item.tags.join(", ")}]`
      : "";
  return `- [id: ${item.id}] ${recommended}${item.title} — "${item.prompt}"${apps}${tags}`;
}

function formatCompactPromptLine(item: ProactivityPrompt): string {
  const recommended = item.recommended ? "[Recommended] " : "";
  return `- [id: ${item.id}] ${recommended}${item.title}`;
}

/**
 * Context lines that make the member aware of the prompt cards available to
 * the operator in chat, already filtered to the member's category and apps.
 */
export function proactivityPromptContextLines(args: {
  memberCategory: string;
  connectedAppIds: string[];
  appSuggestions?: Array<{ appName: string; prompts: string[] }>;
}): string[] {
  const eligible = eligibleProactivityPrompts(args.connectedAppIds);
  if (!eligible.length) return [];
  const tailored = sortPrompts(eligible.filter((item) => item.category === args.memberCategory));
  const rest = eligible.filter((item) => item.category !== args.memberCategory);
  const categoryOrder = [...MEMBER_CATEGORIES, ...new Set(rest.map((item) => item.category))];
  const otherCategories = [...new Set(rest.map((item) => item.category))].sort(
    (a, b) => categoryOrder.indexOf(a) - categoryOrder.indexOf(b),
  );

  const lines: string[] = [
    "## Available Prompts",
    "The operator's chat UI offers these one-click prompt cards for you. Use this list when the user asks which prompts you have, which proactive prompts to run, or in what order to run them, and explain a sensible sequence. When the user clicks or quotes one of these prompts, carry it out.",
    "Each prompt below includes an `[id: ...]` value; use it as `schedule_prompt_id` when linking a suggested schedule to that prompt.",
    `- Prompt cards shown by default: tailored to your category (${args.memberCategory})`,
    "- Prompts requiring apps you have not connected are excluded.",
    "",
  ];

  if (tailored.length) {
    lines.push(
      `### Proactivity prompts tailored to ${args.memberCategory} (${tailored.length})`,
      ...tailored.map(formatPromptLine),
      "",
    );
  }

  if (otherCategories.length) {
    lines.push(
      "### Other proactivity prompts available to you (compact titles; full prompt text arrives when the operator selects or quotes one in chat)",
    );
    for (const category of otherCategories) {
      const items = sortPrompts(rest.filter((item) => item.category === category));
      lines.push(
        `#### ${category} (${items.length})`,
        ...items.map(formatCompactPromptLine),
      );
    }
    lines.push("");
  }

  const suggestions = (args.appSuggestions || []).filter(
    (entry) => entry.prompts.length > 0,
  );
  if (suggestions.length) {
    lines.push(
      "### Connected app suggested prompts",
      ...suggestions.map(
        (entry) => `- ${entry.appName}: ${entry.prompts.map((p) => `"${p}"`).join("; ")}`,
      ),
      "",
    );
  }

  lines.push(
    "### Workspace actions",
    '- Inspect workspace files — "List the files in your workspace and summarize what you find."',
    '- Read a workspace file — "Read the workspace file <path>"',
    '- Create or update a file — "Create a workspace file named <name> ..."',
    '- Run a workspace command — "Run this command in your workspace: <command>"',
  );

  return lines;
}
