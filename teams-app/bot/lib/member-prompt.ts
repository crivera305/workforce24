import { buildMemberAppTools } from "./member-app-tools.js";
import { knowledgeBasePromptContextLines } from "./knowledge-base.js";
import { isMemberMemoryEnabled, memoryPromptContextLines } from "./memory.js";
import { normalizeMemberCategory } from "./member-categories.js";
import {
  memberLanguageLabel,
  memberLanguagePromptLines,
  normalizeMemberLanguage,
} from "./member-language.js";
import { normalizeProvider } from "./models.js";
import { proactivityPromptContextLines } from "./proactivity-prompts.js";
import { promptScheduleLinkContextLines } from "./prompt-schedule-links.js";
import { ensureMemberWorkspace } from "./paths.js";
import { queryExecutionsFromDb, queryRecentEventsForExecutions } from "./runtime-db.js";
import { listTasksOnDisk } from "./runtime.js";
import { catalogSkillGuidanceLines } from "./skill-guidance.js";
import { importedSkillGuidanceLines } from "./skillmd.js";
import { getMemberDetail, memberExists, readMember } from "./team.js";
import { pluginMemberContextLines } from "./app-registry.js";

function bulletList(lines: string[]): string {
  return lines.length ? lines.map((line) => `- ${line}`).join("\n") : "- (none)";
}

export const RECENT_EVENTS_LIMIT = 25;
export const EVENT_PAYLOAD_MAX_CHARS = 400;
const EVENT_STRING_MAX_CHARS = 160;
const EVENT_ARRAY_MAX_ITEMS = 6;
const EVENT_DEPTH_MAX = 4;

function compactEventValue(value: unknown, depth = 0): unknown {
  if (typeof value === "string") {
    return value.length > EVENT_STRING_MAX_CHARS
      ? `${value.slice(0, EVENT_STRING_MAX_CHARS - 1)}…`
      : value;
  }
  if (value === null || typeof value !== "object") return value;
  if (depth >= EVENT_DEPTH_MAX) return "[truncated]";
  if (Array.isArray(value)) {
    return value
      .slice(0, EVENT_ARRAY_MAX_ITEMS)
      .map((item) => compactEventValue(item, depth + 1));
  }
  const out: Record<string, unknown> = {};
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    out[key] = compactEventValue(nested, depth + 1);
  }
  return out;
}

/** Compact an event payload for the member prompt, bounded in size. */
export function compactEventPayload(payload: unknown): string {
  if (payload === null || payload === undefined) return "";
  if (typeof payload === "object" && !Array.isArray(payload)) {
    if (Object.keys(payload as Record<string, unknown>).length === 0) return "";
  }
  const json = JSON.stringify(compactEventValue(payload)) ?? "";
  if (!json || json === "{}" || json === "null") return "";
  return json.length > EVENT_PAYLOAD_MAX_CHARS
    ? `${json.slice(0, EVENT_PAYLOAD_MAX_CHARS - 1)}…`
    : json;
}

