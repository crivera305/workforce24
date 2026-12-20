import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  coerceE164PhoneNumber,
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import {
  getElevenLabsAgent,
  getElevenLabsConversation,
  listElevenLabsAgents,
  listElevenLabsConversations,
  listElevenLabsPhoneNumbers,
  listElevenLabsVoices,
  startElevenLabsTwilioOutboundCall,
  synthesizeElevenLabsSpeech,
} from "./elevenlabs.js";
import { readMemberElevenLabsPublicSettings } from "./elevenlabs-app.js";

export function buildElevenlabsMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const tools: MemberAppTool[] = [];
  const secrets = ctx.secrets as Record<string, any>;
  const memberId = ctx.memberId;
  const elevenPerms = getAppPerms(ctx.apps, "elevenlabs");
  const elevenCfg = elevenPerms ? readMemberElevenLabsPublicSettings(ctx.memberId) : null;
  if (elevenPerms && isAppEnabled("elevenlabs") && elevenCfg?.apiKeyConfigured) {
    if (hasAnyPerm(elevenPerms, ["elevenlabs.agents"], ["elevenlabs.list-voice-agents"])) {
      tools.push({
        name: "elevenlabs_list_agents",
        description: "List ElevenLabs Conversational AI voice agents on the account.",
        parameters: {
          type: "object",
          properties: {
            page_size: { type: "number", description: "Max agents to return (default 50)." },
          },
        },
        execute: async (input) => {
          const agents = await listElevenLabsAgents({
            pageSize: typeof input.page_size === "number" ? input.page_size : 50,
          });
          return { ok: true, count: agents.length, assigned_agent_id: elevenCfg.agent_id || null, agents };
        },
      });
    }

    if (hasAnyPerm(elevenPerms, ["elevenlabs.agents"], ["elevenlabs.get-voice-agent"])) {
      tools.push({
        name: "elevenlabs_get_agent",
        description: "Fetch detailed configuration for an ElevenLabs voice agent.",
        parameters: {
          type: "object",
          properties: {
            agent_id: { type: "string", description: "ElevenLabs agent_id (defaults to member's assigned agent)." },
          },
        },
        execute: async (input) => {
          const agentId = String(input.agent_id || elevenCfg.agent_id || "").trim();
          if (!agentId) throw new Error("agent_id is required.");
          const agent = await getElevenLabsAgent(agentId);
          return { ok: true, agent };
        },
      });
    }

    if (hasAnyPerm(elevenPerms, ["elevenlabs.voices", "elevenlabs.tts"])) {
      tools.push({
        name: "elevenlabs_list_voices",
        description: "List available ElevenLabs voices.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const voices = await listElevenLabsVoices();
          return { ok: true, count: voices.length, voices: voices.slice(0, 50) };
        },
      });
    }

    if (hasAnyPerm(elevenPerms, ["elevenlabs.agents", "elevenlabs.calls"])) {
      tools.push({
        name: "elevenlabs_list_phone_numbers",
        description: "List Twilio/SIP phone numbers linked to ElevenLabs Conversational AI.",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          const phone_numbers = await listElevenLabsPhoneNumbers();
          return {
            ok: true,
            count: phone_numbers.length,
            assigned_phone_number_id: elevenCfg.agent_phone_number_id || null,
            phone_numbers,
          };
        },
      });
    }

    if (hasAnyPerm(elevenPerms, ["elevenlabs.calls"], ["elevenlabs.start-outbound-voice-call"])) {
      tools.push({
        name: "elevenlabs_start_outbound_call",
        description:
          "Start an interactive outbound AI voice agent call using ElevenLabs Conversational AI over Twilio. Use this when the user specifically wants an interactive ElevenLabs AI voice agent conversation (use twilio_place_call for simple spoken reminder/TTS calls).",
        parameters: {
          type: "object",
          properties: {
            to_number: { type: "string", description: "Destination phone number." },
            agent_id: {
              type: "string",
              description: "Optional ElevenLabs agent_id (defaults to this member's assigned voice agent).",
            },
            agent_phone_number_id: {
              type: "string",
              description: "Optional ElevenLabs phone number ID (phnum_..., defaults to member's linked line).",
            },
            first_message: {
              type: "string",
              description: "Optional opening greeting override spoken by the voice agent.",
            },
          },
          required: ["to_number"],
        },
        execute: async (input) => {
          const result = await startElevenLabsTwilioOutboundCall({
            toNumber: coerceE164PhoneNumber(input.to_number),
            agentId: typeof input.agent_id === "string" ? input.agent_id : undefined,
            agentPhoneNumberId:
              typeof input.agent_phone_number_id === "string"
                ? input.agent_phone_number_id
                : undefined,
            memberId: ctx.memberId,
            firstMessage: typeof input.first_message === "string" ? input.first_message : undefined,
          });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "elevenlabs.calls",
            message: `Started ElevenLabs outbound voice call to ${result.to_number} (${result.call_sid || result.conversation_id || "ok"})`,
            details: { ...result },
          });
          return { ok: true, ...result };
        },
      });
    }

    if (hasAnyPerm(elevenPerms, ["elevenlabs.tts"], ["elevenlabs.synthesize-speech"])) {
      tools.push({
        name: "elevenlabs_synthesize_speech",
        description: "Synthesize speech with ElevenLabs and save the MP3 in this member's workspace.",
        parameters: {
          type: "object",
          properties: {
            text: { type: "string", description: "Text to speak." },
            voice_id: { type: "string", description: "Optional ElevenLabs voice id." },
            model_id: { type: "string", description: "Optional ElevenLabs model id." },
            filename: { type: "string", description: "Optional output filename." },
          },
          required: ["text"],
        },
        execute: async (input) => {
          const result = await synthesizeElevenLabsSpeech({
            text: String(input.text || "").trim(),
            voiceId: typeof input.voice_id === "string" ? input.voice_id : undefined,
            modelId: typeof input.model_id === "string" ? input.model_id : undefined,
            filename: typeof input.filename === "string" ? input.filename : undefined,
            memberId: ctx.memberId,
          });
          appendMemberLog(ctx.memberId, {
            level: "action",
            source: "elevenlabs.tts",
            message: result.relative_path
              ? `Synthesized speech to ${result.relative_path}`
              : `Synthesized ${result.bytes} bytes of speech`,
            details: { voice_id: result.voice_id, bytes: result.bytes, path: result.relative_path },
          });
          return { ok: true, ...result };
        },
      });
    }

    if (hasAnyPerm(elevenPerms, ["elevenlabs.agents", "elevenlabs.calls"], ["elevenlabs.inspect-call-transcript"])) {
      tools.push({
        name: "elevenlabs_list_calls",
        description: "List recent ElevenLabs Conversational AI call conversations.",
        parameters: {
          type: "object",
          properties: {
            agent_id: { type: "string", description: "Optional filter by agent_id." },
            page_size: { type: "number", description: "Max calls to return (default 20)." },
          },
        },
        execute: async (input) => {
          const calls = await listElevenLabsConversations({
            agentId: typeof input.agent_id === "string" ? input.agent_id : elevenCfg.agent_id || undefined,
            pageSize: typeof input.page_size === "number" ? input.page_size : 20,
          });
          return { ok: true, count: calls.length, calls };
        },
      });

      tools.push({
        name: "elevenlabs_get_call_transcript",
        description: "Fetch the full transcript and summary for an ElevenLabs conversation ID.",
        parameters: {
          type: "object",
          properties: {
            conversation_id: { type: "string", description: "ElevenLabs conversation_id." },
          },
          required: ["conversation_id"],
        },
        execute: async (input) => {
          const conversationId = String(input.conversation_id || "").trim();
          if (!conversationId) throw new Error("conversation_id is required.");
          const conversation = await getElevenLabsConversation(conversationId);
          return { ok: true, conversation };
        },
      });
    }
  }

  // ---------------------------------------------------------------------------
  
  return tools;
}
