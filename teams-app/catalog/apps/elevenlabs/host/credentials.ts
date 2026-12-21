import { readJsonSafe } from "../../../../bot/lib/safe-json.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export type ElevenLabsValidation = {
  ok: boolean;
  error: string | null;
  user: string | null;
  tier: string | null;
  agent_id: string | null;
  agent_name: string | null;
  phone_number_id: string | null;
  phone_number: string | null;
  source: "input" | "saved";
};

/** Validate a pasted ElevenLabs API key (or the saved team secret when blank), and optionally verify a voice agent id and linked phone number id. */
export async function validateElevenLabsCredentials(
  apiKeyCandidate?: string | null,
  agentIdCandidate?: string | null,
  phoneNumberIdCandidate?: string | null,
): Promise<ElevenLabsValidation> {
  const trimmedKey = typeof apiKeyCandidate === "string" ? apiKeyCandidate.trim() : "";
  const apiKey = trimmedKey || resolveSecret("ELEVENLABS_API_KEY");
  const source: "input" | "saved" = trimmedKey ? "input" : "saved";
  const agentId = typeof agentIdCandidate === "string" ? agentIdCandidate.trim() : "";
  const phoneNumberId =
    typeof phoneNumberIdCandidate === "string" ? phoneNumberIdCandidate.trim() : "";

  if (!apiKey) {
    return {
      ok: false,
      error: "Paste an ElevenLabs API key in Team Settings → Apps → ElevenLabs first.",
      user: null,
      tier: null,
      agent_id: agentId || null,
      agent_name: null,
      phone_number_id: phoneNumberId || null,
      phone_number: null,
      source,
    };
  }

  try {
    const userRes = await fetch("https://api.elevenlabs.io/v1/user", {
      method: "GET",
      headers: {
        "xi-api-key": apiKey,
        accept: "application/json",
      },
    });
    const userData = await readJsonSafe<{
      first_name?: string;
      user_id?: string;
      subscription?: { tier?: string };
      detail?: { message?: string; status?: string } | string;
    }>(userRes, "ElevenLabs user");

    if (!userRes.ok) {
      const detailMsg =
        typeof userData.detail === "string"
          ? userData.detail
          : userData.detail?.message || userData.detail?.status;
      return {
        ok: false,
        error: detailMsg || `HTTP ${userRes.status}`,
        user: null,
        tier: null,
        agent_id: agentId || null,
        agent_name: null,
        phone_number_id: phoneNumberId || null,
        phone_number: null,
        source,
      };
    }

    const userLabel = userData.first_name || userData.user_id || null;
    const tier = userData.subscription?.tier ?? null;
    let resolvedAgentId: string | null = null;
    let resolvedAgentName: string | null = null;
    let resolvedPhoneId: string | null = null;
    let resolvedPhoneNumber: string | null = null;

    if (agentId) {
      const agentRes = await fetch(
        `https://api.elevenlabs.io/v1/convai/agents/${encodeURIComponent(agentId)}`,
        {
          method: "GET",
          headers: {
            "xi-api-key": apiKey,
            accept: "application/json",
          },
        },
      );
      const agentData = await readJsonSafe<{
        agent_id?: string;
        name?: string;
        detail?: { message?: string } | string;
      }>(agentRes, "ElevenLabs agent");
      if (!agentRes.ok) {
        const detailMsg =
          typeof agentData.detail === "string"
            ? agentData.detail
            : agentData.detail?.message;
        return {
          ok: false,
          error: `API key is valid, but voice agent "${agentId}" returned ${detailMsg || `HTTP ${agentRes.status}`}.`,
          user: userLabel,
          tier,
          agent_id: agentId,
          agent_name: null,
          phone_number_id: phoneNumberId || null,
          phone_number: null,
          source,
        };
      }
      resolvedAgentId = agentData.agent_id || agentId;
      resolvedAgentName = agentData.name || null;
    }

    if (phoneNumberId) {
      const phoneRes = await fetch(
        `https://api.elevenlabs.io/v1/convai/phone-numbers/${encodeURIComponent(phoneNumberId)}`,
        {
          method: "GET",
          headers: {
            "xi-api-key": apiKey,
            accept: "application/json",
          },
        },
      );
      const phoneData = await readJsonSafe<{
        phone_number_id?: string;
        phone_number?: string;
        detail?: { message?: string } | string;
      }>(phoneRes, "ElevenLabs phone number");
      if (!phoneRes.ok) {
        const detailMsg =
          typeof phoneData.detail === "string"
            ? phoneData.detail
            : phoneData.detail?.message;
        return {
          ok: false,
          error: `API key is valid, but phone number ID "${phoneNumberId}" returned ${detailMsg || `HTTP ${phoneRes.status}`}.`,
          user: userLabel,
          tier,
          agent_id: resolvedAgentId,
          agent_name: resolvedAgentName,
          phone_number_id: phoneNumberId,
          phone_number: null,
          source,
        };
      }
      resolvedPhoneId = phoneData.phone_number_id || phoneNumberId;
      resolvedPhoneNumber = phoneData.phone_number || null;
    }

    return {
      ok: true,
      error: null,
      user: userLabel,
      tier,
      agent_id: resolvedAgentId,
      agent_name: resolvedAgentName,
      phone_number_id: resolvedPhoneId,
      phone_number: resolvedPhoneNumber,
      source,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      user: null,
      tier: null,
      agent_id: agentId || null,
      agent_name: null,
      phone_number_id: phoneNumberId || null,
      phone_number: null,
      source,
    };
  }
}