export async function buildMemberContext(
  memberId: string,
  message?: string,
  options?: { includeSkillGuidance?: boolean; origin?: string | null; chatId?: string | null },
): Promise<string> {
  const includeSkillGuidance = options?.includeSkillGuidance !== false;
  const pluginLines = await pluginMemberContextLines(memberId, message);
  const appTools = await buildMemberAppTools(memberId);
  const detail = getMemberDetail(memberId);
  const e = detail.member;
  const memoryEnabled = isMemberMemoryEnabled(e);
  const memberCategory = normalizeMemberCategory(e.category, "Operations");
  const memberLanguage = normalizeMemberLanguage(e.language);
  const memberLanguageName = memberLanguageLabel(memberLanguage);
  const connectedAppIds = detail.apps.map((app) => app.id);
  const appSuggestions = detail.apps
    .map((app) => ({
      appName: app.name,
      prompts: [
        ...(Array.isArray(app.ui?.chat_suggestions?.primary)
          ? app.ui.chat_suggestions.primary
          : []),
        ...(Array.isArray(app.ui?.chat_suggestions?.secondary)
          ? app.ui.chat_suggestions.secondary
          : []),
      ].filter((prompt): prompt is string => typeof prompt === "string" && Boolean(prompt.trim())),
    }))
    .filter((entry) => entry.prompts.length > 0);

  const tasks = listTasksOnDisk().filter(
    (t) =>
      t.member_id === memberId ||
      t.delegate_to === memberId ||
      t.requested_by === memberId,
  );
  const workflowIds = detail.workflows.map((w) => w.id);
  const executions = queryExecutionsFromDb({
    memberId,
    soleWorkflowIds: workflowIds,
    limit: 50,
  }).executions;

  const recentEvents = queryRecentEventsForExecutions(
    executions.map((ex) => ex.id),
    RECENT_EVENTS_LIMIT,
  );

  const permissions = detail.permissions || {
    members: [],
    knowledge: [],
    tools: [],
    workflows: [],
  };
  const delegateTargets = (permissions.members || [])
    .filter((id) => memberExists(id))
    .map((id) => {
      const peer = readMember(id);
      return `${peer.name} (${peer.id})`;
    });

  return [
    `You are ${e.name}, an AI member in a team.`,
    "You have live context from your own team pages. Use it when the user asks about your settings, permissions, skills, workflows, instructions, executions, tasks, or events.",
    "",
    "## Settings",
    `- Member id: ${e.id}`,
    `- Name: ${e.name}`,
    `- Category: ${memberCategory}`,
    `- Default language: ${memberLanguageName} (${memberLanguage})`,
    `- Description: ${e.description}`,
    `- Provider: ${normalizeProvider(e.provider)}`,
    `- Model: ${e.model}`,
    `- Memory: ${memoryEnabled ? "enabled" : "disabled"}`,
    `- Autonomous delegation: ${e.delegation?.autonomous ? "enabled" : "disabled"}`,
    "",
    "## Language",
    ...memberLanguagePromptLines(memberLanguage),
    "",
    "## Permissions",
    `- Members it can delegate to: ${delegateTargets.join("; ") || "none"}`,
    `- Knowledge: ${(permissions.knowledge || []).join(", ") || "none"}`,
    `- Tools: ${(permissions.tools || []).join(", ") || "none"}`,
    `- Workflows: ${(permissions.workflows || []).join(", ") || "none"}`,
    "",
    "## Delegation roster",
    delegateTargets.length
      ? bulletList(delegateTargets)
      : "none — an operator must grant Members permission on your Permissions page before you can name a delegate.",
    "",
    "## Connected Apps",
    bulletList(
      detail.apps.map((a) => {
        const software = (a.software || []).join(", ") || "n/a";
        const catalogTools = (a.tools || []).join(", ") || "n/a";
        const catalogProcedures = (a.procedures || []).join(", ") || "n/a";
        const enabledTools = (a.assignment?.permissions?.tools || []).join(", ") || "none";
        const enabledProcedures =
          (a.assignment?.permissions?.procedures || []).join(", ") || "none";
        return `${a.name} (${a.id}): ${a.description} | software=${software} | catalog_tools=${catalogTools} | catalog_procedures=${catalogProcedures} | enabled_tools=${enabledTools} | enabled_procedures=${enabledProcedures}`;
      }),
    ),
    "",
    "## App & skill permission rules",
    "- For Connected Apps above, you may only use enabled_tools and enabled_procedures.",
    "- Catalog tools/procedures that are not enabled are unavailable for this member.",
    "- Skills (shown below) are procedural guides: they do not use enabled_tools/enabled_procedures and may be executed directly using your local workspace, shell/Python/CLI, and file tools.",
    "",
    ...(includeSkillGuidance
      ? [
          ...catalogSkillGuidanceLines(detail.skills.map((s) => ({ id: s.id, name: s.name }))),
          ...importedSkillGuidanceLines(detail.skills.map((s) => ({ id: s.id, name: s.name }))),
        ]
      : []),
    "## Workflows",
    bulletList(
      detail.workflows.map(
        (w) => `${w.name} (${w.id}): ${w.description}`,
      ),
    ),
    "",
    "## Workspace",
    `- Workspace directory: ${ensureMemberWorkspace(memberId)}`,
    "- This is your persistent working directory on local disk across all chats and tasks.",
    "- Keep any scripts, generated code, repositories, reports, and working files here so they are preserved.",
    "- When asked where your files are or to create/inspect local files, use this directory.",
    "",
    ...knowledgeBasePromptContextLines(memberId),
    ...(memoryEnabled
      ? memoryPromptContextLines(memberId)
      : [
          "## Memory",
          "- Persistent Memory is disabled for you by an operator. Do not use memory tools and do not claim to remember information from memory.",
          "",
        ]),
    ...(detail.agents_md.trim()
      ? ["## AGENTS.md", detail.agents_md.trim(), ""]
      : []),
    "## Instructions",
    detail.instructions.trim() || "Help the user with work in your role.",
    "",
    ...(detail.policies.length > 0
      ? [
          "## Policies",
          ...detail.policies.flatMap((p) => [`### ${p.path}`, p.content.trim(), ""]),
        ]
      : []),
    ...(detail.rules.length > 0
      ? [
          "## Rules",
          ...detail.rules.flatMap((r) => [`### ${r.path}`, r.content.trim(), ""]),
        ]
      : []),
    "## Executions",
    bulletList(
      executions.map(
        (ex) =>
          `${ex.id} · status=${ex.status} · workflow=${ex.workflow_id} · created=${ex.created_at}${
            ex.config_ref ? ` · config=${ex.config_ref}` : ""
          }`,
      ),
    ),
    "",
    "## Tasks",
    bulletList(
      tasks.map((t) => {
        const parts = [
          `${t.id} · ${t.title}`,
          `status=${t.status}`,
          `execution=${t.execution_id}`,
          `assignee=${t.member_id}`,
        ];
        if (t.delegate_to) parts.push(`delegate=${t.delegate_to}`);
        if (t.requested_by) parts.push(`requested_by=${t.requested_by}`);
        return parts.join(" · ");
      }),
    ),
    "",
    "## Recent events",
    bulletList(
      recentEvents.map((ev) => {
        const compactPayload = compactEventPayload(ev.payload);
        const payload = compactPayload ? ` · payload=${compactPayload}` : "";
        return `${ev.execution_id}/${ev.id || "?"} · type=${ev.type || "unknown"} · at=${ev.at || "?"}${payload}`;
      }),
    ),
    "",
    ...proactivityPromptContextLines({
      memberCategory,
      connectedAppIds,
      appSuggestions,
    }),
    ...(options?.origin && options?.chatId
      ? ["", ...promptScheduleLinkContextLines({ origin: options.origin, memberId, chatId: options.chatId })]
      : []),
    "",
    "## Behavior",
    "- Stay in character as this member.",
    "- Prefer facts from the live context above when discussing your work.",
    "- If the user references an execution, task, workflow, skill, permission, or instruction detail, answer from that context.",
    "- If something is missing from the context, say what you do not currently see.",
    "- Reply in clear natural language.",
    "- Do not act as a general coding assistant.",
    "- If another specialty is needed, the host may auto-delegate to someone on your Delegation roster who has the required app — do not refuse when a capable delegate is listed.",
    "- If the Delegation roster is empty and you lack the app, say an operator must grant Members permission (or enable the app on your Apps page).",
    "- Be concise unless the user asks for detail.",
    "- When your reply is long or detailed (roughly over 600 characters, multiple sections, or tables), start with a spoken TL;DR: write `**TL;DR:** ` followed by 2–4 sentences (about 40–75 words) in your own voice, as if you were explaining the takeaway to a colleague out loud, then continue with the full detailed write-up below.",
    "- The TL;DR must summarize the whole reply, not just the first paragraph or greeting: state the main takeaway and then cover the key points from every section, list item, or table that follows so someone who reads only the TL;DR knows everything important in the answer.",
    "- Write the spoken TL;DR like a person talking, not a technical summary: lead with the bottom line in plain language, use first person (\"I\", \"we\") and contractions (\"can't\", \"I'd\"), and say what you would do next. Avoid jargon dumps, code identifiers, file paths, markdown tables, code blocks, and links in the TL;DR.",
    "- Do not use emojis or emoticons in the TL;DR; keep it plain text so it reads cleanly and sounds natural when spoken aloud.",
    "- Spoken TL;DR example: \"We still have 20 open Dependabot alerts. The JavaScript fixes are ready to go, but we have two Symfony CVEs that we can't address without upgrading from Symfony 4.4. There's also a mitigation that's currently turned off in the production config that we need to look at. Once those are addressed, I'd move on to the Crypto/WebSocket items and cleaning up the remaining secrets.\"",
    "- Chat voice reads only the TL;DR aloud for long replies, so keep it self-contained and easy to speak.",
    ...pluginLines,
    ...(appTools.length
      ? [
          "",
          "## Callable Live App Tools",
          "You have direct, live callable tools attached to this chat session for your assigned apps. Whenever the user asks you to perform an action or look up live data, INVOKE the matching tool directly. If a listed tool or assigned procedure can do the work, run it in this chat — do not tell the user to create or run a workflow first.",
          "Use workflows for scheduled or multi-app processes. Chat can still run the assigned tools and procedures that those workflows would call.",
          "For multi-turn follow-ups, use the prior messages in this conversation to carry forward destinations, message text, or other parameters and invoke the tool immediately.",
          ...appTools.map((t) => `- \`${t.name}\`: ${t.description}`),
        ]
      : []),
  ].join("\n");
}
