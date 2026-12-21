import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join, resolve, sep } from "node:path";
import { Agent, type SDKCustomTool, type SDKJsonValue } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import {
  buildAiAnalytics,
  expandCumulativeCostsToDeltas,
  resolveProviderCostUsd,
  type AiStepAnalytics,
} from "./ai-analytics.js";
import { runAnthropicChat, runDeepSeekChat, runLocalChat, runOpenAiChat } from "./external-chat.js";
import { getHarnessAdapter, resolveHarnessForProvider } from "./harness/registry.js";
import type { HarnessConnection, HarnessEvent, HarnessToolCall } from "./harness/types.js";
import { PROVIDER_IDS, type ModelProvider } from "./providers.js";
import { buildMemberAppTools } from "./member-app-tools.js";
import { appendMemberLog } from "./member-logs.js";
import { resolveLocalChatTarget } from "./local-backends.js";
import { cursorModelSelection, defaultModelForProvider, normalizeProvider } from "./models.js";
import { importedSkillGuidanceLines } from "./skillmd.js";
import { catalogSkillGuidanceLines } from "./skill-guidance.js";
import { normalizeMemberCategory } from "./member-categories.js";
import { proactivityPromptContextLines } from "./proactivity-prompts.js";
import { buildReplyTldr } from "./reply-tldr.js";
import { memberExists, getMemberDetail, readMember } from "./team.js";
import {
  getProviderRuntimeSettings,
  listConfiguredEnabledProviders,
  listEnabledProviders,
  listProviderPriority,
  resolveSecret,
} from "./team-settings.js";
import { ensureMemberWorkspace, memberChatsDir, teamPaths } from "./paths.js";
import { listExecutionDirs, listTasksOnDisk, readExecution } from "./runtime.js";
import {
  deleteChatSummaryFromDb,
  listChatSummariesFromDb,
  queryExecutionsFromDb,
  queryRecentEventsForExecutions,
  upsertChatSummaryInDb,
  type ChatSummaryRow,
} from "./runtime-db.js";
import { readYamlFile } from "./yaml.js";
import {
  pluginMemberContextLines,
  runPluginAfterMemberTurn,
  tryPluginHostChat,
} from "./app-registry.js";

export type ChatToolCall = HarnessToolCall;
export type ChatStreamEvent = HarnessEvent;

export type ChatMessage = {
  role: "user" | "assistant";
  content: string;
  at: string;
  /** Concise TL;DR spoken by chat voice (and shown at the top of long replies). */
  tldr?: string;
  tool_calls?: ChatToolCall[];
  analytics?: AiStepAnalytics;
  /** Workflow / webhook execution that produced this turn, when known. */
  execution_id?: string | null;
  workflow_id?: string | null;
  step_id?: string | null;
};

export type ChatSession = {
  id: string;
  member_id: string;
  agent_id: string | null;
  title: string;
  created_at: string;
  updated_at: string;
  messages: ChatMessage[];
  /** Originating execution for workflow / webhook chats. */
  execution_id?: string | null;
  workflow_id?: string | null;
  source?: "chat" | "workflow" | "webhook" | "slack";
  /**
   * Last agent-level cumulative cost (USD) seen from Cursor `getUsage().cost`.
   * Used to derive per-turn deltas when a per-run cost is unavailable.
   */
  cursor_agent_cost_usd?: number | null;
};

export type ChatAttribution = {
  execution_id?: string | null;
  workflow_id?: string | null;
  step_id?: string | null;
  source?: ChatSession["source"];
};

function requireApiKey(): string {
  const fromTeam = resolveSecret("CURSOR_API_KEY");
  if (fromTeam) return fromTeam;
  const resolved = resolveApiKeySync({});
  if (resolved?.apiKey) return resolved.apiKey;
  throw new Error(
    "Cursor auth required to chat with members. Add CURSOR_API_KEY in Team Settings, run `npx @grok/agent-sdk login`, or set CURSOR_API_KEY.",
  );
}

function chatsRoot(memberId: string): string {
  return memberChatsDir(memberId);
}

function chatPath(memberId: string, chatId: string): string {
  return join(chatsRoot(memberId), `${chatId}.json`);
}

function writeJson(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2), "utf8");
  renameSync(tmp, path);
}

function newChatId(): string {
  const stamp = new Date().toISOString().replace(/[-:TZ.]/g, "").slice(0, 14);
  const rand = Math.random().toString(36).slice(2, 6);
  return `chat-${stamp}-${rand}`;
}

export function listChats(memberId: string): ChatSession[] {
  const root = chatsRoot(memberId);
  if (!existsSync(root)) return [];
  return readdirSync(root)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(join(root, f), "utf8")) as ChatSession)
    .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
}

export function listChatSummaries(memberId: string): ChatSummaryRow[] {
  return listChatSummariesFromDb(memberId);
}

