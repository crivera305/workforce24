import {
  formatElevenLabsConversationList,
  listElevenLabsAgents,
  listElevenLabsConversations,
  listElevenLabsPhoneNumbers,
  listElevenLabsVoices,
} from "./elevenlabs.js";
import { readMemberElevenLabsPublicSettings } from "./elevenlabs-app.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import { getSecretStatus } from "../../../../bot/lib/team-settings.js";
import {
  appSkillPermissions,
  formatDelegationPrefix,
  logDelegation,
  resolveCapabilityActor,
} from "../../../../bot/lib/member-chat-support.js";
import type { HostChatArgs, HostChatResult } from "../../../../bot/lib/app-plugin.js";

const ELEVENLABS_WRITE_OR_COMPLEX_RE =
  /\b(create|new|add|update|edit|change|modify|delete|remove|rewrite|configure|push|pull|call|dial|ring|sms|text|analyze|compare|summarize|draft|explain|design|build|test|debug)\b/;
const ELEVENLABS_BRAND_RE = /\b(eleven\s*labs|11\s*labs)\b/;
const READ_LIST_VERB_RE = /\b(list|show|get|fetch|what|which|how many|view|see|display|check)\b/;

export function memberCanListElevenLabsAgents(memberId: string): boolean {
  const perms = appSkillPermissions(memberId, "elevenlabs");
  if (!perms) return false;
  return (
    perms.tools.includes("elevenlabs.agents") ||
    perms.procedures.includes("elevenlabs.list-voice-agents")
  );
}

export function memberCanListElevenLabsVoices(memberId: string): boolean {
  const perms = appSkillPermissions(memberId, "elevenlabs");
  if (!perms) return false;
  return (
    perms.tools.includes("elevenlabs.voices") ||
    perms.tools.includes("elevenlabs.tts")
  );
}

export function memberCanListElevenLabsPhoneNumbers(memberId: string): boolean {
  const perms = appSkillPermissions(memberId, "elevenlabs");
  if (!perms) return false;
  return (
    perms.tools.includes("elevenlabs.agents") ||
    perms.tools.includes("elevenlabs.calls")
  );
}

/** True when the user is asking for a direct list of ElevenLabs voice agents. */
export function wantsElevenLabsAgentList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (ELEVENLABS_WRITE_OR_COMPLEX_RE.test(text)) return false;
  if (/\b(phone\s+numbers?|numbers?)\b/.test(text)) return false;
  if (ELEVENLABS_BRAND_RE.test(text) && /\b(voice\s+)?agents?\b/.test(text)) {
    return (
      READ_LIST_VERB_RE.test(text) ||
      /^(?:our\s+|my\s+)?(?:eleven\s*labs|11\s*labs)\s+(?:voice\s+)?agents?\??$/.test(text)
    );
  }
  if (/\bvoice\s+agents?\b/.test(text)) {
    return (
      READ_LIST_VERB_RE.test(text) ||
      /^(?:our\s+|my\s+)?voice\s+agents?\??$/.test(text)
    );
  }
  return false;
}

/** True when the user is asking for a direct list of ElevenLabs voices. */
export function wantsElevenLabsVoiceList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (ELEVENLABS_WRITE_OR_COMPLEX_RE.test(text)) return false;
  if (/\bagents?\b/.test(text) || /\bnumbers?\b/.test(text)) return false;
  if (!ELEVENLABS_BRAND_RE.test(text) || !/\bvoices?\b/.test(text)) return false;
  return (
    READ_LIST_VERB_RE.test(text) ||
    /^(?:our\s+|my\s+|available\s+)?(?:eleven\s*labs|11\s*labs)\s+voices?\??$/.test(text)
  );
}

/** True when the user is asking for a direct list of ElevenLabs linked phone numbers. */
export function wantsElevenLabsPhoneNumberList(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (ELEVENLABS_WRITE_OR_COMPLEX_RE.test(text)) return false;
  if (!ELEVENLABS_BRAND_RE.test(text) || !/\b(phone\s+)?numbers?\b/.test(text)) return false;
  return (
    READ_LIST_VERB_RE.test(text) ||
    /^(?:our\s+|my\s+|linked\s+)?(?:eleven\s*labs|11\s*labs)\s+(?:phone\s+)?numbers?\??$/.test(
      text,
    )
  );
}

