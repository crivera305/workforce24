import { createHmac, timingSafeEqual } from "node:crypto";
import type {
  ElevenLabsConversationWebhookDelivery,
  ElevenLabsWebhookEndpoint,
} from "./elevenlabs.js";

export type ElevenLabsSignatureResult =
  | { ok: true; timestamp: number }
  | { ok: false; error: string };

/**
 * Verify an ElevenLabs webhook `ElevenLabs-Signature` header (`t=<unix>,v0=<hmac_hex>`).
 * Signed payload is `${timestamp}.${rawBody}` using HMAC-SHA256 with the webhook secret.
 */
export function verifyElevenLabsSignature(
  rawBody: string,
  signatureHeader: string | undefined,
  secret: string,
  opts?: { toleranceSeconds?: number; nowSeconds?: number },
): ElevenLabsSignatureResult {
  const cleanSecret = String(secret || "").trim();
  if (!cleanSecret) {
    return { ok: false, error: "ElevenLabs webhook secret is not configured." };
  }
  const rawHeader = String(signatureHeader || "").trim();
  if (!rawHeader) {
    return { ok: false, error: "Missing ElevenLabs-Signature header." };
  }

  let timestampRaw = "";
  const v0Signatures: string[] = [];
  for (const part of rawHeader.split(",")) {
    const idx = part.indexOf("=");
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key === "t" && !timestampRaw) {
      timestampRaw = val;
    } else if (key === "v0" && val) {
      v0Signatures.push(val);
    }
  }

  if (!timestampRaw || v0Signatures.length === 0) {
    return { ok: false, error: "Malformed ElevenLabs-Signature header (expected t=...,v0=...)." };
  }

  const timestamp = Number(timestampRaw);
  if (!Number.isFinite(timestamp) || timestamp <= 0) {
    return { ok: false, error: "Invalid timestamp in ElevenLabs-Signature header." };
  }

  const tolerance = opts?.toleranceSeconds ?? 30 * 60;
  const nowSec = opts?.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > tolerance) {
    return { ok: false, error: "ElevenLabs webhook signature timestamp is outside tolerance window." };
  }

  const expectedHex = createHmac("sha256", cleanSecret)
    .update(`${timestampRaw}.${rawBody}`, "utf8")
    .digest("hex");
  const expectedBuf = Buffer.from(expectedHex, "hex");

  for (const sig of v0Signatures) {
    if (!/^[0-9a-f]+$/i.test(sig) || sig.length !== expectedHex.length) continue;
    const sigBuf = Buffer.from(sig, "hex");
    if (sigBuf.length === expectedBuf.length && timingSafeEqual(sigBuf, expectedBuf)) {
      return { ok: true, timestamp };
    }
  }

  return { ok: false, error: "Invalid ElevenLabs-Signature HMAC digest." };
}

const ELEVENLABS_EVENT_TYPES = new Set([
  "post_call_transcription",
  "post_call_audio",
  "call_initiation_failure",
]);

export function isElevenLabsWebhookRequest(
  body: unknown,
  signatureHeader?: string,
): boolean {
  if (signatureHeader && signatureHeader.trim().length > 0) return true;
  if (!body || typeof body !== "object" || Array.isArray(body)) return false;
  const rec = body as Record<string, unknown>;
  return (
    typeof rec.type === "string" &&
    ELEVENLABS_EVENT_TYPES.has(rec.type) &&
    typeof rec.data === "object" &&
    rec.data !== null
  );
}

export type ExtractedElevenLabsWebhook = {
  eventType: string;
  shouldTrigger: boolean;
  ignoreReason?: string;
  agentId?: string;
  conversationId?: string;
  input: Record<string, unknown>;
};

/**
 * Normalize an ElevenLabs post-call webhook payload into flat workflow `input` fields
 * (most notably `conversation_id` and `agent_id`) and ignore non-transcription events cleanly.
 */
