import { runCursorChat } from "./cursor-chat.js";
import {
  runAnthropicChat,
  runDeepSeekChat,
  runLocalChat,
  runOpenAiChat,
} from "./external-chat.js";
import { defaultModelForProvider } from "./models.js";
import { isModelProvider, type ModelProvider } from "./providers.js";
import { memberExists, readMember } from "./team.js";
import {
  getProviderBaseUrl,
  listConfiguredEnabledProviders,
  listProviderPriority,
} from "./team-settings.js";

export type ProviderChatTurn = { role: "user" | "assistant"; content: string };

export type ProviderTarget = { provider: ModelProvider; model: string };

/**
 * Central provider routing: preferred provider (explicit or the member's own),
 * then the team's Provider Priority order, then any remaining configured
 * providers. Only enabled providers with credentials (or a base URL for local)
 * are included, so an unreachable optional provider cannot shadow a working
 * fallback.
 */
export function resolveProviderTargets(options?: {
  preferredProvider?: ModelProvider | string | null;
  preferredModel?: string | null;
  memberId?: string | null;
}): ProviderTarget[] {
  const configured = listConfiguredEnabledProviders();
  const configuredSet = new Set<ModelProvider>(configured);
  const targets: ProviderTarget[] = [];
  const add = (provider: ModelProvider, requestedModel?: string | null) => {
    if (!configuredSet.has(provider)) return;
    if (targets.some((t) => t.provider === provider)) return;
    const model = String(requestedModel || "").trim() || defaultModelForProvider(provider);
    targets.push({ provider, model });
  };

  let preferredProvider: ModelProvider | null = isModelProvider(options?.preferredProvider)
    ? options.preferredProvider
    : null;
  let preferredModel = options?.preferredModel ?? null;
  if (!preferredProvider && options?.memberId && memberExists(options.memberId)) {
    const member = readMember(options.memberId);
    if (isModelProvider(member.provider)) preferredProvider = member.provider;
    if (!preferredModel) preferredModel = member.model;
  }
  if (preferredProvider) add(preferredProvider, preferredModel);
  for (const provider of listProviderPriority()) add(provider);
  for (const provider of configured) add(provider);
  return targets;
}

export type ProviderOneShotArgs = {
  system: string;
  history?: ProviderChatTurn[];
  userMessage: string;
  /** Human-readable caller name used in provider errors, e.g. "Memory reflection". */
  label?: string;
  memberId?: string | null;
  preferredProvider?: ModelProvider | string | null;
  preferredModel?: string | null;
};

async function runTargetOneShot(
  target: ProviderTarget,
  args: ProviderOneShotArgs & { history: ProviderChatTurn[] },
): Promise<string> {
  const base = {
    model: target.model,
    system: args.system,
    history: args.history,
    userMessage: args.userMessage,
  };
  if (target.provider === "local") {
    const result = await runLocalChat({ ...base, baseUrl: getProviderBaseUrl("local") });
    return result.reply;
  }
  if (target.provider === "openai") return (await runOpenAiChat(base)).reply;
  if (target.provider === "deepseek") return (await runDeepSeekChat(base)).reply;
  if (target.provider === "anthropic") return (await runAnthropicChat(base)).reply;
  const result = await runCursorChat({ ...base, label: args.label || "AI assistant" });
  return result.reply;
}

/**
 * Run a tool-free one-shot completion through the platform's provider routing.
 * Tries each configured candidate in order and moves to the next on error.
 */
export async function runProviderOneShot(
  args: ProviderOneShotArgs,
): Promise<{ reply: string; provider: ModelProvider; model: string }> {
  const targets = resolveProviderTargets({
    memberId: args.memberId,
    preferredProvider: args.preferredProvider,
    preferredModel: args.preferredModel,
  });
  if (!targets.length) {
    throw new Error(
      "No enabled AI provider with credentials is available. Configure one in Team Settings → AI.",
    );
  }
  const history = args.history || [];
  let lastError: unknown;
  for (const target of targets) {
    try {
      const reply = await runTargetOneShot(target, { ...args, history });
      return { reply, provider: target.provider, model: target.model };
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}
