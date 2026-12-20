import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type { StepRunContext, WorkflowExecuteHelpers, WorkflowStepTypeDef } from "../../../../bot/lib/app-plugin.js";
import {
  formatElevenLabsAgents,
  formatElevenLabsConversation,
  getElevenLabsConversation,
  listElevenLabsAgents,
  listElevenLabsConversations,
  startElevenLabsTwilioOutboundCall,
  synthesizeElevenLabsSpeech,
} from "./elevenlabs.js";

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "elevenlabs.list_agents",
    label: "ElevenLabs: list voice agents",
    description: "List Conversational AI voice agents configured in ElevenLabs.",
    fields: [
      { key: "search", label: "Search (optional)", placeholder: "Support agent" },
      { key: "limit", label: "Limit", placeholder: "20", defaultValue: "20" },
    ],
  },
  {
    type: "elevenlabs.list_conversations",
    label: "ElevenLabs: fetch voice call",
    description:
      "Fetch completed ElevenLabs voice calls and load the full transcript, summary, and collected data for the next matching call.",
    fields: [
      {
        key: "agent_id",
        label: "Voice agent ID (optional)",
        placeholder: "agent_… (leave blank for all agents)",
      },
      {
        key: "conversation_id",
        label: "Specific conversation ID (optional)",
        placeholder: "{{input.conversation_id}} (overrides list lookup when set)",
      },
      {
        key: "status",
        label: "Call status filter",
        placeholder: "done (or all)",
        defaultValue: "done",
      },
      {
        key: "min_duration_secs",
        label: "Minimum call duration (secs, optional)",
        placeholder: "15",
      },
      {
        key: "sort",
        label: "Pick order",
        placeholder: "oldest or newest",
        defaultValue: "oldest",
        options: [
          { value: "oldest", label: "Oldest first (queue)" },
          { value: "newest", label: "Newest first" },
        ],
      },
      { key: "limit", label: "Max calls to scan", placeholder: "25", defaultValue: "25" },
    ],
  },
  {
    type: "elevenlabs.outbound_call",
    label: "ElevenLabs: start outbound voice call",
    description:
      "Place an outbound phone call with an ElevenLabs voice agent over a linked Twilio phone number.",
    fields: [
      {
        key: "to_number",
        label: "Destination phone (E.164)",
        placeholder: "{{input.phone}} or +15551234567",
        required: true,
      },
      {
        key: "agent_id",
        label: "Voice agent ID (optional)",
        placeholder: "agent_… (uses member default)",
      },
      {
        key: "agent_phone_number_id",
        label: "Phone number ID (optional)",
        placeholder: "phnum_… (uses member default)",
      },
      {
        key: "first_message",
        label: "First message override (optional)",
        placeholder: "Hi {{input.name}}, calling with an update…",
      },
      {
        key: "dynamic_variables",
        label: "Dynamic variables JSON (optional)",
        placeholder: '{"customer_name":"{{input.name}}"}',
      },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
  },
  {
    type: "elevenlabs.get_conversation",
    label: "ElevenLabs: get call transcript",
    description: "Fetch status, summary, and transcript for an ElevenLabs voice conversation.",
    fields: [
      {
        key: "conversation_id",
        label: "Conversation ID",
        placeholder: "{{previous.conversation_id}}",
        required: true,
      },
    ],
  },
  {
    type: "elevenlabs.text_to_speech",
    label: "ElevenLabs: text to speech",
    description: "Synthesize speech audio (MP3) into the member workspace under voice/.",
    fields: [
      {
        key: "text",
        label: "Text to speak",
        placeholder: "{{previous.text}}",
        required: true,
      },
      {
        key: "voice_id",
        label: "Voice ID (optional)",
        placeholder: "Uses member default Voice ID",
      },
      {
        key: "model_id",
        label: "Model ID (optional)",
        placeholder: "eleven_multilingual_v2",
        defaultValue: "eleven_multilingual_v2",
      },
      {
        key: "filename",
        label: "Output filename (optional)",
        placeholder: "briefing.mp3",
      },
      { key: "member", label: "Member (optional)", placeholder: "uses the workflow member" },
    ],
  }
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "elevenlabs.list_agents": {
        const search = helpers.configString(step, "search", ctx) || undefined;
        const limit = Number(helpers.configString(step, "limit", ctx)) || 20;
        helpers.log("Listing ElevenLabs voice agents…");
        const agents = await listElevenLabsAgents({ search, pageSize: limit });
        return {
          count: agents.length,
          empty: agents.length === 0,
          agents,
          text: formatElevenLabsAgents(agents),
        };
    }
    case "elevenlabs.list_conversations": {
        const explicitId = helpers.configString(step, "conversation_id", ctx).trim();
        const agentId = helpers.configString(step, "agent_id", ctx).trim() || undefined;
        const statusFilter = (helpers.configString(step, "status", ctx).trim() || "done").toLowerCase();
        const minDurationRaw = helpers.configString(step, "min_duration_secs", ctx).trim();
        const minDuration = minDurationRaw ? Number(minDurationRaw) : 0;
        const sortRaw = helpers.configString(step, "sort", ctx).trim().toLowerCase();
        const sort: "oldest" | "newest" = sortRaw === "newest" ? "newest" : "oldest";
        const limit = Math.max(1, Math.min(100, Number(helpers.configString(step, "limit", ctx)) || 25));

        const buildConversationOutput = (
          conv: Awaited<ReturnType<typeof getElevenLabsConversation>>,
          matchedCount: number,
          conversations: Array<Record<string, unknown>>,
        ) => {
          const transcriptText = conv.transcript
            .filter((t) => String(t.message || "").trim().length > 0)
            .map((t) => `[${t.role}] ${t.message}`)
            .join("\n");
          const dataCollectionJson = JSON.stringify(conv.data_collection ?? [], null, 2);
          return {
            ...conv,
            count: matchedCount,
            empty: false,
            transcript_text: transcriptText,
            data_collection_json: dataCollectionJson,
            conversations,
            text: formatElevenLabsConversation(conv),
          };
        };

        if (explicitId) {
          helpers.log(`Fetching specified ElevenLabs conversation ${explicitId}…`);
          const conv = await getElevenLabsConversation(explicitId);
          return buildConversationOutput(conv, 1, [
            {
              conversation_id: conv.conversation_id,
              agent_id: conv.agent_id,
              agent_name: conv.agent_name ?? null,
              status: conv.status,
              call_duration_secs: conv.call_duration_secs,
            },
          ]);
        }

        helpers.log(
          `Scanning ElevenLabs conversations${agentId ? ` for agent ${agentId}` : ""} (status=${statusFilter}, limit=${limit})…`,
        );
        const rawList = await listElevenLabsConversations({ agentId, pageSize: limit });
        const candidates = rawList.filter((c) => {
          if (statusFilter !== "all" && statusFilter !== "*") {
            if (String(c.status || "").toLowerCase() !== statusFilter) return false;
          }
          if (Number.isFinite(minDuration) && minDuration > 0) {
            if ((c.call_duration_secs ?? 0) < minDuration) return false;
          }
          return true;
        });

        candidates.sort((a, b) => {
          const ta = a.start_time_unix_secs ?? 0;
          const tb = b.start_time_unix_secs ?? 0;
          return sort === "oldest" ? ta - tb : tb - ta;
        });

        if (candidates.length === 0) {
          const emptyMsg = "No matching ElevenLabs conversations found.";
          helpers.log(emptyMsg);
          return {
            count: 0,
            empty: true,
            conversation_id: null,
            conversations: [],
            text: emptyMsg,
          };
        }

        const picked = candidates[0];
        helpers.log(
          `Selected conversation ${picked.conversation_id} (${picked.call_duration_secs ?? 0}s · ${candidates.length} matching); loading full transcript & collected data…`,
        );
        const conv = await getElevenLabsConversation(picked.conversation_id);
        return buildConversationOutput(
          conv,
          candidates.length,
          candidates.map((c) => ({
            conversation_id: c.conversation_id,
            agent_id: c.agent_id,
            agent_name: c.agent_name ?? null,
            status: c.status,
            call_duration_secs: c.call_duration_secs,
            start_time_unix_secs: c.start_time_unix_secs,
            call_summary_title: c.call_summary_title ?? null,
          })),
        );
    }
    case "elevenlabs.outbound_call": {
        const toNumber = helpers.configString(step, "to_number", ctx);
        const agentId = helpers.configString(step, "agent_id", ctx) || undefined;
        const agentPhoneNumberId = helpers.configString(step, "agent_phone_number_id", ctx) || undefined;
        const firstMessage = helpers.configString(step, "first_message", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        const rawVars = helpers.configString(step, "dynamic_variables", ctx);
        let dynamicVariables: Record<string, string | number | boolean> | undefined;
        if (rawVars) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(rawVars);
          } catch {
            throw new Error("dynamic_variables must be valid JSON.");
          }
          if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
            dynamicVariables = parsed as Record<string, string | number | boolean>;
          }
        }
        helpers.log(`Starting ElevenLabs voice call to ${toNumber}…`);
        const res = await startElevenLabsTwilioOutboundCall({
          toNumber,
          agentId,
          agentPhoneNumberId,
          memberId,
          firstMessage,
          dynamicVariables,
        });
        return {
          ...res,
          text: `Started ElevenLabs voice call to ${res.to_number} (agent ${res.agent_id}${
            res.conversation_id ? ` · conversation ${res.conversation_id}` : ""
          }${res.call_sid ? ` · Twilio SID ${res.call_sid}` : ""})`,
        };
    }
    case "elevenlabs.get_conversation": {
        const conversationId = helpers.configString(step, "conversation_id", ctx);
        helpers.log(`Fetching ElevenLabs conversation ${conversationId}…`);
        const conv = await getElevenLabsConversation(conversationId);
        const transcriptText = conv.transcript
          .filter((t) => String(t.message || "").trim().length > 0)
          .map((t) => `[${t.role}] ${t.message}`)
          .join("\n");
        return {
          ...conv,
          transcript_text: transcriptText,
          data_collection_json: JSON.stringify(conv.data_collection ?? [], null, 2),
          text: formatElevenLabsConversation(conv),
        };
    }
    case "elevenlabs.text_to_speech": {
        const text = helpers.configString(step, "text", ctx);
        const voiceId = helpers.configString(step, "voice_id", ctx) || undefined;
        const modelId = helpers.configString(step, "model_id", ctx) || undefined;
        const filename = helpers.configString(step, "filename", ctx) || undefined;
        const memberId = helpers.configString(step, "member", ctx) || ctx.defaultMemberId || undefined;
        helpers.log("Synthesizing speech with ElevenLabs…");
        const res = await synthesizeElevenLabsSpeech({
          text,
          voiceId,
          modelId,
          memberId,
          filename,
        });
        return {
          ...res,
          text: res.relative_path
            ? `Synthesized ${res.bytes} bytes to ${res.relative_path} (voice ${res.voice_id})`
            : `Synthesized ${res.bytes} bytes (voice ${res.voice_id})`,
        };
    }
    default:
      return undefined;
  }
}
