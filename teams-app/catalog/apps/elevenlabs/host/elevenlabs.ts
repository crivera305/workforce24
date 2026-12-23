import { mkdirSync, writeFileSync } from "node:fs";
import { basename, join } from "node:path";
import {
  applyRecordingDisclosureToGreeting,
  ELEVENLABS_APP_ID,
  normalizeElevenLabsAgentSettings,
  resolveMemberElevenLabsAgentId,
  resolveMemberElevenLabsPhoneNumberId,
  resolveMemberElevenLabsVoiceId,
  resolveMemberElevenLabsVoiceSettings,
  type ElevenLabsVoiceAgentSettings,
} from "./elevenlabs-app.js";
import { isAppEnabled, requireSecret, resolveSecret } from "../../../../bot/lib/team-settings.js";
import { assertTeamPresent, ensureMemberWorkspace } from "../../../../bot/lib/paths.js";
import { errorMessage, readJsonSafe } from "../../../../bot/lib/safe-json.js";

export { ELEVENLABS_APP_ID };
const ELEVENLABS_BASE_URL = "https://api.elevenlabs.io";

export type ElevenLabsVoiceAgent = {
  agent_id: string;
  name: string;
  created_at_unix_secs: number | null;
  tags: string[];
};

export type ElevenLabsAgentDetail = {
  agent_id: string;
  name: string;
  first_message: string | null;
  voice_id: string | null;
  language: string | null;
  prompt: string | null;
};

export type ElevenLabsVoice = {
  voice_id: string;
  name: string;
  category: string | null;
  preview_url: string | null;
  description: string | null;
  labels: Record<string, string>;
};

export type ElevenLabsPhoneNumber = {
  phone_number_id: string;
  phone_number: string;
  label: string;
  provider: string;
  assigned_agent_id: string | null;
  assigned_agent_name: string | null;
};

export type ElevenLabsOutboundCallResult = {
  success: boolean;
  message: string;
  conversation_id: string | null;
  call_sid: string | null;
  agent_id: string;
  agent_phone_number_id: string;
  to_number: string;
};

export type ElevenLabsWebhookEndpoint = {
  webhook_id: string;
  name: string;
  url: string;
  disabled: boolean;
};

export type ElevenLabsWebhookSettings = {
  post_call_webhook_id: string | null;
  events: string[];
};

export type ElevenLabsTranscriptTurn = {
  role: string;
  message: string;
  time_in_call_secs: number | null;
  tool_calls?: string[];
};

export type ElevenLabsConversationListItem = {
  conversation_id: string;
  agent_id: string | null;
  agent_name: string | null;
  status: string;
  direction: string | null;
  user_phone_number: string | null;
  agent_phone_number: string | null;
  source: string | null;
  start_time_unix_secs: number | null;
  call_duration_secs: number | null;
  message_count: number;
  call_successful: string | null;
  call_summary_title: string | null;
  transcript_summary: string | null;
  termination_reason: string | null;
};

export type ElevenLabsConversationWebhookDelivery = {
  event: string;
  status: string;
  reason: string | null;
  http_status_code: number | null;
  webhook_id: string | null;
  attempts: number | null;
  updated_at_unix_secs: number | null;
};

export type ElevenLabsConversationDetail = {
  conversation_id: string;
  agent_id: string | null;
  agent_name?: string | null;
  status: string;
  call_duration_secs: number | null;
  start_time_unix_secs?: number | null;
  direction?: string | null;
  user_phone_number?: string | null;
  agent_phone_number?: string | null;
  call_sid?: string | null;
  has_audio?: boolean;
  termination_reason?: string | null;
  error_code?: number | string | null;
  error_type?: string | null;
  error_reason?: string | null;
  call_summary_title?: string | null;
  summary: string | null;
  call_successful: string | null;
  cost_credits?: number | null;
  main_language?: string | null;
  post_call_webhooks?: ElevenLabsConversationWebhookDelivery[];
  evaluation_criteria?: Array<{
    id: string;
    result: string;
    rationale?: string | null;
  }>;
  data_collection?: Array<{
    id: string;
    value: string;
    rationale?: string | null;
  }>;
  transcript: ElevenLabsTranscriptTurn[];
};

export type ElevenLabsSpeechResult = {
  voice_id: string;
  model_id: string;
  bytes: number;
  relative_path: string | null;
  absolute_path: string | null;
};

export function assertElevenLabsEnabled(): void {
  assertTeamPresent();
  if (!isAppEnabled(ELEVENLABS_APP_ID)) {
    throw new Error(
      "ElevenLabs app is not enabled for this team. Enable it under Team Settings → Apps.",
    );
  }
}

