import { rmSync } from "node:fs";
import type { AiStepAnalytics } from "./ai-analytics.js";
import { getHarnessAdapter, resolveHarnessForProvider } from "./harness/registry.js";
import { preparePiSkillPaths } from "./harness/pi-skills.js";
import type { HarnessConnection } from "./harness/types.js";
import { resolveLocalChatTarget } from "./local-backends.js";
import { buildMemberAppTools, buildMemberPiExtensions } from "./member-app-tools.js";
import {
  piSessionPath,
} from "./member-chat-store.js";
import type { ChatSession, ChatStreamEvent, ChatToolCall } from "./member-chat-types.js";
import { buildMemberContext } from "./member-prompt.js";
import { appendMemberLog } from "./member-logs.js";
import { defaultModelForProvider, normalizeProvider } from "./models.js";
import type { ModelProvider } from "./providers.js";
import { getMemberDetail } from "./team.js";
import {
  getProviderRuntimeSettings,
  listConfiguredEnabledProviders,
  listEnabledProviders,
  listProviderPriority,
} from "./team-settings.js";
import {
  resolveMemberWorkingDirectory,
  runCursorReply,
  truncateToolValue,
} from "./member-cursor-runtime.js";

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
  provider?: string | null;
  model?: string | null;
  workingDirectory?: string | null;
  /** Set false to benchmark one provider without falling back to another. */
  allowFallback?: boolean;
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
    if (!runtime.harness_enabled) {
      throw new Error(
        `Harness is disabled for provider "${attemptProvider}" in Team Settings. Member chat runs through a harness (Pi or Cursor Agent); enable Harness or switch this member to another provider.`,
      );
    }

    // Cursor stays on its native Cursor Agent SDK path.
    if (attemptProvider === "cursor") {
      const contextText = await buildMemberContext(args.memberId, args.userMessage);
      // A Cursor turn writes to the chat transcript, not the Pi session file.
      // Drop the Pi transcript so a later Pi turn re-seeds the full chat.
      rmSync(piSessionPath(args.memberId, args.chat.id), { force: true });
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

    // Every non-Cursor provider runs through the configured harness (Pi).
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
    // Pi loads assigned skills natively (name + description in the system
    // prompt, full SKILL.md read on demand), so keep raw skill bodies out of
    // the prompt and let the skill loader own them.
    const contextText = await buildMemberContext(args.memberId, args.userMessage, {
      includeSkillGuidance: false,
    });
    const preparedSkills = preparePiSkillPaths(
      detail.skills.map((skill) => ({
        id: skill.id,
        name: skill.name,
        description: skill.description,
      })),
    );
    try {
      const extensionFactories = await buildMemberPiExtensions(args.memberId);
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
        sessionFile: piSessionPath(args.memberId, args.chat.id),
        skillPaths: preparedSkills.paths,
        extensionFactories,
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
    } finally {
      preparedSkills.cleanup();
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
      return await attemptReply(attempt.provider, attempt.model);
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
          error: err instanceof Error ? err.message : String(err),
          fallback_provider: next.provider,
        },
      });
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