/** True when the user is asking for a direct list of recent ElevenLabs calls / call history. */
export function wantsElevenLabsCallHistory(message: string): boolean {
  const text = message.trim().toLowerCase();
  if (!text || text.includes("\n") || text.length > 200) return false;
  if (/\b(make|place|start|dial|ring|create|delete|remove|analyze|compare|summarize|draft)\b/.test(text)) {
    return false;
  }
  if (!ELEVENLABS_BRAND_RE.test(text) || !/\b(calls?|call\s+history|call\s+logs?|conversations?|transcripts?)\b/.test(text)) {
    return false;
  }
  return (
    /\b(list|show|get|fetch|check|read|recent|latest|history|logs?|what|which|how many|view|see)\b/.test(
      text,
    ) ||
    /^(?:our\s+|my\s+|recent\s+)?(?:eleven\s*labs|11\s*labs)\s+(?:calls?|call\s+history|call\s+logs?|conversations?)\??$/.test(
      text,
    )
  );
}

export async function tryHostElevenLabsFetch(
  memberId: string,
  userMessage: string,
): Promise<{ reply: string; agentId: string } | null> {
  if (wantsElevenLabsAgentList(userMessage)) {
    const actor = resolveCapabilityActor(memberId, memberCanListElevenLabsAgents);
    if (!actor) {
      return {
        reply:
          "ElevenLabs voice agent list is not enabled for you or anyone on your Delegation roster. Enable `elevenlabs.agents` / `elevenlabs.list-voice-agents` on Apps (or grant an ElevenLabs-capable delegate).",
        agentId: "host:elevenlabs_list_agents",
      };
    }
    try {
      const agents = await listElevenLabsAgents({ pageSize: 50 });
      const memberCfg = readMemberElevenLabsPublicSettings(actor.actorId);
      const assignedId = memberCfg.agent_id || "";
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, "elevenlabs_list_agents", {
        count: agents.length,
      });
      appendMemberLog(memberId, {
        level: "action",
        source: "elevenlabs.agents",
        message: `Listed ${agents.length} ElevenLabs voice agents`,
        details: {
          count: agents.length,
          agent_ids: agents.map((a) => a.agent_id).slice(0, 50),
          actor_id: actor.actorId,
          delegated: Boolean(actor.delegatedFrom),
        },
      });
      const body = agents.length
        ? `ElevenLabs voice agents: ${agents.length}\n${agents
            .map((a, idx) => {
              const tags = a.tags.length ? ` · tags: ${a.tags.join(", ")}` : "";
              const assigned = assignedId && a.agent_id === assignedId ? " · assigned to this member" : "";
              return `${idx + 1}. ${a.name} (${a.agent_id})${tags}${assigned}`;
            })
            .join("\n")}`
        : "No ElevenLabs voice agents found in this account.";
      return {
        reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
        agentId: "host:elevenlabs_list_agents",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendMemberLog(memberId, {
        level: "error",
        source: "elevenlabs.agents",
        message,
      });
      return {
        reply: `Could not list ElevenLabs voice agents: ${message}`,
        agentId: "host:elevenlabs_list_agents",
      };
    }
  }

  if (wantsElevenLabsVoiceList(userMessage)) {
    const actor = resolveCapabilityActor(memberId, memberCanListElevenLabsVoices);
    if (!actor) {
      return {
        reply:
          "ElevenLabs voice list is not enabled for you or anyone on your Delegation roster. Enable `elevenlabs.voices` (or `elevenlabs.tts`) on Apps.",
        agentId: "host:elevenlabs_list_voices",
      };
    }
    try {
      const voices = await listElevenLabsVoices();
      const memberCfg = readMemberElevenLabsPublicSettings(actor.actorId);
      const defaultVoiceId = memberCfg.voice_id || "";
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, "elevenlabs_list_voices", {
        count: voices.length,
      });
      appendMemberLog(memberId, {
        level: "action",
        source: "elevenlabs.voices",
        message: `Listed ${voices.length} ElevenLabs voices`,
        details: {
          count: voices.length,
          actor_id: actor.actorId,
          delegated: Boolean(actor.delegatedFrom),
        },
      });
      const body = voices.length
        ? `ElevenLabs voices: ${voices.length}\n${voices
            .map((v, idx) => {
              const meta = [
                v.category || null,
                v.labels?.accent || null,
                v.labels?.gender || null,
              ].filter(Boolean);
              const metaStr = meta.length ? ` · ${meta.join(", ")}` : "";
              const isDefault = defaultVoiceId && v.voice_id === defaultVoiceId ? " · member default" : "";
              return `${idx + 1}. ${v.name} (${v.voice_id})${metaStr}${isDefault}`;
            })
            .join("\n")}`
        : "No ElevenLabs voices returned.";
      return {
        reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
        agentId: "host:elevenlabs_list_voices",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendMemberLog(memberId, {
        level: "error",
        source: "elevenlabs.voices",
        message,
      });
      return {
        reply: `Could not list ElevenLabs voices: ${message}`,
        agentId: "host:elevenlabs_list_voices",
      };
    }
  }

  if (wantsElevenLabsPhoneNumberList(userMessage)) {
    const actor = resolveCapabilityActor(memberId, memberCanListElevenLabsPhoneNumbers);
    if (!actor) {
      return {
        reply:
          "ElevenLabs phone numbers are not enabled for you or anyone on your Delegation roster. Enable `elevenlabs.agents` or `elevenlabs.calls` on Apps.",
        agentId: "host:elevenlabs_list_phone_numbers",
      };
    }
    try {
      const numbers = await listElevenLabsPhoneNumbers();
      logDelegation(
        memberId,
        actor.actorId,
        actor.delegatedFrom,
        "elevenlabs_list_phone_numbers",
        { count: numbers.length },
      );
      appendMemberLog(memberId, {
        level: "action",
        source: "elevenlabs.phone_numbers",
        message: `Listed ${numbers.length} ElevenLabs phone numbers`,
        details: {
          count: numbers.length,
          actor_id: actor.actorId,
          delegated: Boolean(actor.delegatedFrom),
        },
      });
      const body = numbers.length
        ? `ElevenLabs phone numbers: ${numbers.length}\n${numbers
            .map((n, idx) => {
              const label = n.label ? ` · ${n.label}` : "";
              const agent = n.assigned_agent_name
                ? ` · agent: ${n.assigned_agent_name}`
                : n.assigned_agent_id
                  ? ` · agent: ${n.assigned_agent_id}`
                  : "";
              return `${idx + 1}. ${n.phone_number} (${n.phone_number_id}) · ${n.provider}${label}${agent}`;
            })
            .join("\n")}`
        : "No phone numbers are linked in ElevenLabs yet. Import a Twilio, SIP Trunk, or Exotel number in ElevenLabs Telephony first.";
      return {
        reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
        agentId: "host:elevenlabs_list_phone_numbers",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendMemberLog(memberId, {
        level: "error",
        source: "elevenlabs.phone_numbers",
        message,
      });
      return {
        reply: `Could not list ElevenLabs phone numbers: ${message}`,
        agentId: "host:elevenlabs_list_phone_numbers",
      };
    }
  }

  if (wantsElevenLabsCallHistory(userMessage)) {
    const actor = resolveCapabilityActor(memberId, memberCanListElevenLabsPhoneNumbers);
    if (!actor) {
      return {
        reply:
          "ElevenLabs call history is not enabled for you or anyone on your Delegation roster. Enable `elevenlabs.calls` or `elevenlabs.agents` on Apps.",
        agentId: "host:elevenlabs_list_calls",
      };
    }
    try {
      const calls = await listElevenLabsConversations({ memberId: actor.actorId, pageSize: 15 });
      logDelegation(memberId, actor.actorId, actor.delegatedFrom, "elevenlabs_list_calls", {
        count: calls.length,
      });
      appendMemberLog(memberId, {
        level: "action",
        source: "elevenlabs.calls",
        message: `Listed ${calls.length} recent ElevenLabs calls`,
        details: {
          count: calls.length,
          actor_id: actor.actorId,
          delegated: Boolean(actor.delegatedFrom),
        },
      });
      const body = calls.length
        ? `Recent ElevenLabs calls: ${calls.length}\n${formatElevenLabsConversationList(calls)}`
        : "No ElevenLabs calls recorded yet for this voice agent.";
      return {
        reply: `${formatDelegationPrefix(actor.actorId, actor.delegatedFrom)}${body}`,
        agentId: "host:elevenlabs_list_calls",
      };
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      appendMemberLog(memberId, {
        level: "error",
        source: "elevenlabs.calls",
        message,
      });
      return {
        reply: `Could not list ElevenLabs call history: ${message}`,
        agentId: "host:elevenlabs_list_calls",
      };
    }
  }

  return null;
}


export async function tryHostChat(args: HostChatArgs): Promise<HostChatResult | null> {
  return tryHostElevenLabsFetch(args.memberId, args.message);
}

export function memberContextLines(memberId: string): string[] {
  const app = appSkillPermissions(memberId, "elevenlabs");
  if (!app) return [];
  const cfg = readMemberElevenLabsPublicSettings(memberId);
  if (!cfg.apiKeyConfigured) {
    return [
      "- ElevenLabs is assigned, but ELEVENLABS_API_KEY is not configured in Team Settings → Apps → ElevenLabs.",
    ];
  }
  const parts = [
    cfg.agent_id ? `voice agent=${cfg.agent_id}` : null,
    cfg.agent_phone_number_id ? `phone_number_id=${cfg.agent_phone_number_id}` : null,
    cfg.voice_id ? `default voice=${cfg.voice_id}` : null,
  ].filter(Boolean);
  return [
    `- ElevenLabs voice agents app is connected${parts.length ? ` (${parts.join(", ")})` : " (configure this member's Voice Agent ID and Phone Number ID under Member → Apps → ElevenLabs)"}.`,
  ];
}