export function normalizeE164PhoneNumber(raw: string): string {
  const cleaned = String(raw || "").trim().replace(/[\s()-]+/g, "");
  if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    throw new Error(
      `Phone number must be in E.164 format like +15551234567 (got "${raw}").`,
    );
  }
  return cleaned;
}

async function elevenLabsJson<T>(
  path: string,
  init?: { method?: "GET" | "POST" | "PATCH"; query?: Record<string, string>; body?: Record<string, unknown> },
): Promise<T> {
  assertElevenLabsEnabled();
  const apiKey = requireSecret("ELEVENLABS_API_KEY");
  const url = new URL(path, ELEVENLABS_BASE_URL);
  if (init?.query) {
    for (const [k, v] of Object.entries(init.query)) {
      if (v) url.searchParams.set(k, v);
    }
  }
  const method = init?.method ?? (init?.body ? "POST" : "GET");
  const res = await fetch(url, {
    method,
    headers: {
      "xi-api-key": apiKey,
      accept: "application/json",
      ...(init?.body ? { "content-type": "application/json" } : {}),
    },
    body: init?.body ? JSON.stringify(init.body) : undefined,
  });
  const data = await readJsonSafe<
    T & {
      detail?: { message?: string; status?: string } | string;
      message?: string;
    }
  >(res, `ElevenLabs ${method} ${path}`);
  if (!res.ok) {
    const detail =
      typeof data.detail === "string"
        ? data.detail
        : data.detail?.message || data.detail?.status || data.message;
    throw new Error(
      `ElevenLabs ${method} ${path} failed: ${detail || `HTTP ${res.status}`}. Check ELEVENLABS_API_KEY and permissions.`,
    );
  }
  return data;
}

export async function listElevenLabsAgents(opts: {
  search?: string;
  pageSize?: number;
} = {}): Promise<ElevenLabsVoiceAgent[]> {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 30, 1), 100);
  const data = await elevenLabsJson<{
    agents?: Array<{
      agent_id?: string;
      name?: string;
      created_at_unix_secs?: number;
      tags?: string[];
    }>;
  }>("/v1/convai/agents", {
    query: {
      page_size: String(pageSize),
      ...(opts.search?.trim() ? { search: opts.search.trim() } : {}),
    },
  });
  return (data.agents ?? [])
    .filter((a) => Boolean(a.agent_id))
    .map((a) => ({
      agent_id: String(a.agent_id),
      name: String(a.name || a.agent_id),
      created_at_unix_secs: typeof a.created_at_unix_secs === "number" ? a.created_at_unix_secs : null,
      tags: Array.isArray(a.tags) ? a.tags.map(String) : [],
    }));
}

export async function getElevenLabsAgent(
  agentIdOverride?: string,
  memberId?: string,
): Promise<ElevenLabsAgentDetail> {
  const agentId = resolveMemberElevenLabsAgentId(memberId, agentIdOverride);
  if (!agentId) {
    throw new Error(
      "agent_id is required (pass an agent_id or configure it under Member → Apps → ElevenLabs).",
    );
  }
  const data = await elevenLabsJson<{
    agent_id?: string;
    name?: string;
    conversation_config?: {
      agent?: {
        first_message?: string;
        language?: string;
        prompt?: { prompt?: string };
      };
      tts?: { voice_id?: string };
    };
  }>(`/v1/convai/agents/${encodeURIComponent(agentId)}`);

  return {
    agent_id: String(data.agent_id || agentId),
    name: String(data.name || agentId),
    first_message: data.conversation_config?.agent?.first_message ?? null,
    voice_id: data.conversation_config?.tts?.voice_id ?? null,
    language: data.conversation_config?.agent?.language ?? null,
    prompt: data.conversation_config?.agent?.prompt?.prompt ?? null,
  };
}

export async function listElevenLabsVoices(): Promise<ElevenLabsVoice[]> {
  const data = await elevenLabsJson<{
    voices?: Array<{
      voice_id?: string;
      name?: string;
      category?: string;
      preview_url?: string;
      description?: string;
      labels?: Record<string, unknown>;
    }>;
  }>("/v1/voices");
  return (data.voices ?? [])
    .filter((v) => Boolean(v.voice_id))
    .map((v) => {
      const labels: Record<string, string> = {};
      if (v.labels && typeof v.labels === "object") {
        for (const [k, val] of Object.entries(v.labels)) {
          if (typeof val === "string" && val.trim()) {
            labels[k] = val.trim();
          }
        }
      }
      return {
        voice_id: String(v.voice_id),
        name: String(v.name || v.voice_id),
        category: v.category ? String(v.category) : null,
        preview_url:
          typeof v.preview_url === "string" && v.preview_url.trim()
            ? v.preview_url.trim()
            : null,
        description:
          typeof v.description === "string" && v.description.trim()
            ? v.description.trim()
            : null,
        labels,
      };
    });
}