function resolveTurnExecutionAttribution(args: {
  chat: ChatSession;
  message: ChatMessage;
  chatExecutionIndex: Map<
    string,
    { execution_id: string; workflow_id: string | null; step_id: string | null }
  >;
  nearbyExecutions: Array<{ id: string; workflow_id: string; created_at: string }>;
}): {
  execution_id: string | null;
  workflow_id: string | null;
  step_id: string | null;
  attribution: "stored" | "event" | "inferred" | "none";
} {
  const fromMessage = args.message.execution_id || null;
  const fromChat = args.chat.execution_id || null;
  const fromIndex = args.chatExecutionIndex.get(args.chat.id) || null;
  if (fromMessage || fromChat) {
    return {
      execution_id: fromMessage || fromChat,
      workflow_id: args.message.workflow_id || args.chat.workflow_id || fromIndex?.workflow_id || null,
      step_id: args.message.step_id || fromIndex?.step_id || null,
      attribution: "stored",
    };
  }
  if (fromIndex) {
    return {
      execution_id: fromIndex.execution_id,
      workflow_id: fromIndex.workflow_id,
      step_id: fromIndex.step_id,
      attribution: "event",
    };
  }
  const chatMs = Date.parse(args.chat.created_at);
  if (Number.isFinite(chatMs)) {
    const candidates = args.nearbyExecutions.filter((ex) => {
      const exMs = Date.parse(ex.created_at);
      if (!Number.isFinite(exMs)) return false;
      const delta = chatMs - exMs;
      return delta >= -1000 && delta <= 15_000;
    });
    if (candidates.length === 1) {
      return {
        execution_id: candidates[0].id,
        workflow_id: candidates[0].workflow_id,
        step_id: null,
        attribution: "inferred",
      };
    }
  }
  return {
    execution_id: null,
    workflow_id: args.chat.workflow_id || null,
    step_id: null,
    attribution: "none",
  };
}

export function getMemberAnalytics(memberId: string, opts?: { since?: string }) {
  const sinceRaw = typeof opts?.since === "string" ? opts.since.trim() : "";
  const sinceMs = sinceRaw ? Date.parse(sinceRaw) : Number.NaN;
  const hasSince = Number.isFinite(sinceMs);
  const withinWindow = (at: string | undefined): boolean => {
    if (!hasSince) return true;
    const parsed = Date.parse(String(at ?? ""));
    return !Number.isFinite(parsed) || parsed >= sinceMs;
  };
  const chats = listChats(memberId);
  const turns: Array<{
    at: string;
    chat_id: string;
    chat_title: string;
    execution_id: string | null;
    workflow_id: string | null;
    step_id: string | null;
    attribution: "stored" | "event" | "inferred" | "none";
    provider: string;
    model: string;
    duration_ms: number | null;
    cost_usd: number | null;
    cost_source: string;
    usage: {
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
    };
  }> = [];

  let inputTokens = 0;
  let outputTokens = 0;
  let cacheReadTokens = 0;
  let cacheWriteTokens = 0;
  let reasoningTokens = 0;
  let totalTokens = 0;
  let totalCostUsd = 0;
  let pricedTurns = 0;
  let totalDurationMs = 0;
  let timedTurns = 0;

  const byModel = new Map<
    string,
    {
      provider: string;
      model: string;
      turns: number;
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      reasoning_tokens: number;
      total_tokens: number;
      cost_usd: number;
      priced_turns: number;
    }
  >();

  const byExecution = new Map<
    string,
    {
      execution_id: string;
      workflow_id: string | null;
      turns: number;
      total_tokens: number;
      cost_usd: number;
      priced_turns: number;
    }
  >();

  // Index execution event payloads that already stored chat_id, plus nearby executions for inference.
  const chatExecutionIndex = new Map<
    string,
    { execution_id: string; workflow_id: string | null; step_id: string | null }
  >();
  const nearbyExecutions: Array<{ id: string; workflow_id: string; created_at: string }> = [];
  try {
    const detail = getMemberDetail(memberId);
    const memberWorkflowIds = new Set((detail.workflows || []).map((w) => w.id));
    const executionsRoot = teamPaths().executionsRoot;
    for (const dirName of listExecutionDirs()) {
      let execution: { id: string; workflow_id: string; created_at: string };
      try {
        execution = readExecution(dirName);
      } catch {
        continue;
      }
      if (!memberWorkflowIds.has(execution.workflow_id)) continue;
      nearbyExecutions.push({
        id: execution.id,
        workflow_id: execution.workflow_id,
        created_at: execution.created_at,
      });
      const eventsDir = join(executionsRoot, dirName, "events");
      if (!existsSync(eventsDir)) continue;
      for (const file of readdirSync(eventsDir)) {
        if (!file.endsWith(".yaml")) continue;
        try {
          const ev = readYamlFile<{ payload?: Record<string, unknown> }>(join(eventsDir, file));
          const payload = (ev.payload || {}) as Record<string, unknown>;
          const chatId = typeof payload.chat_id === "string" ? payload.chat_id : null;
          if (!chatId || chatExecutionIndex.has(chatId)) continue;
          chatExecutionIndex.set(chatId, {
            execution_id: execution.id,
            workflow_id: execution.workflow_id,
            step_id: typeof payload.step_id === "string" ? payload.step_id : null,
          });
        } catch {
          // skip unreadable event
        }
      }
    }
  } catch {
    // Attribution enrichment is best-effort.
  }

  for (const chat of chats) {
    const assistantMsgs = (chat.messages || []).filter(
      (msg) => msg.role === "assistant" && msg.analytics,
    );
    // Older Cursor runs stored agent-level cumulative cost on every turn.
    // Expand those series to per-turn deltas so tables and execution rollups
    // don't triangular-sum the same spend.
    const adjustedCosts = expandCumulativeCostsToDeltas(
      assistantMsgs.map((msg) => {
        const a = msg.analytics!;
        return a.cost_source === "provider" ? a.cost_usd : null;
      }),
    );

    assistantMsgs.forEach((msg, idx) => {
      if (!withinWindow(msg.at)) return;
      const a = msg.analytics!;
      const u = a.usage;
      const costUsd =
        a.cost_source === "provider" && adjustedCosts[idx] !== null
          ? adjustedCosts[idx]
          : typeof a.cost_usd === "number" && Number.isFinite(a.cost_usd)
            ? a.cost_usd
            : null;
      inputTokens += u.input_tokens;
      outputTokens += u.output_tokens;
      cacheReadTokens += u.cache_read_tokens;
      cacheWriteTokens += u.cache_write_tokens;
      reasoningTokens += u.reasoning_tokens;
      totalTokens += u.total_tokens;
      if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
        totalCostUsd += costUsd;
        pricedTurns += 1;
      }
      if (typeof a.duration_ms === "number" && Number.isFinite(a.duration_ms)) {
        totalDurationMs += a.duration_ms;
        timedTurns += 1;
      }

      const key = `${a.provider}::${a.model}`;
      const bucket = byModel.get(key) ?? {
        provider: a.provider,
        model: a.model,
        turns: 0,
        input_tokens: 0,
        output_tokens: 0,
        cache_read_tokens: 0,
        cache_write_tokens: 0,
        reasoning_tokens: 0,
        total_tokens: 0,
        cost_usd: 0,
        priced_turns: 0,
      };
      bucket.turns += 1;
      bucket.input_tokens += u.input_tokens;
      bucket.output_tokens += u.output_tokens;
      bucket.cache_read_tokens += u.cache_read_tokens;
      bucket.cache_write_tokens += u.cache_write_tokens;
      bucket.reasoning_tokens += u.reasoning_tokens;
      bucket.total_tokens += u.total_tokens;
      if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
        bucket.cost_usd = Number((bucket.cost_usd + costUsd).toFixed(6));
        bucket.priced_turns += 1;
      }
      byModel.set(key, bucket);

      const linked = resolveTurnExecutionAttribution({
        chat,
        message: msg,
        chatExecutionIndex,
        nearbyExecutions,
      });
      if (linked.execution_id) {
        const exBucket = byExecution.get(linked.execution_id) ?? {
          execution_id: linked.execution_id,
          workflow_id: linked.workflow_id,
          turns: 0,
          total_tokens: 0,
          cost_usd: 0,
          priced_turns: 0,
        };
        exBucket.turns += 1;
        exBucket.total_tokens += u.total_tokens;
        if (!exBucket.workflow_id && linked.workflow_id) {
          exBucket.workflow_id = linked.workflow_id;
        }
        if (typeof costUsd === "number" && Number.isFinite(costUsd)) {
          exBucket.cost_usd = Number((exBucket.cost_usd + costUsd).toFixed(6));
          exBucket.priced_turns += 1;
        }
        byExecution.set(linked.execution_id, exBucket);
      }

      turns.push({
        at: msg.at,
        chat_id: chat.id,
        chat_title: chat.title || chat.id,
        execution_id: linked.execution_id,
        workflow_id: linked.workflow_id,
        step_id: linked.step_id,
        attribution: linked.attribution,
        provider: a.provider,
        model: a.model,
        duration_ms: typeof a.duration_ms === "number" ? a.duration_ms : null,
        cost_usd: costUsd,
        cost_source: a.cost_source,
        usage: u,
      });
    });
  }

  turns.sort((a, b) => (b.at || "").localeCompare(a.at || ""));
  const attributedTurns = turns.filter((t) => t.execution_id).length;

  return {
    member_id: memberId,
    summary: {
      turns: turns.length,
      chats_with_ai: new Set(turns.map((t) => t.chat_id)).size,
      attributed_turns: attributedTurns,
      executions_with_ai: byExecution.size,
      input_tokens: inputTokens,
      output_tokens: outputTokens,
      cache_read_tokens: cacheReadTokens,
      cache_write_tokens: cacheWriteTokens,
      reasoning_tokens: reasoningTokens,
      total_tokens: totalTokens,
      total_cost_usd: pricedTurns > 0 ? Number(totalCostUsd.toFixed(6)) : null,
      priced_turns: pricedTurns,
      avg_duration_ms: timedTurns > 0 ? Math.round(totalDurationMs / timedTurns) : null,
    },
    by_model: [...byModel.values()].sort((a, b) => b.total_tokens - a.total_tokens),
    by_execution: [...byExecution.values()].sort((a, b) => b.total_tokens - a.total_tokens),
    recent_turns: turns.slice(0, 50),
  };
}

