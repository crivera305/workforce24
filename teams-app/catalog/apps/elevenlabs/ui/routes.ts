import type { AppRouteContext, AppWebhookAdapter } from "../../../../bot/lib/app-plugin.js";
import {
  fetchElevenLabsConversationAudio,
  getElevenLabsConversation,
  getElevenLabsSubscription,
  getElevenLabsWebhookSettings,
  listElevenLabsAgents,
  listElevenLabsConversations,
  listElevenLabsPhoneNumbers,
  listElevenLabsVoices,
  listElevenLabsWebhooks,
  pullElevenLabsAgentSettings,
  pushElevenLabsAgentSettings,
  startElevenLabsTwilioOutboundCall,
  type ElevenLabsConversationDetail,
} from "../host/elevenlabs.js";
import {
  readMemberElevenLabsPublicSettings,
  resolveMemberElevenLabsAgentId,
  resolveMemberElevenLabsPhoneNumberId,
  saveMemberElevenLabsSettings,
  type ElevenLabsVoiceAgentSettings,
} from "../host/elevenlabs-app.js";
import {
  buildConversationWebhookInfo,
  extractElevenLabsWebhookInput,
  isElevenLabsWebhookRequest,
  verifyElevenLabsSignature,
} from "../host/elevenlabs-webhook.js";
import { getMemberDetail, listMembers, listWorkflows } from "../../../../bot/lib/team.js";
import { withTeam } from "../../../../bot/lib/paths.js";
import {
  queryExecutionByIdFromDb,
  queryExecutionIdsByEventPayloadContains,
} from "../../../../bot/lib/runtime-db.js";
import { errorMessage } from "../../../../bot/lib/safe-json.js";
import { resolveSecret, updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import { validateElevenLabsCredentials } from "../host/credentials.js";
import { readBody, sendJson } from "../../../../ui/http.js";

const recentDeliveries = new Map<string, number>();
const DEDUPE_MS = 10 * 60 * 1000;

function isDuplicateDelivery(key: string): boolean {
  const now = Date.now();
  for (const [k, ts] of recentDeliveries.entries()) {
    if (now - ts > DEDUPE_MS) recentDeliveries.delete(k);
  }
  if (recentDeliveries.has(key)) return true;
  recentDeliveries.set(key, now);
  return false;
}

function buildAgentMemberMap(): Map<string, Array<{ id: string; name: string }>> {
  const map = new Map<string, Array<{ id: string; name: string }>>();
  for (const m of listMembers()) {
    const mappedAgentId = resolveMemberElevenLabsAgentId(m.id);
    if (!mappedAgentId) continue;
    const list = map.get(mappedAgentId) ?? [];
    list.push({ id: m.id, name: m.name || m.id });
    map.set(mappedAgentId, list);
  }
  return map;
}

export const webhookAdapter: AppWebhookAdapter = {
    matches(req, body, isWorkflowWebhook) {
      if (!isWorkflowWebhook) return false;
      const sig =
        typeof req.headers["elevenlabs-signature"] === "string"
          ? req.headers["elevenlabs-signature"].trim()
          : "";
      return Boolean(sig) || isElevenLabsWebhookRequest(body, sig);
    },

    authorize({ req, rawBody, teamId, bearerValid, configuredBearerSecret }) {
      const sig =
        typeof req.headers["elevenlabs-signature"] === "string"
          ? req.headers["elevenlabs-signature"].trim()
          : "";
      const configuredSecret = withTeam(
        teamId,
        () => resolveSecret("ELEVENLABS_WEBHOOK_SECRET")?.trim() || "",
      );

      if (sig) {
        const candidateSecrets = [configuredSecret, configuredBearerSecret].filter(Boolean);
        if (candidateSecrets.length === 0) {
          return {
            ok: false,
            status: 401,
            error:
              "Unauthorized ElevenLabs webhook: webhook authentication is not configured.",
          };
        }
        let sigOk = false;
        let lastSigErr = "Invalid ElevenLabs-Signature header.";
        for (const sec of candidateSecrets) {
          const check = verifyElevenLabsSignature(rawBody, sig, sec);
          if (check.ok) {
            sigOk = true;
            break;
          }
          lastSigErr = check.error;
        }
        if (!sigOk && !bearerValid) {
          return {
            ok: false,
            status: 401,
            error: `Unauthorized ElevenLabs webhook: ${lastSigErr}`,
          };
        }
        return { ok: true };
      }

      if (configuredSecret && !bearerValid) {
        return {
          ok: false,
          status: 401,
          error: "Unauthorized ElevenLabs webhook: missing ElevenLabs-Signature header.",
        };
      }
      if (configuredBearerSecret && !bearerValid) {
        return {
          ok: false,
          status: 401,
          error: "Unauthorized webhook request. Send Authorization: Bearer <token>.",
        };
      }
      if (!configuredSecret && !configuredBearerSecret) {
        return {
          ok: false,
          status: 401,
          error:
            "Unauthorized ElevenLabs webhook: webhook authentication is not configured.",
        };
      }
      return { ok: true };
    },

    prepareWorkflow({ body, url, teamId, workflowId, stageOverride }) {
      const expectedAgentId = url.searchParams.get("agent_id")?.trim() || undefined;
      const extracted = extractElevenLabsWebhookInput(body, { expectedAgentId });
      if (!extracted.shouldTrigger) {
        return {
          kind: "respond",
          status: 200,
          body: {
            ok: true,
            ignored: true,
            source: "elevenlabs",
            event_type: extracted.eventType,
            agent_id: extracted.agentId ?? null,
            conversation_id: extracted.conversationId ?? null,
            reason: extracted.ignoreReason ?? "Event ignored.",
          },
        };
      }
      const input = {
        ...extracted.input,
        ...(stageOverride ? { stage: stageOverride } : {}),
      };
      return {
        kind: "run",
        input,
        // ElevenLabs webhooks require an immediate 200 OK to avoid timeouts/retries.
        asyncAck: true,
        responseMeta: {
          source: "elevenlabs",
          event_type: extracted.eventType,
          agent_id: extracted.agentId ?? null,
          conversation_id: extracted.conversationId ?? null,
        },
        isDuplicate: extracted.conversationId
          ? () => {
              const key = `${teamId}:${workflowId}:${extracted.conversationId}`;
              if (!isDuplicateDelivery(key)) return null;
              return {
                ok: true,
                duplicate: true,
                source: "elevenlabs",
                event_type: extracted.eventType,
                conversation_id: extracted.conversationId,
              };
            }
          : undefined,
      };
    },
};

async function loadConversationWebhookInfo(conversation: ElevenLabsConversationDetail) {
  let configuredWebhookId: string | null = null;
  let events: string[] = [];
  let webhooks: Awaited<ReturnType<typeof listElevenLabsWebhooks>> = [];
  let workspaceError: string | null = null;
  try {
    const [settings, list] = await Promise.all([
      getElevenLabsWebhookSettings(),
      listElevenLabsWebhooks(),
    ]);
    configuredWebhookId = settings.post_call_webhook_id;
    events = settings.events;
    webhooks = list;
  } catch (err) {
    workspaceError = errorMessage(err);
  }

  const workflowNames = new Map(listWorkflows().map((w) => [w.id, w.name]));
  let executionIds: string[] = [];
  if (conversation.conversation_id) {
    // Runs persist the webhook input on execution-started.
    executionIds = queryExecutionIdsByEventPayloadContains(
      `"conversation_id":"${conversation.conversation_id}"`,
      { eventType: "execution-started", limit: 20 },
    );
  }
  const executions = executionIds
    .map((id) => queryExecutionByIdFromDb(id))
    .filter((row): row is NonNullable<typeof row> => Boolean(row))
    .map((row) => ({
      id: row.id,
      workflow_id: row.workflow_id,
      workflow_name: workflowNames.get(row.workflow_id) ?? row.workflow_id,
      status: row.status,
      created_at: row.created_at,
      updated_at: row.updated_at,
      duration_ms: row.duration_ms,
      steps: row.steps,
    }));

  return buildConversationWebhookInfo({
    deliveries: conversation.post_call_webhooks ?? [],
    configuredWebhookId,
    events,
    webhooks,
    executions,
    workspaceError,
  });
}

export async function handleTeamRoute({ req, res, url, pathname }: AppRouteContext): Promise<boolean> {
    if (req.method === "GET" && pathname === "/api/team-settings/elevenlabs-webhook-secret") {
      const secret = resolveSecret("ELEVENLABS_WEBHOOK_SECRET");
      const preview = secret ? `${secret.slice(0, 8)}…${secret.slice(-4)}` : null;
      sendJson(res, 200, { configured: Boolean(secret), preview });
      return true;
    }

    if (req.method === "PUT" && pathname === "/api/team-settings/elevenlabs-webhook-secret") {
      const body = (await readBody(req)) as { secret?: string };
      const secret = String(body.secret ?? "").trim();
      if (secret.length < 12 || /\s/.test(secret)) {
        sendJson(res, 400, {
          error: "ElevenLabs webhook signing secret must be at least 12 characters with no spaces.",
        });
        return true;
      }
      updateTeamSecrets({ ELEVENLABS_WEBHOOK_SECRET: secret });
      const preview = `${secret.slice(0, 8)}…${secret.slice(-4)}`;
      sendJson(res, 200, { configured: true, preview });
      return true;
    }

    if (req.method === "DELETE" && pathname === "/api/team-settings/elevenlabs-webhook-secret") {
      updateTeamSecrets({ ELEVENLABS_WEBHOOK_SECRET: "-" });
      sendJson(res, 200, { configured: false, preview: null });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/team-settings/secrets/elevenlabs/validate") {
      const body = (await readBody(req)) as { ELEVENLABS_API_KEY?: string };
      const result = await validateElevenLabsCredentials(body.ELEVENLABS_API_KEY);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    const memberValidateMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs\/validate$/,
    );
    if (req.method === "POST" && memberValidateMatch) {
      const memberId = memberValidateMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as {
        agent_id?: string;
        agent_phone_number_id?: string;
      };
      const agentId =
        (typeof body.agent_id === "string" ? body.agent_id.trim() : "") ||
        resolveMemberElevenLabsAgentId(memberId);
      const phoneNumberId =
        (typeof body.agent_phone_number_id === "string"
          ? body.agent_phone_number_id.trim()
          : "") || resolveMemberElevenLabsPhoneNumberId(memberId);
      const result = await validateElevenLabsCredentials(null, agentId, phoneNumberId);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    const memberPullMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs\/pull$/,
    );
    if (req.method === "POST" && memberPullMatch) {
      const memberId = memberPullMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as { agent_id?: string };
      const pulled = await pullElevenLabsAgentSettings(body.agent_id, memberId);
      const saved = saveMemberElevenLabsSettings(memberId, {
        agent_id: pulled.agent_id,
        ...(pulled.voice_id ? { voice_id: pulled.voice_id } : {}),
        settings: pulled.settings,
      });
      sendJson(res, 200, {
        pulled: true,
        agent_id: pulled.agent_id,
        agent_name: pulled.agent_name,
        config: saved,
      });
      return true;
    }

    const memberPushMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs\/push$/,
    );
    if (req.method === "POST" && memberPushMatch) {
      const memberId = memberPushMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as {
        agent_id?: string;
        voice_id?: string;
        settings?: Partial<ElevenLabsVoiceAgentSettings>;
      };
      const saved = saveMemberElevenLabsSettings(memberId, {
        ...(body.agent_id !== undefined ? { agent_id: body.agent_id } : {}),
        ...(body.voice_id !== undefined ? { voice_id: body.voice_id } : {}),
        ...(body.settings ? { settings: body.settings } : {}),
      });
      const pushed = await pushElevenLabsAgentSettings({
        agentId: saved.agent_id,
        memberId,
        voiceId: saved.voice_id,
        settings: saved.settings,
      });
      sendJson(res, 200, {
        pushed: true,
        agent_id: pushed.agent_id,
        agent_name: pushed.agent_name,
        effective_first_message: pushed.effective_first_message,
        config: saved,
      });
      return true;
    }

    const memberConvAudioMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs\/conversations\/([A-Za-z0-9_-]+)\/audio$/,
    );
    if (req.method === "GET" && memberConvAudioMatch) {
      const memberId = memberConvAudioMatch[1];
      const conversationId = memberConvAudioMatch[2];
      getMemberDetail(memberId);
      const { contentType, bytes } = await fetchElevenLabsConversationAudio(conversationId);
      res.writeHead(200, {
        "content-type": contentType,
        "content-length": String(bytes.length),
        "cache-control": "private, max-age=300",
      });
      res.end(bytes);
      return true;
    }

    const memberConvDetailMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs\/conversations\/([A-Za-z0-9_-]+)$/,
    );
    if (req.method === "GET" && memberConvDetailMatch) {
      const memberId = memberConvDetailMatch[1];
      const conversationId = memberConvDetailMatch[2];
      getMemberDetail(memberId);
      const conversation = await getElevenLabsConversation(conversationId);
      sendJson(res, 200, { conversation });
      return true;
    }

    const memberConvsMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs\/conversations$/,
    );
    if (req.method === "GET" && memberConvsMatch) {
      const memberId = memberConvsMatch[1];
      getMemberDetail(memberId);
      const agentIdParam = (url.searchParams.get("agent_id") || "").trim();
      const limitParam = Number(url.searchParams.get("limit") || "25");
      const agentId = agentIdParam || resolveMemberElevenLabsAgentId(memberId);
      const conversations = await listElevenLabsConversations({
        agentId: agentId || undefined,
        memberId,
        pageSize: Number.isFinite(limitParam) ? limitParam : 25,
      });
      sendJson(res, 200, { agent_id: agentId || null, conversations });
      return true;
    }

    const memberMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/elevenlabs$/,
    );
    if (req.method === "GET" && memberMatch) {
      const memberId = memberMatch[1];
      getMemberDetail(memberId);
      sendJson(res, 200, readMemberElevenLabsPublicSettings(memberId));
      return true;
    }
    if (req.method === "PUT" && memberMatch) {
      const memberId = memberMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as {
        agent_id?: string;
        agent_phone_number_id?: string;
        voice_id?: string;
        settings?: Partial<ElevenLabsVoiceAgentSettings>;
      };
      const saved = saveMemberElevenLabsSettings(memberId, body);
      sendJson(res, 200, saved);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/elevenlabs/agents") {
      try {
        const [agents, phoneNumbers, subscription] = await Promise.all([
          listElevenLabsAgents(),
          listElevenLabsPhoneNumbers().catch((err) => {
            console.warn(`[elevenlabs] phone number list failed: ${errorMessage(err)}`);
            return [];
          }),
          getElevenLabsSubscription().catch((err) => {
            console.warn(`[elevenlabs] subscription lookup failed: ${errorMessage(err)}`);
            return null;
          }),
        ]);
        const memberMap = buildAgentMemberMap();
        const phonesByAgent = new Map<string, typeof phoneNumbers>();
        for (const p of phoneNumbers) {
          if (!p.assigned_agent_id) continue;
          const list = phonesByAgent.get(p.assigned_agent_id) ?? [];
          list.push(p);
          phonesByAgent.set(p.assigned_agent_id, list);
        }
        sendJson(res, 200, {
          agents: agents.map((a) => ({
            id: a.agent_id,
            name: a.name,
            label: `${a.name} (${a.agent_id})`,
            value: a.agent_id,
            members: memberMap.get(a.agent_id) ?? [],
            phone_numbers: phonesByAgent.get(a.agent_id) ?? [],
          })),
          phone_numbers: phoneNumbers,
          subscription,
        });
      } catch (err) {
        sendJson(res, 200, {
          agents: [],
          phone_numbers: [],
          subscription: null,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    const teamConvAudioMatch = pathname.match(
      /^\/api\/elevenlabs\/conversations\/([A-Za-z0-9_-]+)\/audio$/,
    );
    if (req.method === "GET" && teamConvAudioMatch) {
      const conversationId = teamConvAudioMatch[1];
      const { contentType, bytes } = await fetchElevenLabsConversationAudio(conversationId);
      res.writeHead(200, {
        "Content-Type": contentType,
        "Content-Length": String(bytes.length),
        "Cache-Control": "private, max-age=300",
        "Accept-Ranges": "bytes",
      });
      res.end(bytes);
      return true;
    }

    const teamConvDetailMatch = pathname.match(
      /^\/api\/elevenlabs\/conversations\/([A-Za-z0-9_-]+)$/,
    );
    if (req.method === "GET" && teamConvDetailMatch) {
      const conversationId = teamConvDetailMatch[1];
      const conversation = await getElevenLabsConversation(conversationId);
      const memberMap = buildAgentMemberMap();
      const linkedMembers = conversation.agent_id
        ? memberMap.get(conversation.agent_id) ?? []
        : [];
      const webhook = await loadConversationWebhookInfo(conversation);
      sendJson(res, 200, {
        conversation: {
          ...conversation,
          members: linkedMembers,
          webhook,
        },
      });
      return true;
    }

    if (req.method === "POST" && pathname === "/api/elevenlabs/outbound-call") {
      const body = (await readBody(req)) as {
        to_number?: string;
        agent_id?: string;
        agent_phone_number_id?: string;
        member_id?: string;
        first_message?: string;
      };
      const toNumber = String(body.to_number || "").trim();
      if (!toNumber) {
        sendJson(res, 400, { error: "to_number is required (E.164 format, e.g. +17862173303)." });
        return true;
      }
      const memberMap = buildAgentMemberMap();
      const agentId = String(body.agent_id || "").trim() || undefined;
      const inferredMemberId =
        String(body.member_id || "").trim() ||
        (agentId ? memberMap.get(agentId)?.[0]?.id : undefined);
      let result;
      try {
        result = await startElevenLabsTwilioOutboundCall({
          toNumber,
          agentId,
          agentPhoneNumberId: String(body.agent_phone_number_id || "").trim() || undefined,
          memberId: inferredMemberId,
          firstMessage: String(body.first_message || "").trim() || undefined,
        });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
        return true;
      }
      if (!result.success) {
        sendJson(res, 400, {
          ok: false,
          error: result.message || "Outbound call was rejected by Twilio/ElevenLabs.",
          result,
        });
        return true;
      }
      sendJson(res, 200, { ok: true, result });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/elevenlabs/conversations") {
      const queryAgentId = url.searchParams.get("agent_id")?.trim() || "";
      const limitParam = Number(url.searchParams.get("limit") || "50");
      const pageSize = Number.isFinite(limitParam) ? limitParam : 50;
      const [conversations, memberMap] = await Promise.all([
        listElevenLabsConversations({
          agentId: queryAgentId,
          pageSize,
        }),
        Promise.resolve(buildAgentMemberMap()),
      ]);
      sendJson(res, 200, {
        agent_id: queryAgentId || null,
        conversations: conversations.map((c) => ({
          ...c,
          members: c.agent_id ? memberMap.get(c.agent_id) ?? [] : [],
        })),
      });
      return true;
    }

    if (req.method === "GET" && pathname === "/api/elevenlabs/voices") {
      try {
        const voices = await listElevenLabsVoices();
        sendJson(res, 200, {
          voices: voices.map((v) => {
            const traits = [
              v.labels.accent,
              v.labels.gender,
              v.labels.age,
              v.labels.descriptive || v.labels.use_case,
            ]
              .filter(Boolean)
              .join(", ");
            return {
              voice_id: v.voice_id,
              name: v.name,
              category: v.category || "other",
              preview_url: v.preview_url,
              description: v.description,
              labels: v.labels,
              label: traits ? `${v.name} — ${traits}` : v.name,
            };
          }),
        });
      } catch (err) {
        sendJson(res, 200, {
          voices: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    return false;
}