export async function listElevenLabsWebhooks(): Promise<ElevenLabsWebhookEndpoint[]> {
  const data = await elevenLabsJson<{
    webhooks?: Array<{
      webhook_id?: string;
      name?: string;
      webhook_url?: string;
      is_disabled?: boolean;
    }>;
  }>("/v1/workspace/webhooks");
  return (data.webhooks ?? [])
    .filter((w) => Boolean(w.webhook_id))
    .map((w) => ({
      webhook_id: String(w.webhook_id),
      name: String(w.name || w.webhook_id),
      url: String(w.webhook_url || ""),
      disabled: Boolean(w.is_disabled),
    }));
}

export async function getElevenLabsWebhookSettings(): Promise<ElevenLabsWebhookSettings> {
  const data = await elevenLabsJson<{
    webhooks?: {
      post_call_webhook_id?: string | null;
      events?: string[] | null;
    };
  }>("/v1/convai/settings");
  return {
    post_call_webhook_id: data.webhooks?.post_call_webhook_id
      ? String(data.webhooks.post_call_webhook_id)
      : null,
    events: Array.isArray(data.webhooks?.events)
      ? data.webhooks.events.map(String)
      : [],
  };
}

export async function listElevenLabsPhoneNumbers(): Promise<ElevenLabsPhoneNumber[]> {
  const data = await elevenLabsJson<
    Array<{
      phone_number_id?: string;
      phone_number?: string;
      label?: string;
      provider?: string;
      assigned_agent?: { agent_id?: string; agent_name?: string } | null;
    }>
  >("/v1/convai/phone-numbers");
  const rows = Array.isArray(data) ? data : [];
  return rows
    .filter((n) => Boolean(n.phone_number_id))
    .map((n) => ({
      phone_number_id: String(n.phone_number_id),
      phone_number: String(n.phone_number || ""),
      label: String(n.label || n.phone_number || n.phone_number_id),
      provider: String(n.provider || "twilio"),
      assigned_agent_id: n.assigned_agent?.agent_id ?? null,
      assigned_agent_name: n.assigned_agent?.agent_name ?? null,
    }));
}

const overridesEnabledAgents = new Set<string>();

export type ElevenLabsSubscriptionInfo = {
  tier: string;
  status: string;
  supports_first_message_override: boolean;
};

let cachedSubscription: { keyHint: string; fetchedAt: number; info: ElevenLabsSubscriptionInfo } | null = null;
const SUBSCRIPTION_CACHE_TTL_MS = 5 * 60 * 1000;

export async function getElevenLabsSubscription(
  opts: { forceRefresh?: boolean } = {},
): Promise<ElevenLabsSubscriptionInfo> {
  const apiKey = resolveSecret("ELEVENLABS_API_KEY") || "";
  const keyHint = apiKey.slice(0, 12);
  const now = Date.now();
  if (
    !opts.forceRefresh &&
    cachedSubscription &&
    cachedSubscription.keyHint === keyHint &&
    now - cachedSubscription.fetchedAt < SUBSCRIPTION_CACHE_TTL_MS
  ) {
    return cachedSubscription.info;
  }
  const data = await elevenLabsJson<{ tier?: string; status?: string }>("/v1/user/subscription");
  const tier = String(data.tier || "unknown").trim() || "unknown";
  const status = String(data.status || tier).trim() || tier;
  const info: ElevenLabsSubscriptionInfo = {
    tier,
    status,
    supports_first_message_override: tier.toLowerCase() !== "free",
  };
  cachedSubscription = { keyHint, fetchedAt: now, info };
  return info;
}

/**
 * Enable per-call `first_message`, `language`, `prompt`, and `voice_id` overrides on an
 * ElevenLabs voice agent so outbound calls with a custom greeting or override are not rejected
 * with `Override for field 'first_message' is not allowed by config`.
 */
export async function ensureElevenLabsAgentOverridesAllowed(agentId: string): Promise<void> {
  const id = String(agentId || "").trim();
  if (!id || overridesEnabledAgents.has(id)) return;
  await elevenLabsJson(`/v1/convai/agents/${encodeURIComponent(id)}`, {
    method: "PATCH",
    body: {
      platform_settings: {
        overrides: {
          conversation_config_override: {
            agent: {
              first_message: true,
              language: true,
              prompt: { prompt: true },
            },
            tts: {
              voice_id: true,
            },
          },
        },
      },
    },
  });
  overridesEnabledAgents.add(id);
}