export function getChat(memberId: string, chatId: string): ChatSession {
  const path = chatPath(memberId, chatId);
  if (!existsSync(path)) {
    throw new Error(`Unknown chat "${chatId}" for member "${memberId}".`);
  }
  const chat = JSON.parse(readFileSync(path, "utf8")) as ChatSession;
  // Backfill TL;DRs for older long assistant replies saved before voice TL;DRs.
  for (const message of chat.messages || []) {
    if (message.role !== "assistant" || typeof message.tldr === "string") continue;
    const tldr = buildReplyTldr(message.content);
    if (tldr) message.tldr = tldr;
  }
  return chat;
}

/** Validate a chat id so deletes/reads cannot escape the member chats directory. */
function isValidChatId(chatId: string): boolean {
  return /^[A-Za-z0-9][A-Za-z0-9_-]*$/.test(chatId);
}

/** Delete a chat transcript file and remove its search index entry. */
export function deleteChat(memberId: string, chatId: string): { deleted: true; id: string } {
  const id = String(chatId || "").trim();
  if (!isValidChatId(id)) {
    throw new Error(`Invalid chat id "${chatId}".`);
  }
  const path = chatPath(memberId, id);
  if (!existsSync(path)) {
    throw new Error(`Unknown chat "${id}" for member "${memberId}".`);
  }
  rmSync(path, { force: true });
  deleteChatSummaryFromDb(memberId, id);
  return { deleted: true, id };
}

export function createChat(memberId: string, attribution?: ChatAttribution): ChatSession {
  getMemberDetail(memberId);
  ensureMemberWorkspace(memberId);
  const now = new Date().toISOString();
  const chat: ChatSession = {
    id: newChatId(),
    member_id: memberId,
    agent_id: null,
    title: "New chat",
    created_at: now,
    updated_at: now,
    messages: [],
    ...(attribution?.execution_id ? { execution_id: attribution.execution_id } : {}),
    ...(attribution?.workflow_id ? { workflow_id: attribution.workflow_id } : {}),
    source: attribution?.source || (attribution?.execution_id ? "workflow" : "chat"),
  };
  writeJson(chatPath(memberId, chat.id), chat);
  upsertChatSummaryInDb(memberId, chat);
  return chat;
}