export function extractElevenLabsWebhookInput(
  body: unknown,
  opts?: { expectedAgentId?: string },
): ExtractedElevenLabsWebhook {
  const rec =
    body && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : {};
  const eventType = typeof rec.type === "string" ? rec.type : "unknown";
  const data =
    rec.data && typeof rec.data === "object" && !Array.isArray(rec.data)
      ? (rec.data as Record<string, unknown>)
      : {};

  const agentId = typeof data.agent_id === "string" ? data.agent_id.trim() : undefined;
  const conversationId =
    typeof data.conversation_id === "string" ? data.conversation_id.trim() : undefined;

  if (eventType !== "post_call_transcription") {
    return {
      eventType,
      shouldTrigger: false,
      ignoreReason: `Ignored ElevenLabs event type "${eventType}" (only "post_call_transcription" triggers workflows).`,
      agentId,
      conversationId,
      input: {},
    };
  }

  if (!conversationId) {
    return {
      eventType,
      shouldTrigger: false,
      ignoreReason: "ElevenLabs post_call_transcription payload is missing data.conversation_id.",
      agentId,
      input: {},
    };
  }

  const expectedAgentId = opts?.expectedAgentId?.trim();
  if (expectedAgentId && agentId && agentId !== expectedAgentId) {
    return {
      eventType,
      shouldTrigger: false,
      ignoreReason: `Ignored call for agent "${agentId}" (webhook filtered to "${expectedAgentId}").`,
      agentId,
      conversationId,
      input: {},
    };
  }

  const metadata =
    data.metadata && typeof data.metadata === "object" && !Array.isArray(data.metadata)
      ? (data.metadata as Record<string, unknown>)
      : {};
  const phoneCall =
    metadata.phone_call && typeof metadata.phone_call === "object" && !Array.isArray(metadata.phone_call)
      ? (metadata.phone_call as Record<string, unknown>)
      : {};
  const analysis =
    data.analysis && typeof data.analysis === "object" && !Array.isArray(data.analysis)
      ? (data.analysis as Record<string, unknown>)
      : {};

  const input: Record<string, unknown> = {
    conversation_id: conversationId,
    elevenlabs_event_type: eventType,
  };
  if (agentId) input.agent_id = agentId;
  if (typeof data.agent_name === "string" && data.agent_name.trim()) {
    input.agent_name = data.agent_name.trim();
  }
  if (typeof data.status === "string" && data.status.trim()) {
    input.status = data.status.trim();
  }
  if (typeof phoneCall.external_number === "string" && phoneCall.external_number.trim()) {
    input.caller_phone = phoneCall.external_number.trim();
  }
  if (typeof phoneCall.agent_number === "string" && phoneCall.agent_number.trim()) {
    input.agent_phone = phoneCall.agent_number.trim();
  }
  if (typeof phoneCall.call_sid === "string" && phoneCall.call_sid.trim()) {
    input.call_sid = phoneCall.call_sid.trim();
  }
  if (typeof analysis.call_summary_title === "string" && analysis.call_summary_title.trim()) {
    input.call_summary_title = analysis.call_summary_title.trim();
  }
  if (typeof analysis.transcript_summary === "string" && analysis.transcript_summary.trim()) {
    input.summary = analysis.transcript_summary.trim();
  }
  if (analysis.data_collection_results && typeof analysis.data_collection_results === "object") {
    input.data_collection = analysis.data_collection_results;
  }

  return {
    eventType,
    shouldTrigger: true,
    agentId,
    conversationId,
    input,
  };
}

export type ElevenLabsConversationWebhookDeliveryInfo = {
  event: string;
  status: string;
  reason: string | null;
  http_status_code: number | null;
  webhook_id: string | null;
  webhook_name: string | null;
  webhook_url: string | null;
  webhook_disabled: boolean | null;
  attempts: number | null;
  updated_at_unix_secs: number | null;
};

export type ConversationWebhookExecutionInfo = {
  id: string;
  workflow_id: string;
  workflow_name: string;
  status: string;
  created_at: string;
  updated_at: string;
  duration_ms: number | null;
  steps: { total: number; succeeded: number; failed: number; skipped: number };
};

export type ConversationWebhookInfo = {
  configured: boolean;
  configured_webhook_id: string | null;
  configured_webhook: ElevenLabsWebhookEndpoint | null;
  events: string[];
  delivery: ElevenLabsConversationWebhookDeliveryInfo | null;
  workspace_error: string | null;
  executions: ConversationWebhookExecutionInfo[];
};

export function buildConversationWebhookInfo(args: {
  deliveries: ElevenLabsConversationWebhookDelivery[];
  configuredWebhookId: string | null;
  events?: string[];
  webhooks?: ElevenLabsWebhookEndpoint[];
  executions?: ConversationWebhookExecutionInfo[];
  workspaceError?: string | null;
}): ConversationWebhookInfo {
  const endpoints = new Map<string, ElevenLabsWebhookEndpoint>();
  for (const endpoint of args.webhooks ?? []) {
    if (endpoint?.webhook_id) endpoints.set(endpoint.webhook_id, endpoint);
  }
  const rawDelivery =
    args.deliveries.find((d) => d.event === "transcript") ?? args.deliveries[0] ?? null;
  const deliveryEndpoint = rawDelivery?.webhook_id
    ? endpoints.get(rawDelivery.webhook_id) ?? null
    : null;
  const delivery: ElevenLabsConversationWebhookDeliveryInfo | null = rawDelivery
    ? {
        ...rawDelivery,
        webhook_name: deliveryEndpoint?.name ?? null,
        webhook_url: deliveryEndpoint?.url ?? null,
        webhook_disabled: deliveryEndpoint ? deliveryEndpoint.disabled : null,
      }
    : null;
  const configuredWebhookId = args.configuredWebhookId?.trim() || null;
  const configuredWebhook = configuredWebhookId
    ? endpoints.get(configuredWebhookId) ?? null
    : null;

  const seen = new Set<string>();
  const executions = (args.executions ?? [])
    .filter((execution) => {
      if (!execution?.id || seen.has(execution.id)) return false;
      seen.add(execution.id);
      return true;
    })
    .sort((a, b) => String(b.created_at || "").localeCompare(String(a.created_at || "")));

  return {
    configured: Boolean(configuredWebhookId),
    configured_webhook_id: configuredWebhookId,
    configured_webhook: configuredWebhook,
    events: Array.isArray(args.events) ? args.events.map(String) : [],
    delivery,
    workspace_error: args.workspaceError?.trim() || null,
    executions,
  };
}