export async function startElevenLabsTwilioOutboundCall(args: {
  toNumber: string;
  agentId?: string;
  agentPhoneNumberId?: string;
  memberId?: string;
  firstMessage?: string;
  dynamicVariables?: Record<string, string | number | boolean>;
}): Promise<ElevenLabsOutboundCallResult> {
  const toNumber = normalizeE164PhoneNumber(args.toNumber);
  const agentId = resolveMemberElevenLabsAgentId(args.memberId, args.agentId);
  const agentPhoneNumberId = resolveMemberElevenLabsPhoneNumberId(
    args.memberId,
    args.agentPhoneNumberId,
  );

  if (!agentId) {
    throw new Error(
      "ElevenLabs voice agent_id is required. Pass agent_id or configure it under Member → Apps → ElevenLabs.",
    );
  }
  if (!agentPhoneNumberId) {
    throw new Error(
      "ElevenLabs agent_phone_number_id (phnum_…) is required to place an outbound call. Link your Twilio mobile number in ElevenLabs and configure it under Member → Apps → ElevenLabs.",
    );
  }

  const explicitFirstMessage = (args.firstMessage || "").trim();
  const clientData: Record<string, unknown> = {};
  if (args.dynamicVariables && Object.keys(args.dynamicVariables).length > 0) {
    clientData.dynamic_variables = args.dynamicVariables;
  }
  if (explicitFirstMessage) {
    const subscription = await getElevenLabsSubscription().catch((err) => {
      console.warn(
        `[elevenlabs] subscription lookup failed; skipping first_message plan check: ${errorMessage(err)}`,
      );
      return null;
    });
    if (subscription && !subscription.supports_first_message_override) {
      throw new Error(
        `ElevenLabs ${subscription.tier} plan does not allow per-call opening greeting (first_message) overrides — ElevenLabs drops those calls with Error 1008. Leave the opening greeting blank to use the agent's default greeting, update the agent's default greeting in Voice Settings, or upgrade your ElevenLabs plan.`,
      );
    }
    // Ensure the agent permits first_message overrides before placing the call.
    await ensureElevenLabsAgentOverridesAllowed(agentId).catch((err) => {
      console.warn(
        `[elevenlabs] could not enable first_message overrides on agent ${agentId}: ${errorMessage(err)}`,
      );
    });
    clientData.conversation_config_override = {
      agent: { first_message: explicitFirstMessage },
    };
  }

  const body: Record<string, unknown> = {
    agent_id: agentId,
    agent_phone_number_id: agentPhoneNumberId,
    to_number: toNumber,
  };
  if (Object.keys(clientData).length > 0) {
    body.conversation_initiation_client_data = clientData;
  }

  const data = await elevenLabsJson<{
    success?: boolean;
    message?: string;
    conversation_id?: string | null;
    callSid?: string | null;
    call_sid?: string | null;
  }>("/v1/convai/twilio/outbound-call", { method: "POST", body });

  return {
    success: data.success !== false,
    message: String(data.message || "Outbound voice call started."),
    conversation_id: data.conversation_id ?? null,
    call_sid: data.callSid ?? data.call_sid ?? null,
    agent_id: agentId,
    agent_phone_number_id: agentPhoneNumberId,
    to_number: toNumber,
  };
}

export async function listElevenLabsConversations(opts: {
  agentId?: string;
  memberId?: string;
  pageSize?: number;
} = {}): Promise<ElevenLabsConversationListItem[]> {
  const pageSize = Math.min(Math.max(opts.pageSize ?? 25, 1), 100);
  const agentId = opts.agentId !== undefined
    ? opts.agentId.trim()
    : resolveMemberElevenLabsAgentId(opts.memberId);
  const query: Record<string, string> = { page_size: String(pageSize) };
  if (agentId) query.agent_id = agentId;

  const data = await elevenLabsJson<{
    conversations?: Array<{
      conversation_id?: string;
      agent_id?: string;
      agent_name?: string;
      status?: string;
      direction?: string;
      user_phone_number?: string;
      agent_phone_number?: string;
      conversation_initiation_source?: string;
      start_time_unix_secs?: number;
      call_duration_secs?: number;
      message_count?: number;
      call_successful?: string;
      call_summary_title?: string;
      transcript_summary?: string;
      termination_reason?: string;
    }>;
  }>("/v1/convai/conversations", { query });

  return (data.conversations ?? [])
    .filter((c) => Boolean(c.conversation_id))
    .map((c) => ({
      conversation_id: String(c.conversation_id),
      agent_id: c.agent_id ?? null,
      agent_name: c.agent_name ?? null,
      status: String(c.status || "unknown"),
      direction: c.direction ?? null,
      user_phone_number: c.user_phone_number ?? null,
      agent_phone_number: c.agent_phone_number ?? null,
      source: c.conversation_initiation_source ?? null,
      start_time_unix_secs:
        typeof c.start_time_unix_secs === "number" ? c.start_time_unix_secs : null,
      call_duration_secs:
        typeof c.call_duration_secs === "number" ? c.call_duration_secs : null,
      message_count: typeof c.message_count === "number" ? c.message_count : 0,
      call_successful: c.call_successful ?? null,
      call_summary_title: c.call_summary_title ?? null,
      transcript_summary: c.transcript_summary ?? null,
      termination_reason: c.termination_reason ? String(c.termination_reason) : null,
    }));
}

