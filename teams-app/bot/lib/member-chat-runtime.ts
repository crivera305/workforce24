import { rmSync } from "node:fs";
import { resolve, sep } from "node:path";
import type { AiStepAnalytics } from "./ai-analytics.js";
import { getHarnessAdapter, resolveHarnessForProvider } from "./harness/registry.js";
import { preparePiSkillPaths } from "./harness/pi-skills.js";
import type { HarnessConnection } from "./harness/types.js";
import { truncateToolValue } from "./harness/tool-output.js";
import { resolveLocalChatTarget } from "./local-backends.js";
import { buildMemberAppTools, buildMemberPiExtensions } from "./member-app-tools.js";
import { buildHarnessImagesForAttachments } from "./chat-attachments.js";
import { piSessionPath } from "./member-chat-store.js";
import type {
  ChatAttachment,
  ChatSession,
  ChatStreamEvent,
  ChatToolCall,
} from "./member-chat-types.js";
import { buildMemberContext } from "./member-prompt.js";
import { appendMemberLog } from "./member-logs.js";
import { defaultModelForProvider, normalizeProvider } from "./models.js";
import { ensureMemberWorkspace } from "./paths.js";
import type { ModelProvider } from "./providers.js";
import { getMemberDetail } from "./team.js";
import {
  getProviderRuntimeSettings,
  listConfiguredEnabledProviders,
  listEnabledProviders,
  listProviderPriority,
} from "./team-settings.js";

export function resolveMemberWorkingDirectory(
  memberId: string,
  workingDirectory?: string | null,
): string {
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

export function buildHostToolCall(
  agentId: string,
  userMessage: string,
  reply: string,
): ChatToolCall {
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

export async function runMemberReply(args: {
  memberId: string;
  chat: ChatSession;
  userMessage: string;
  /** Image attachments from the current user message (for native vision context). */
  attachments?: ChatAttachment[];
  provider?: string | null;
  model?: string | null;
  workingDirectory?: string | null;
  /** Browser-facing Teams UI origin, when the turn came from the web chat. */
  origin?: string | null;
  /** Set false to benchmark one provider without falling back to another. */
  allowFallback?: boolean;
  onEvent?: (event: ChatStreamEvent) => void;
}): Promise<{
  reply: string;
  agentId: string;
  analytics?: AiStepAnalytics;
  toolCalls?: ChatToolCall[];
  /** Configured provider/model when a fallback attempt produced the reply. */
  fallback_from?: { provider: ModelProvider; model: string };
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
  // chat.messages already includes the latest user turn; exclude it here and
  // pass userMessage separately so providers don't see a duplicate.
  const history = args.chat.messages
    .filter((m) => m.role === "user" || m.role === "assistant")
    .slice(0, -1);
  const workspaceDir = resolveMemberWorkingDirectory(args.memberId, args.workingDirectory);
  const appTools = await buildMemberAppTools(args.memberId);
  const userImages = buildHarnessImagesForAttachments(args.memberId, args.attachments);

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
    if (!runtime.harness_enabled) {
      throw new Error(
        `Harness is disabled for provider "${attemptProvider}" in Team Settings. Member chat runs through a harness (Pi or Cursor Agent); enable Harness or switch this member to another provider.`,
      );
    }

    const resolution = resolveHarnessForProvider(attemptProvider, runtime.harness);
    const adapter = getHarnessAdapter(resolution.id);
    if (!adapter) {
      throw new Error(`Harness "${resolution.id}" is not available.`);
    }
    if (resolution.fellBack) {
      appendMemberLog(args.memberId, {
        level: "info",
        source: "chat.harness",
        message: `Harness "${resolution.requested}" does not support provider "${attemptProvider}"; using "${resolution.id}".`,
        details: {
          chat_id: args.chat.id,
          provider: attemptProvider,
          requested_harness: resolution.requested,
          effective_harness: resolution.id,
        },
      });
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

    const sessionFile = piSessionPath(args.memberId, args.chat.id);

    // Pi loads assigned skills natively (name + description in the system
    // prompt, full SKILL.md read on demand), so keep raw skill bodies out of
    // the prompt and let the skill loader own them.
    const contextText = await buildMemberContext(args.memberId, args.userMessage, {
      includeSkillGuidance: !adapter.capabilities.skills,
      origin: args.origin,
      chatId: args.chat.id,
    });
    const preparedSkills = adapter.capabilities.skills
      ? preparePiSkillPaths(
          detail.skills.map((skill) => ({
            id: skill.id,
            name: skill.name,
            description: skill.description,
          })),
        )
      : null;
    try {
      const extensionFactories = adapter.capabilities.extensions
        ? await buildMemberPiExtensions(args.memberId)
        : [];
      const res = await adapter.run({
        provider: attemptProvider,
        model: harnessModel,
        memberId: args.memberId,
        memberName: detail.member.name,
        systemPrompt: contextText,
        history: history.map((message) => ({ role: message.role, content: message.content })),
        userMessage: args.userMessage,
        userImages,
        workspaceDir,
        tools: appTools,
        sessionFile: adapter.capabilities.sessionFile ? sessionFile : undefined,
        skillPaths: preparedSkills?.paths ?? [],
        extensionFactories,
        connection,
        conversation: {
          resumableAgentId: args.chat.agent_id,
          previousAgentCostUsd: args.chat.cursor_agent_cost_usd ?? null,
          onAgentCostUsd: (usd) => {
            args.chat.cursor_agent_cost_usd = usd;
          },
        },
        timeoutMs: adapter.defaultTimeoutMs ?? 120_000,
        onEvent: args.onEvent,
      });
      // A harness without its own transcript file (Cursor) writes to the chat
      // transcript; only drop the Pi transcript once that run succeeds so a
      // failed Cursor attempt (and its fallback to Pi) keeps the Pi session.
      if (!adapter.capabilities.sessionFile) {
        rmSync(sessionFile, { force: true });
      }
      return {
        reply: res.reply,
        agentId: res.agentId,
        analytics: res.analytics,
        toolCalls: res.toolCalls,
      };
    } finally {
      preparedSkills?.cleanup();
    }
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
      const result = await attemptReply(attempt.provider, attempt.model);
      return i > 0 ? { ...result, fallback_from: { provider, model } } : result;
    } catch (err) {
      lastError = err;
      const next = candidates[i + 1];
      if (!next || args.allowFallback === false) break;
      appendMemberLog(args.memberId, {
        level: "info",
        source: "chat.fallback",
        message: `Provider ${attempt.provider} failed; falling back to ${next.provider}.`,
        details: {
          chat_id: args.chat.id,
          failed_provider: attempt.provider,
          failed_model: attempt.model,
          error: err instanceof Error ? err.message : String(err),
          fallback_provider: next.provider,
          fallback_model: next.model,
        },
      });
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
