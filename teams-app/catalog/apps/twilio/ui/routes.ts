import { validateTwilioCredentials } from "../host/credentials.js";
import {
  DEFAULT_TWILIO_TTS_VOICE,
  TWILIO_TTS_VOICES,
  getTwilioAccountOverview,
  getTwilioAlert,
  listTwilioAlerts,
  listTwilioCalls,
  listTwilioMessages,
  listTwilioPhoneNumbers,
  placeTwilioCall,
  sendTwilioSms,
} from "../host/twilio.js";
import { errorMessage } from "../../../../bot/lib/safe-json.js";
import { readBody, sendJson } from "../../../../ui/http.js";
import type { IntegrationRoutePlugin } from "../../../../ui/routes/integrations/registry.js";

const twilioPlugin: IntegrationRoutePlugin = {
  id: "twilio",

  async handleTeamRoute({ req, res, url, pathname }) {
    if (req.method === "POST" && pathname === "/api/team-settings/secrets/twilio/validate") {
      const body = (await readBody(req)) as {
        TWILIO_ACCOUNT_SID?: string;
        TWILIO_AUTH_TOKEN?: string;
        TWILIO_PHONE_NUMBER?: string;
      };
      const result = await validateTwilioCredentials(
        body.TWILIO_ACCOUNT_SID,
        body.TWILIO_AUTH_TOKEN,
        body.TWILIO_PHONE_NUMBER,
      );
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/twilio/numbers") {
      try {
        const raw = await listTwilioPhoneNumbers();
        sendJson(res, 200, {
          numbers: raw.map((n) => ({
            sid: n.sid,
            phone_number: n.phone_number,
            friendly_name: n.friendly_name,
            label: `${n.phone_number}${n.friendly_name && n.friendly_name !== n.phone_number ? ` · ${n.friendly_name}` : ""}`,
            value: n.phone_number,
            sms: n.sms,
            voice: n.voice,
            mms: n.mms,
            voice_url: n.voice_url ?? null,
            sms_url: n.sms_url ?? null,
            status_callback: n.status_callback ?? null,
            trunk_sid: n.trunk_sid ?? null,
          })),
        });
      } catch (err) {
        sendJson(res, 200, {
          numbers: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/twilio/overview") {
      try {
        const [account, numbers] = await Promise.all([
          getTwilioAccountOverview(),
          listTwilioPhoneNumbers({ limit: 50 }).catch((err) => {
            console.warn(`[twilio] phone number list failed; overview returns no numbers: ${errorMessage(err)}`);
            return [];
          }),
        ]);
        const classifyRouting = (voiceUrl?: string | null, smsUrl?: string | null): string => {
          const joined = `${voiceUrl || ""} ${smsUrl || ""}`.toLowerCase();
          if (joined.includes("elevenlabs.io")) return "elevenlabs";
          if (joined.includes("webhooks.twilio.com") && joined.includes("/flows/")) return "studio";
          if (voiceUrl || smsUrl) return "webhook";
          return "none";
        };
        sendJson(res, 200, {
          account,
          tts_voices: TWILIO_TTS_VOICES,
          default_tts_voice: DEFAULT_TWILIO_TTS_VOICE,
          numbers: numbers.map((n) => ({
            ...n,
            is_default: Boolean(
              account.default_phone_number && n.phone_number === account.default_phone_number,
            ),
            routing: classifyRouting(n.voice_url, n.sms_url),
          })),
        });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/twilio/calls") {
      try {
        const limitParam = Number(url.searchParams.get("limit") || "50");
        const limit = Number.isFinite(limitParam) ? limitParam : 50;
        const calls = await listTwilioCalls({ limit });
        sendJson(res, 200, { calls });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/twilio/messages") {
      try {
        const limitParam = Number(url.searchParams.get("limit") || "50");
        const limit = Number.isFinite(limitParam) ? limitParam : 50;
        const messages = await listTwilioMessages({ limit });
        sendJson(res, 200, { messages });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/twilio/alerts") {
      try {
        const limitParam = Number(url.searchParams.get("limit") || "50");
        const limit = Number.isFinite(limitParam) ? limitParam : 50;
        const logLevel = url.searchParams.get("log_level")?.trim() || undefined;
        const alerts = await listTwilioAlerts({ limit, logLevel });
        sendJson(res, 200, { alerts });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    const alertDetailMatch = pathname.match(/^\/api\/twilio\/alerts\/([A-Za-z0-9_-]+)$/);
    if (req.method === "GET" && alertDetailMatch) {
      try {
        const alert = await getTwilioAlert(alertDetailMatch[1]);
        sendJson(res, 200, { alert });
      } catch (err) {
        sendJson(res, 500, {
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/twilio/messages/send") {
      const body = (await readBody(req)) as {
        to?: string;
        from?: string;
        body?: string;
      };
      const to = String(body.to || "").trim();
      const text = String(body.body || "").trim();
      if (!to) {
        sendJson(res, 400, { ok: false, error: "Destination phone number (`to`) is required." });
        return true;
      }
      if (!text) {
        sendJson(res, 400, { ok: false, error: "SMS message body is required." });
        return true;
      }
      try {
        const result = await sendTwilioSms({
          to,
          from: String(body.from || "").trim() || undefined,
          body: text,
        });
        sendJson(res, 200, { ok: true, result });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/twilio/calls/place") {
      const body = (await readBody(req)) as {
        to?: string;
        from?: string;
        message?: string;
        voice?: string;
        language?: string;
      };
      const to = String(body.to || "").trim();
      const message = String(body.message || "").trim();
      const voice = String(body.voice || "").trim() || DEFAULT_TWILIO_TTS_VOICE;
      const language = String(body.language || "").trim() || undefined;
      if (!to) {
        sendJson(res, 400, { ok: false, error: "Destination phone number (`to`) is required." });
        return true;
      }
      if (!message) {
        sendJson(res, 400, { ok: false, error: "Spoken TwiML message is required." });
        return true;
      }
      try {
        const result = await placeTwilioCall({
          to,
          from: String(body.from || "").trim() || undefined,
          message,
          voice,
          language,
        });
        sendJson(res, 200, { ok: true, result: { ...result, voice } });
      } catch (err) {
        sendJson(res, 400, {
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    return false;
  },
};

export default twilioPlugin;