export async function getElevenLabsConversation(
  conversationId: string,
): Promise<ElevenLabsConversationDetail> {
  const id = String(conversationId || "").trim();
  if (!id) throw new Error("conversation_id is required.");

  const data = await elevenLabsJson<{
    conversation_id?: string;
    agent_id?: string;
    agent_name?: string;
    status?: string;
    has_audio?: boolean;
    metadata?: {
      call_duration_secs?: number;
      start_time_unix_secs?: number;
      termination_reason?: string;
      cost?: number;
      main_language?: string;
      error?: { code?: number | string; reason?: string; error_type?: string };
      phone_call?: {
        direction?: string;
        agent_number?: string;
        external_number?: string;
        call_sid?: string;
      };
      post_call_webhooks?: Record<
        string,
        {
          status?: string;
          reason?: string | null;
          http_status_code?: number | null;
          webhook_id?: string | null;
          attempts?: number | null;
          updated_at_unix_secs?: number | null;
        }
      >;
    };
    analysis?: {
      transcript_summary?: string;
      call_summary_title?: string;
      call_successful?: string;
      evaluation_criteria_results?: Record<
        string,
        { criteria_id?: string; result?: string; rationale?: string }
      >;
      data_collection_results?: Record<
        string,
        { data_collection_id?: string; value?: unknown; rationale?: string }
      >;
    };
    transcript?: Array<{
      role?: string;
      message?: string;
      time_in_call_secs?: number;
      tool_calls?: Array<{ tool_name?: string }>;
    }>;
  }>(`/v1/convai/conversations/${encodeURIComponent(id)}`);

  return {
    conversation_id: String(data.conversation_id || id),
    agent_id: data.agent_id ?? null,
    agent_name: data.agent_name ?? null,
    status: String(data.status || "unknown"),
    call_duration_secs:
      typeof data.metadata?.call_duration_secs === "number"
        ? data.metadata.call_duration_secs
        : null,
    start_time_unix_secs:
      typeof data.metadata?.start_time_unix_secs === "number"
        ? data.metadata.start_time_unix_secs
        : null,
    direction: data.metadata?.phone_call?.direction ?? null,
    user_phone_number: data.metadata?.phone_call?.external_number ?? null,
    agent_phone_number: data.metadata?.phone_call?.agent_number ?? null,
    call_sid: data.metadata?.phone_call?.call_sid ?? null,
    has_audio: Boolean(data.has_audio),
    termination_reason: data.metadata?.termination_reason
      ? String(data.metadata.termination_reason)
      : null,
    error_code: data.metadata?.error?.code ?? null,
    error_type: data.metadata?.error?.error_type ?? null,
    error_reason: data.metadata?.error?.reason ?? null,
    call_summary_title: data.analysis?.call_summary_title ?? null,
    summary: data.analysis?.transcript_summary ?? null,
    call_successful: data.analysis?.call_successful ?? null,
    cost_credits: typeof data.metadata?.cost === "number" ? data.metadata.cost : null,
    main_language: data.metadata?.main_language ? String(data.metadata.main_language) : null,
    post_call_webhooks: Object.entries(data.metadata?.post_call_webhooks ?? {}).map(
      ([event, item]) => ({
        event,
        status: String(item?.status || "unknown"),
        reason: typeof item?.reason === "string" ? item.reason : null,
        http_status_code:
          typeof item?.http_status_code === "number" ? item.http_status_code : null,
        webhook_id: typeof item?.webhook_id === "string" ? item.webhook_id : null,
        attempts: typeof item?.attempts === "number" ? item.attempts : null,
        updated_at_unix_secs:
          typeof item?.updated_at_unix_secs === "number" ? item.updated_at_unix_secs : null,
      }),
    ),
    evaluation_criteria: Object.entries(data.analysis?.evaluation_criteria_results ?? {}).map(
      ([key, item]) => ({
        id: String(item?.criteria_id || key),
        result: String(item?.result || "unknown"),
        rationale: item?.rationale ? String(item.rationale) : null,
      }),
    ),
    data_collection: Object.entries(data.analysis?.data_collection_results ?? {}).map(
      ([key, item]) => ({
        id: String(item?.data_collection_id || key),
        value:
          item?.value === null || item?.value === undefined
            ? ""
            : typeof item.value === "string"
              ? item.value
              : JSON.stringify(item.value),
        rationale: item?.rationale ? String(item.rationale) : null,
      }),
    ),
    transcript: (data.transcript ?? []).map((turn) => {
      const tools = Array.isArray(turn.tool_calls)
        ? turn.tool_calls.map((t) => String(t?.tool_name || "")).filter(Boolean)
        : [];
      return {
        role: String(turn.role || "unknown"),
        message: String(turn.message || ""),
        time_in_call_secs:
          typeof turn.time_in_call_secs === "number" ? turn.time_in_call_secs : null,
        ...(tools.length ? { tool_calls: tools } : {}),
      };
    }),
  };
}