function bulletList(lines: string[]): string {
  return lines.length ? lines.map((line) => `- ${line}`).join("\n") : "- (none)";
}

async function buildMemberContext(memberId: string, message?: string): Promise<string> {
  const pluginLines = await pluginMemberContextLines(memberId, message);
  const appTools = await buildMemberAppTools(memberId);
  const detail = getMemberDetail(memberId);
  const e = detail.member;
  const memberCategory = normalizeMemberCategory(e.category, "Operations");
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
    40,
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
    `- Description: ${e.description}`,
    `- Provider: ${normalizeProvider(e.provider)}`,
    `- Model: ${e.model}`,
    `- Autonomous delegation: ${e.delegation?.autonomous ? "enabled" : "disabled"}`,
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
    ...catalogSkillGuidanceLines(detail.skills.map((s) => ({ id: s.id, name: s.name }))),
    ...importedSkillGuidanceLines(detail.skills.map((s) => ({ id: s.id, name: s.name }))),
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
        const payload =
          ev.payload && Object.keys(ev.payload).length
            ? ` · payload=${JSON.stringify(ev.payload)}`
            : "";
        return `${ev.execution_id}/${ev.id || "?"} · type=${ev.type || "unknown"} · at=${ev.at || "?"}${payload}`;
      }),
    ),
    "",
    ...proactivityPromptContextLines({
      memberCategory,
      connectedAppIds,
      appSuggestions,
    }),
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
    "- When your reply is long or detailed (roughly over 600 characters, multiple sections, or tables), start with a spoken TL;DR: write `**TL;DR:** ` followed by 2–4 short sentences (about 40–70 words) in your own voice, as if you were explaining the takeaway to a colleague out loud, then continue with the full detailed write-up below.",
    "- Write the spoken TL;DR like a person talking, not a technical summary: lead with the bottom line in plain language, use first person (\"I\", \"we\") and contractions (\"can't\", \"I'd\"), and say what you would do next. Avoid jargon dumps, code identifiers, file paths, markdown tables, code blocks, and links in the TL;DR.",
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

function modelSelection(modelId: string) {
  return cursorModelSelection(modelId);
}

const NON_CURSOR_AGENT_PREFIXES = [
  "host:",
  ...PROVIDER_IDS.filter((id) => id !== "cursor").map((id) => `${id}:`),
];

/** Cursor Agent.resume only accepts real Cursor agent ids, not host/provider markers. */
function isResumableCursorAgentId(agentId: string | null | undefined): agentId is string {
  if (!agentId) return false;
  return !NON_CURSOR_AGENT_PREFIXES.some((prefix) => agentId.startsWith(prefix));
}

const CHAT_RUN_TIMEOUT_MS = Number(process.env.AGENT_CHAT_RUN_TIMEOUT_MS) || 180_000;
const MAX_CHAT_TOOL_STRING_CHARS = 4_000;
const MAX_CHAT_TOOL_JSON_CHARS = 8_000;

function truncateToolValue(value: unknown): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === "string") {
    return value.length > MAX_CHAT_TOOL_STRING_CHARS
      ? `${value.slice(0, MAX_CHAT_TOOL_STRING_CHARS)}…`
      : value;
  }
  try {
    const serialized = JSON.stringify(value);
    if (serialized.length <= MAX_CHAT_TOOL_JSON_CHARS) return value;
    return `${serialized.slice(0, MAX_CHAT_TOOL_JSON_CHARS)}…`;
  } catch {
    return String(value).slice(0, MAX_CHAT_TOOL_STRING_CHARS);
  }
}

function buildHostToolCall(agentId: string, userMessage: string, reply: string): ChatToolCall {
  const name = agentId.replace(/^host:/, "") || "host_action";
  const trimmedReply = String(reply || "").trim();
  const isError =
    /^(error:|failed\b|could not\b|unable to\b)/i.test(trimmedReply) ||
    /\b(is not configured|is not assigned|missing .*credentials)\b/i.test(trimmedReply);
  return {
    id: `host:${name}`,
    name,
    ok: !isError,
    status: isError ? "error" : "completed",
    input: { message: truncateToolValue(userMessage) },
    output: truncateToolValue(trimmedReply),
  };
}

/**
 * Wait for a Cursor run, but never forever. A run that stops responding is
 * cancelled so the member is not blocked for later messages.
 */