export async function fetchElevenLabsConversationAudio(
  conversationId: string,
): Promise<{ contentType: string; bytes: Buffer }> {
  assertElevenLabsEnabled();
  const id = String(conversationId || "").trim();
  if (!id) throw new Error("conversation_id is required.");
  const apiKey = requireSecret("ELEVENLABS_API_KEY");
  const url = new URL(
    `/v1/convai/conversations/${encodeURIComponent(id)}/audio`,
    ELEVENLABS_BASE_URL,
  );
  const res = await fetch(url, {
    method: "GET",
    headers: {
      "xi-api-key": apiKey,
      accept: "audio/mpeg, audio/*",
    },
  });
  if (!res.ok) {
    const errText = await res.text().catch(() => "");
    throw new Error(
      `ElevenLabs conversation audio fetch failed (${res.status}): ${errText.slice(0, 200) || res.statusText}`,
    );
  }
  const bytes = Buffer.from(await res.arrayBuffer());
  const contentType = res.headers.get("content-type") || "audio/mpeg";
  return { contentType, bytes };
}

export function formatElevenLabsConversationList(
  items: ElevenLabsConversationListItem[],
): string {
  if (!items.length) return "No ElevenLabs call history found.";
  return items
    .map((c, idx) => {
      const dir = c.direction ? `${c.direction} ` : "";
      const phone = c.user_phone_number ? ` · ${c.user_phone_number}` : "";
      const dur = c.call_duration_secs != null ? ` · ${c.call_duration_secs}s` : "";
      const title = c.call_summary_title ? ` · "${c.call_summary_title}"` : "";
      const when = c.start_time_unix_secs
        ? ` · ${new Date(c.start_time_unix_secs * 1000).toISOString().slice(0, 16).replace("T", " ")} UTC`
        : "";
      return `${idx + 1}. [${c.status}] ${dir}call (${c.conversation_id})${phone}${dur}${title}${when}`;
    })
    .join("\n");
}

function sanitizeAudioFilename(name?: string): string {
  const raw = basename(String(name || "").trim());
  const cleaned = raw.replace(/[^A-Za-z0-9._-]+/g, "_").replace(/^\.+/, "");
  if (!cleaned) return `speech-${Date.now()}.mp3`;
  return cleaned.toLowerCase().endsWith(".mp3") ? cleaned : `${cleaned}.mp3`;
}

export async function synthesizeElevenLabsSpeech(args: {
  text: string;
  voiceId?: string;
  modelId?: string;
  memberId?: string;
  filename?: string;
}): Promise<ElevenLabsSpeechResult> {
  assertElevenLabsEnabled();
  const apiKey = requireSecret("ELEVENLABS_API_KEY");
  const text = String(args.text || "").trim();
  if (!text) throw new Error("text is required for ElevenLabs text-to-speech.");

  const memberSettings = resolveMemberElevenLabsVoiceSettings(args.memberId);
  const voiceId = resolveMemberElevenLabsVoiceId(args.memberId, args.voiceId);
  if (!voiceId) {
    throw new Error(
      "voice_id is required. Pass voice_id or configure it under Member → Apps → ElevenLabs.",
    );
  }
  const modelId = (args.modelId || memberSettings.tts_model_id || "eleven_multilingual_v2").trim();

  const res = await fetch(
    `${ELEVENLABS_BASE_URL}/v1/text-to-speech/${encodeURIComponent(voiceId)}`,
    {
      method: "POST",
      headers: {
        "xi-api-key": apiKey,
        "content-type": "application/json",
        accept: "audio/mpeg",
      },
      body: JSON.stringify({
        text,
        model_id: modelId,
        voice_settings: {
          stability: memberSettings.stability,
          similarity_boost: memberSettings.similarity_boost,
          speed: memberSettings.speed,
        },
      }),
    },
  );
  if (!res.ok) {
    const errPayload = await readJsonSafe<{
      detail?: { message?: string } | string;
    }>(res, "ElevenLabs TTS error");
    const msg =
      typeof errPayload.detail === "string"
        ? errPayload.detail
        : errPayload.detail?.message;
    throw new Error(`ElevenLabs TTS failed: ${msg || `HTTP ${res.status}`}`);
  }

  const bytes = Buffer.from(await res.arrayBuffer());
  let relativePath: string | null = null;
  let absolutePath: string | null = null;

  if (args.memberId) {
    const workspace = ensureMemberWorkspace(args.memberId);
    const voiceDir = join(workspace, "voice");
    mkdirSync(voiceDir, { recursive: true });
    const file = sanitizeAudioFilename(args.filename);
    absolutePath = join(voiceDir, file);
    relativePath = `voice/${file}`;
    writeFileSync(absolutePath, bytes);
  }

  return {
    voice_id: voiceId,
    model_id: modelId,
    bytes: bytes.length,
    relative_path: relativePath,
    absolute_path: absolutePath,
  };
}

export type ElevenLabsSyncedAgentSettings = {
  agent_id: string;
  agent_name: string;
  voice_id: string;
  settings: ElevenLabsVoiceAgentSettings;
};

/** Pull live Conversational AI voice agent settings from ElevenLabs (`GET /v1/convai/agents/:id`). */
export async function pullElevenLabsAgentSettings(
  agentIdOverride?: string,
  memberId?: string,
): Promise<ElevenLabsSyncedAgentSettings> {
  const agentId = resolveMemberElevenLabsAgentId(memberId, agentIdOverride);
  if (!agentId) {
    throw new Error("Voice Agent ID is required to pull settings from ElevenLabs.");
  }
  const data = await elevenLabsJson<{
    agent_id?: string;
    name?: string;
    conversation_config?: {
      agent?: {
        first_message?: string;
        language?: string;
        disable_first_message_interruptions?: boolean;
        prompt?: {
          prompt?: string;
          llm?: string;
          temperature?: number;
          max_tokens?: number;
          built_in_tools?: { end_call?: unknown };
        };
      };
      tts?: {
        voice_id?: string;
        model_id?: string;
        stability?: number;
        similarity_boost?: number;
        speed?: number;
      };
      turn?: {
        turn_timeout?: number;
      };
      conversation?: {
        max_duration_seconds?: number;
      };
    };
    platform_settings?: {
      privacy?: { record_voice?: boolean };
    };
  }>(`/v1/convai/agents/${encodeURIComponent(agentId)}`);

  const cc = data.conversation_config ?? {};
  const existingLocal = resolveMemberElevenLabsVoiceSettings(memberId);
  const settings = normalizeElevenLabsAgentSettings(
    {
      first_message: cc.agent?.first_message ?? "",
      system_prompt: cc.agent?.prompt?.prompt ?? "",
      language: cc.agent?.language,
      llm: cc.agent?.prompt?.llm,
      temperature: cc.agent?.prompt?.temperature,
      max_tokens: cc.agent?.prompt?.max_tokens,
      tts_model_id: cc.tts?.model_id,
      stability: cc.tts?.stability,
      similarity_boost: cc.tts?.similarity_boost,
      speed: cc.tts?.speed,
      turn_timeout: cc.turn?.turn_timeout,
      max_duration_seconds: cc.conversation?.max_duration_seconds,
      interruptions_enabled:
        typeof cc.agent?.disable_first_message_interruptions === "boolean"
          ? !cc.agent.disable_first_message_interruptions
          : undefined,
      end_call_enabled:
        cc.agent?.prompt?.built_in_tools !== undefined
          ? Boolean(cc.agent.prompt.built_in_tools?.end_call)
          : undefined,
      record_calls:
        typeof data.platform_settings?.privacy?.record_voice === "boolean"
          ? data.platform_settings.privacy.record_voice
          : undefined,
    },
    existingLocal,
  );

  return {
    agent_id: String(data.agent_id || agentId),
    agent_name: String(data.name || agentId),
    voice_id: String(cc.tts?.voice_id || resolveMemberElevenLabsVoiceId(memberId) || ""),
    settings,
  };
}