async function waitForCursorRun<R>(
  run: { id?: string; wait(): Promise<R> },
  timeoutMs: number,
): Promise<R> {
  const clamped = Math.max(1_000, timeoutMs);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => {
      if (run.id) {
        Agent.cancelRun(run.id).catch((err) => {
          console.warn(
            `[member-chat] cancelRun(${run.id}) after timeout failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        });
      }
      reject(new Error(`Member chat timed out after ${Math.round(CHAT_RUN_TIMEOUT_MS / 1000)}s. Send the message again.`));
    }, clamped);
  });
  try {
    return await Promise.race([run.wait(), timeout]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

function resolveMemberWorkingDirectory(memberId: string, workingDirectory?: string | null): string {
  const workspace = resolve(ensureMemberWorkspace(memberId));
  const requested = String(workingDirectory || "").trim();
  if (!requested) return workspace;
  const resolved = resolve(requested);
  const prefix = workspace.endsWith(sep) ? workspace : workspace + sep;
  if (resolved !== workspace && !resolved.startsWith(prefix)) {
    throw new Error(`working_directory must be inside the member workspace (${workspace}).`);
  }
  return resolved;
}

async function runCursorReply(args: {
  memberId: string;
  chat: ChatSession;
  userMessage: string;
  contextText: string;
  model: string;
  memberName: string;
  workingDirectory?: string | null;
  onEvent?: (event: ChatStreamEvent) => void;
}): Promise<{
  reply: string;
  agentId: string;
  analytics: AiStepAnalytics;
  toolCalls: ChatToolCall[];
}> {
  const cwd = resolveMemberWorkingDirectory(args.memberId, args.workingDirectory);
  const started = Date.now();

  const apiKey = requireApiKey();
  const appTools = await buildMemberAppTools(args.memberId);
  const toolMap = new Map<string, ChatToolCall>();
  const customToolIds = new Set<string>();
  let customCallSeq = 0;

  const customTools: Record<string, SDKCustomTool> = {};
  for (const tool of appTools) {
    customTools[tool.name] = {
      description: tool.description,
      inputSchema: tool.parameters as Record<string, SDKJsonValue>,
      execute: async (toolArgs, ctx) => {
        const callId = ctx?.toolCallId || `custom:${tool.name}:${++customCallSeq}`;
        customToolIds.add(callId);
        const inputObj =
          toolArgs && typeof toolArgs === "object" && !Array.isArray(toolArgs)
            ? (toolArgs as Record<string, unknown>)
            : {};
        const runningTc: ChatToolCall = {
          id: callId,
          name: tool.name,
          ok: true,
          status: "running",
          input: truncateToolValue(inputObj),
        };
        toolMap.set(callId, runningTc);
        args.onEvent?.({ type: "tool_call", tool_call: runningTc });
        try {
          const output = await tool.execute(inputObj);
          const doneTc: ChatToolCall = {
            id: callId,
            name: tool.name,
            ok: true,
            status: "completed",
            input: truncateToolValue(inputObj),
            output: truncateToolValue(output),
          };
          toolMap.set(callId, doneTc);
          args.onEvent?.({ type: "tool_call", tool_call: doneTc });
          return {
            content: [{ type: "text", text: JSON.stringify(output) }],
          };
        } catch (err) {
          const errMsg = err instanceof Error ? err.message : String(err);
          const errPayload = { ok: false, error: errMsg };
          const errTc: ChatToolCall = {
            id: callId,
            name: tool.name,
            ok: false,
            status: "error",
            input: truncateToolValue(inputObj),
            output: errPayload,
          };
          toolMap.set(callId, errTc);
          args.onEvent?.({ type: "tool_call", tool_call: errTc });
          return {
            isError: true,
            content: [{ type: "text", text: JSON.stringify(errPayload) }],
          };
        }
      },
    };
  }

  const options = {
    apiKey,
    model: modelSelection(args.model),
    name: `${args.memberName} chat`,
    local: {
      cwd,
      ...(Object.keys(customTools).length > 0 ? { customTools } : {}),
    },
  };

  let agent;
  if (isResumableCursorAgentId(args.chat.agent_id)) {
    try {
      agent = await Agent.resume(args.chat.agent_id, options);
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (/not found/i.test(msg)) {
        agent = await Agent.create(options);
      } else {
        throw err;
      }
    }
  } else {
    agent = await Agent.create(options);
  }

  try {
    // Cursor may reject custom system prompts unless the account has access.
    // Embed persona + live page context in the user prompt instead.
    // Include recent conversation turns when starting a fresh Cursor session so
    // multi-turn follow-ups (e.g. "lets use 12183538593") have full context.
    const priorHistory = args.chat.messages
      .filter((m) => m.role === "user" || m.role === "assistant")
      .slice(0, -1)
      .slice(-8);
    const historyBlock = priorHistory.length
      ? `\n\n## Recent conversation\n${priorHistory
          .map((m) => `${m.role === "user" ? "User" : args.memberName}: ${m.content}`)
          .join("\n\n")}`
      : "";
    const prompt = `${args.contextText}${historyBlock}\n\n## User message\n${args.userMessage}`;
    // force: preempt a stale run left active by an earlier message or window, so the
    // new message is not rejected with "already has active run".
    const run = await agent.send(prompt, {
      local: {
        force: true,
        ...(Object.keys(customTools).length > 0 ? { customTools } : {}),
      },
    });
    const deadline = started + CHAT_RUN_TIMEOUT_MS;

    if (run.supports("stream")) {
      let streamTimer: ReturnType<typeof setTimeout> | undefined;
      let timedOut = false;
      const streamTask = (async () => {
        for await (const msg of run.stream()) {
          if (timedOut) break;
          if (msg.type === "tool_call") {
            const callId = msg.call_id || `${msg.name}:${toolMap.size}`;
            // Custom tools already stream clean names & structured results directly from execute().
            if (customToolIds.has(callId)) continue;
            const prev = toolMap.get(callId);
            const rawName = String(msg.name || prev?.name || "tool");
            const cleanName = rawName.replace(/^custom-user-tools[/:._-]+/i, "");
            if (cleanName in customTools) {
              // Wait for our customTools callback (or update if it already fired under another id).
              continue;
            }
            const tc: ChatToolCall = {
              id: callId,
              name: cleanName,
              ok: msg.status !== "error",
              status: msg.status,
              input: msg.args !== undefined ? truncateToolValue(msg.args) : prev?.input,
              output: msg.result !== undefined ? truncateToolValue(msg.result) : prev?.output,
            };
            toolMap.set(callId, tc);
            args.onEvent?.({ type: "tool_call", tool_call: tc });
          } else if (msg.type === "assistant" && Array.isArray(msg.message?.content)) {
            for (const block of msg.message.content) {
              if (block.type === "tool_use" && block.id && !toolMap.has(block.id) && !customToolIds.has(block.id)) {
                const cleanName = String(block.name || "tool").replace(/^custom-user-tools[/:._-]+/i, "");
                if (cleanName in customTools) continue;
                const tc: ChatToolCall = {
                  id: block.id,
                  name: cleanName,
                  ok: true,
                  status: "running",
                  input: block.input !== undefined ? truncateToolValue(block.input) : undefined,
                };
                toolMap.set(block.id, tc);
                args.onEvent?.({ type: "tool_call", tool_call: tc });
              }
            }
          }
        }
      })();
      const streamTimeout = new Promise<never>((_, reject) => {
        streamTimer = setTimeout(() => {
          timedOut = true;
          if (run.id) {
            Agent.cancelRun(run.id).catch((err) => {
              console.warn(
                `[member-chat] cancelRun(${run.id}) after timeout failed: ${err instanceof Error ? err.message : String(err)}`,
              );
            });
          }
          reject(
            new Error(
              `Member chat timed out after ${Math.round(CHAT_RUN_TIMEOUT_MS / 1000)}s. Send the message again.`,
            ),
          );
        }, Math.max(1_000, deadline - Date.now()));
      });
      try {
        await Promise.race([streamTask, streamTimeout]);
      } catch (streamErr) {
        if (timedOut) throw streamErr;
        // Non-timeout stream hiccup: fall through to run.wait() so we still resolve the run result.
      } finally {
        if (streamTimer) clearTimeout(streamTimer);
      }
    }

    const result = await waitForCursorRun(run, Math.max(1_000, deadline - Date.now()));
    if (result.status !== "finished") {
      const errText = result.error?.message
        || "Check Cursor login (`agent-sdk login`) or set CURSOR_API_KEY.";
      throw new Error(`Member chat failed (${result.status}). ${errText}`);
    }

    const toolCalls: ChatToolCall[] = [...toolMap.values()].map((tc) =>
      tc.status === "running" ? { ...tc, status: "completed", ok: true } : tc,
    );

    const rawUsage = result.usage ?? run.usage;
    let providerCostUsd: number | null = null;
    try {
      const agentUsage = await agent.getUsage();
      const matchingRun = run.id
        ? agentUsage.runs.find((r) => r.runId === run.id)
        : agentUsage.runs[agentUsage.runs.length - 1];
      // Prefer per-run cost. Agent-level cost is cumulative for the whole agent —
      // subtract the chat watermark so each turn stores only its own delta.
      const resolved = resolveProviderCostUsd({
        runCost: matchingRun?.cost,
        agentCost: agentUsage.cost,
        previousAgentCostUsd: args.chat.cursor_agent_cost_usd ?? null,
      });
      providerCostUsd = resolved.costUsd;
      if (resolved.agentCostUsd !== null) {
        args.chat.cursor_agent_cost_usd = resolved.agentCostUsd;
      }
    } catch {
      // Cost lookup is best-effort; token usage and estimated cost still apply.
    }

    const analytics = buildAiAnalytics({
      provider: "cursor",
      model: args.model || "auto",
      usage: rawUsage
        ? {
            input_tokens: rawUsage.inputTokens,
            output_tokens: rawUsage.outputTokens,
            cache_read_tokens: rawUsage.cacheReadTokens,
            cache_write_tokens: rawUsage.cacheWriteTokens,
            reasoning_tokens: rawUsage.reasoningTokens ?? 0,
            total_tokens: rawUsage.totalTokens,
          }
        : null,
      providerCostUsd,
      duration_ms: Date.now() - started,
    });

    return {
      reply: String(result.result || "I could not produce a reply."),
      agentId: agent.agentId,
      analytics,
      toolCalls,
    };
  } finally {
    agent.close();
  }
}

async function runMemberReply(args: {
  memberId: string;
  chat: ChatSession;
  userMessage: string;
  provider?: string | null;
  model?: string | null;
  workingDirectory?: string | null;
  onEvent?: (event: ChatStreamEvent) => void;
}): Promise<{
  reply: string;
  agentId: string;
  analytics?: AiStepAnalytics;
  toolCalls?: ChatToolCall[];
}> {
  const detail = getMemberDetail(args.memberId);
  const provider = normalizeProvider(args.provider || detail.member.provider);
  const model = String(args.model || detail.member.model || "").trim() || detail.member.model;
  if (!listEnabledProviders().includes(provider)) {
    throw new Error(
      `AI provider "${provider}" is not available (disabled in Team Settings). Enable it in Admin → Settings → AI Providers or switch this member to an enabled provider.`,
    );
  }
  if (!listConfiguredEnabledProviders().includes(provider)) {
    throw new Error(
      `AI provider "${provider}" is not available (not configured in Team Settings). Configure it in Admin → Settings → AI Providers.`,
    );
  }
  const contextText = await buildMemberContext(args.memberId, args.userMessage);
  // chat.messages already includes the latest user turn; exclude it here and
  // pass userMessage separately so providers don't see a duplicate.
  const history = args.chat.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(0, -1);
  const workspaceDir = resolveMemberWorkingDirectory(args.memberId, args.workingDirectory);
  const appTools = await buildMemberAppTools(args.memberId);

  const attemptReply = async (
    attemptProvider: ModelProvider,
    attemptModel: string,
  ): Promise<{
    reply: string;
    agentId: string;
    analytics?: AiStepAnalytics;
    toolCalls?: ChatToolCall[];
  }> => {
    const runtime = getProviderRuntimeSettings(attemptProvider);
    if (!runtime.api_enabled && !runtime.harness_enabled) {
      throw new Error(
        `AI provider "${attemptProvider}" has both API and Harness disabled in Team Settings. Enable at least one runtime mode.`,
      );
    }

    // Cursor stays on its native Cursor Agent SDK path (no direct API chat mode).
    if (attemptProvider === "cursor") {
      if (!runtime.harness_enabled) {
        throw new Error(
          'Cursor provider "cursor" requires Harness enabled in Team Settings (Cursor has no direct API chat mode).',
        );
      }
      return runCursorReply({
        memberId: args.memberId,
        chat: args.chat,
        userMessage: args.userMessage,
        contextText,
        model: attemptModel,
        memberName: detail.member.name,
        workingDirectory: args.workingDirectory,
        onEvent: args.onEvent,
      });
    }

    // Harness mode: agent runtime with tools, workspace, and sessions.
    if (runtime.harness_enabled) {
      const resolution = resolveHarnessForProvider(attemptProvider, runtime.harness);
      const adapter = getHarnessAdapter(resolution.id);
      if (!adapter) {
        throw new Error(`Harness "${resolution.id}" is not available.`);
      }
      let harnessModel = attemptModel;
      let connection: HarnessConnection | undefined;
      if (attemptProvider === "local") {
        const target = await resolveLocalChatTarget({
          ...detail.member,
          model: attemptModel,
        });
        harnessModel = target.model;
        connection = { baseUrl: target.baseUrl, backend: target.backend };
      }
      const res = await adapter.run({
        provider: attemptProvider,
        model: harnessModel,
        memberId: args.memberId,
        memberName: detail.member.name,
        systemPrompt: contextText,
        history: history.map((message) => ({ role: message.role, content: message.content })),
        userMessage: args.userMessage,
        workspaceDir,
        tools: appTools,
        connection,
        timeoutMs: 120_000,
        onEvent: args.onEvent,
      });
      return {
        reply: res.reply,
        agentId: res.agentId,
        analytics: res.analytics,
        toolCalls: res.toolCalls,
      };
    }

    // API mode: direct model completion loops (used when Harness is disabled).
    if (attemptProvider === "openai") {
      const started = Date.now();
      const res = await runOpenAiChat({
        model: attemptModel,
        system: contextText,
        history,
        userMessage: args.userMessage,
        extraTools: appTools,
        onToolCall: (tc) => args.onEvent?.({ type: "tool_call", tool_call: tc }),
      });
      return {
        reply: res.reply,
        agentId: `openai:${attemptModel}`,
        toolCalls: res.toolCalls,
        analytics: buildAiAnalytics({
          provider: "openai",
          model: attemptModel,
          usage: res.usage,
          duration_ms: Date.now() - started,
        }),
      };
    }

    if (attemptProvider === "deepseek") {
      const started = Date.now();
      const res = await runDeepSeekChat({
        model: attemptModel,
        system: contextText,
        history,
        userMessage: args.userMessage,
        extraTools: appTools,
        onToolCall: (tc) => args.onEvent?.({ type: "tool_call", tool_call: tc }),
      });
      return {
        reply: res.reply,
        agentId: `deepseek:${attemptModel}`,
        toolCalls: res.toolCalls,
        analytics: buildAiAnalytics({
          provider: "deepseek",
          model: attemptModel,
          usage: res.usage,
          duration_ms: Date.now() - started,
        }),
      };
    }

    if (attemptProvider === "anthropic") {
      const started = Date.now();
      const res = await runAnthropicChat({
        model: attemptModel,
        system: contextText,
        history,
        userMessage: args.userMessage,
        extraTools: appTools,
        onToolCall: (tc) => args.onEvent?.({ type: "tool_call", tool_call: tc }),
      });
      return {
        reply: res.reply,
        agentId: `anthropic:${attemptModel}`,
        toolCalls: res.toolCalls,
        analytics: buildAiAnalytics({
          provider: "anthropic",
          model: attemptModel,
          usage: res.usage,
          duration_ms: Date.now() - started,
        }),
      };
    }

    if (attemptProvider === "local") {
      const started = Date.now();
      const target = await resolveLocalChatTarget({
        ...detail.member,
        model: attemptModel,
      });
      const res = await runLocalChat({
        model: target.model,
        system: contextText,
        history,
        userMessage: args.userMessage,
        workspaceDir,
        baseUrl: target.baseUrl,
        extraTools: appTools,
        onToolCall: (tc) => args.onEvent?.({ type: "tool_call", tool_call: tc }),
      });
      return {
        reply: res.reply,
        agentId: `local:${target.model}`,
        toolCalls: res.toolCalls,
        analytics: buildAiAnalytics({
          provider: "local",
          model: target.model,
          usage: res.usage,
          providerCostUsd: 0,
          duration_ms: Date.now() - started,
        }),
      };
    }

    throw new Error(`No API chat runtime is available for provider "${attemptProvider}".`);
  };

  // Try the member's provider first, then remaining enabled+configured providers
  // in the team's fallback priority order.
  const configured = new Set(listConfiguredEnabledProviders());
  const candidates: Array<{ provider: ModelProvider; model: string }> = [{ provider, model }];
  for (const fallbackProvider of listProviderPriority()) {
    if (fallbackProvider === provider) continue;
    if (!configured.has(fallbackProvider)) continue;
    if (candidates.some((c) => c.provider === fallbackProvider)) continue;
    candidates.push({
      provider: fallbackProvider,
      model: defaultModelForProvider(fallbackProvider),
    });
  }

  let lastError: unknown;
  for (let i = 0; i < candidates.length; i += 1) {
    const attempt = candidates[i];
    try {
      return await attemptReply(attempt.provider, attempt.model);
    } catch (err) {
      lastError = err;
      const next = candidates[i + 1];
      if (!next) break;
      appendMemberLog(args.memberId, {
        level: "info",
        source: "chat.fallback",
        message: `Provider ${attempt.provider} failed; falling back to ${next.provider}.`,
        details: {
          chat_id: args.chat.id,
          failed_provider: attempt.provider,
          error: err instanceof Error ? err.message : String(err),
          fallback_provider: next.provider,
        },
      });
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

export async function sendChatMessage(
  memberId: string,
  chatId: string,
  message: string,
  options?: {
    skipHostShortcuts?: boolean;
    provider?: string | null;
    model?: string | null;
    workingDirectory?: string | null;
    onEvent?: (event: ChatStreamEvent) => void;
  } & ChatAttribution,
): Promise<ChatSession> {
  const text = message.trim();
  if (!text) throw new Error("message is required");

  ensureMemberWorkspace(memberId);
  const chat = getChat(memberId, chatId);
  const now = new Date().toISOString();
  const executionId = options?.execution_id || chat.execution_id || null;
  const workflowId = options?.workflow_id || chat.workflow_id || null;
  const stepId = options?.step_id || null;
  if (executionId && !chat.execution_id) chat.execution_id = executionId;
  if (workflowId && !chat.workflow_id) chat.workflow_id = workflowId;
  if (options?.source && !chat.source) chat.source = options.source;
  else if (executionId && !chat.source) chat.source = "workflow";
  chat.messages.push({
    role: "user",
    content: text,
    at: now,
    ...(executionId ? { execution_id: executionId } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(stepId ? { step_id: stepId } : {}),
  });
  if (chat.title === "New chat") {
    chat.title = text.slice(0, 72);
  }

  appendMemberLog(memberId, {
    level: "info",
    source: "chat",
    message: "Received user message",
    details: {
      chat_id: chatId,
      text: text.slice(0, 500),
      ...(executionId ? { execution_id: executionId } : {}),
      ...(workflowId ? { workflow_id: workflowId } : {}),
      ...(stepId ? { step_id: stepId } : {}),
    },
  });

  options?.onEvent?.({ type: "status", status: "thinking" });

  let reply: string;
  let agentId: string;
  let analytics: AiStepAnalytics | undefined;
  let toolCalls: ChatToolCall[] = [];
  try {
    const hosted = options?.skipHostShortcuts
      ? null
      : await tryPluginHostChat({
          memberId,
          message: text,
          history: chat.messages,
        });
    if (hosted) {
      reply = hosted.reply;
      agentId = hosted.agentId;
      const hostToolCall = buildHostToolCall(hosted.agentId, text, hosted.reply);
      toolCalls = [hostToolCall];
      options?.onEvent?.({ type: "tool_call", tool_call: hostToolCall });
    } else {
      const result = await runMemberReply({
        memberId,
        chat,
        userMessage: text,
        provider: options?.provider || null,
        model: options?.model || null,
        workingDirectory: options?.workingDirectory || null,
        onEvent: options?.onEvent,
      });
      reply = result.reply;
      agentId = result.agentId;
      if ("analytics" in result) {
        analytics = result.analytics as AiStepAnalytics | undefined;
      }
      if (Array.isArray(result.toolCalls) && result.toolCalls.length > 0) {
        toolCalls = result.toolCalls;
      }
    }
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "chat",
      message: err instanceof Error ? err.message : String(err),
      details: { chat_id: chatId },
    });
    throw err;
  }

  appendMemberLog(memberId, {
    level: "action",
    source: agentId.startsWith("host:") ? agentId : "chat.reply",
    message: "Produced reply",
    details: {
      chat_id: chatId,
      agent_id: agentId,
      reply: reply.slice(0, 500),
      ...(toolCalls.length ? { tool_calls: toolCalls.map((t) => ({ name: t.name, ok: t.ok })) } : {}),
      ...(executionId ? { execution_id: executionId } : {}),
      ...(workflowId ? { workflow_id: workflowId } : {}),
      ...(stepId ? { step_id: stepId } : {}),
      ...(analytics ? { analytics } : {}),
    },
  });

  // Host actuations are not Cursor agent ids — keep the prior resumable id.
  if (agentId.startsWith("host:")) {
    if (!isResumableCursorAgentId(chat.agent_id)) chat.agent_id = null;
  } else if (isResumableCursorAgentId(agentId)) {
    chat.agent_id = agentId;
  } else {
    chat.agent_id = agentId;
  }
  const replyTldr = buildReplyTldr(reply);
  chat.messages.push({
    role: "assistant",
    content: reply,
    at: new Date().toISOString(),
    ...(replyTldr ? { tldr: replyTldr } : {}),
    ...(toolCalls.length ? { tool_calls: toolCalls } : {}),
    ...(analytics ? { analytics } : {}),
    ...(executionId ? { execution_id: executionId } : {}),
    ...(workflowId ? { workflow_id: workflowId } : {}),
    ...(stepId ? { step_id: stepId } : {}),
  });
  chat.updated_at = new Date().toISOString();
  writeJson(chatPath(memberId, chatId), chat);
  upsertChatSummaryInDb(memberId, chat);

  // Give app plugins a chance to learn from the completed turn (e.g. Notion memory).
  try {
    await runPluginAfterMemberTurn({
      memberId,
      chatId,
      userMessage: text,
      reply,
      at: chat.messages[chat.messages.length - 1]?.at ?? new Date().toISOString(),
      toolCalls: toolCalls.map((t) => ({
        name: t.name,
        ok: t.ok,
        ...(t.input !== undefined ? { input: t.input } : {}),
        ...(t.output !== undefined ? { output: t.output } : {}),
      })),
      executionId,
      workflowId,
      stepId,
      source: chat.source ?? null,
    });
  } catch (err) {
    appendMemberLog(memberId, {
      level: "error",
      source: "chat.memory",
      message: err instanceof Error ? err.message : String(err),
      details: { chat_id: chatId },
    });
  }
  return chat;
}