/** Push member voice agent settings to the live ElevenLabs Conversational AI agent (`PATCH /v1/convai/agents/:id`). */
export async function pushElevenLabsAgentSettings(args: {
  agentId?: string;
  memberId?: string;
  voiceId?: string;
  settings: ElevenLabsVoiceAgentSettings;
}): Promise<{ agent_id: string; agent_name: string; effective_first_message: string }> {
  const agentId = resolveMemberElevenLabsAgentId(args.memberId, args.agentId);
  if (!agentId) {
    throw new Error("Voice Agent ID is required to push settings to ElevenLabs.");
  }
  const s = normalizeElevenLabsAgentSettings(args.settings);
  const voiceId = resolveMemberElevenLabsVoiceId(args.memberId, args.voiceId);
  const effectiveFirstMessage = applyRecordingDisclosureToGreeting(s.first_message, s);

  const promptPatch: Record<string, unknown> = {
    llm: s.llm,
    temperature: s.temperature,
    max_tokens: s.max_tokens,
  };
  if (s.system_prompt) promptPatch.prompt = s.system_prompt;

  const agentPatch: Record<string, unknown> = {
    language: s.language,
    disable_first_message_interruptions: !s.interruptions_enabled,
    prompt: promptPatch,
  };
  if (effectiveFirstMessage) agentPatch.first_message = effectiveFirstMessage;

  const ttsPatch: Record<string, unknown> = {
    model_id: s.tts_model_id,
    stability: s.stability,
    similarity_boost: s.similarity_boost,
    speed: s.speed,
  };
  if (voiceId) ttsPatch.voice_id = voiceId;

  const data = await elevenLabsJson<{ agent_id?: string; name?: string }>(
    `/v1/convai/agents/${encodeURIComponent(agentId)}`,
    {
      method: "PATCH",
      body: {
        conversation_config: {
          agent: agentPatch,
          tts: ttsPatch,
          turn: { turn_timeout: s.turn_timeout },
          conversation: { max_duration_seconds: s.max_duration_seconds },
        },
        platform_settings: {
          privacy: { record_voice: s.record_calls },
          overrides: {
            conversation_config_override: {
              agent: {
                first_message: true,
                language: true,
                prompt: { prompt: true },
              },
              tts: {
                voice_id: true,
              },
            },
          },
        },
      },
    },
  );

  return {
    agent_id: String(data.agent_id || agentId),
    agent_name: String(data.name || agentId),
    effective_first_message: effectiveFirstMessage,
  };
}

export function formatElevenLabsAgents(agents: ElevenLabsVoiceAgent[]): string {
  if (!agents.length) return "No ElevenLabs voice agents found.";
  return agents.map((a) => `- ${a.name} (${a.agent_id})`).join("\n");
}

export function formatElevenLabsConversation(conv: ElevenLabsConversationDetail): string {
  const lines = [
    `Conversation ${conv.conversation_id} · status=${conv.status}${
      conv.call_duration_secs != null ? ` · duration=${conv.call_duration_secs}s` : ""
    }`,
  ];
  if (conv.agent_name || conv.agent_id) {
    lines.push(
      `Agent: ${conv.agent_name ? `${conv.agent_name} (${conv.agent_id})` : conv.agent_id}`,
    );
  }
  const metaParts: string[] = [];
  if (conv.direction) metaParts.push(`direction=${conv.direction}`);
  if (conv.user_phone_number) metaParts.push(`caller=${conv.user_phone_number}`);
  if (conv.agent_phone_number) metaParts.push(`line=${conv.agent_phone_number}`);
  if (conv.call_sid) metaParts.push(`twilio_call_sid=${conv.call_sid}`);
  if (metaParts.length) lines.push(`Call Metadata: ${metaParts.join(" · ")}`);
  if (conv.call_summary_title) lines.push(`Title: ${conv.call_summary_title}`);
  if (conv.summary) lines.push(`Summary: ${conv.summary}`);
  if (conv.data_collection?.length) {
    lines.push("Collected Data:");
    for (const item of conv.data_collection) {
      const val =
        typeof item.value === "string"
          ? item.value
          : item.value == null
            ? "null"
            : JSON.stringify(item.value);
      lines.push(`- ${item.id}: ${val}${item.rationale ? ` (${item.rationale})` : ""}`);
    }
  }
  const spokenTurns = conv.transcript.filter((t) => String(t.message || "").trim().length > 0);
  if (spokenTurns.length) {
    lines.push("Transcript:");
    for (const turn of spokenTurns) {
      lines.push(`- [${turn.role}] ${turn.message}`);
    }
  }
  return lines.join("\n");
}
