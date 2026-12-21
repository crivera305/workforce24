import { readJsonSafe } from "../../../../bot/lib/safe-json.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export type TwilioValidation = {
  ok: boolean;
  error: string | null;
  friendly_name: string | null;
  status: string | null;
  phone_number: string | null;
  phone_number_ok: boolean | null;
  owned_numbers: string[];
  source: "input" | "saved";
};

/** Validate Twilio Account SID + Auth Token, and optionally confirm the mobile number is owned by the account. */
export async function validateTwilioCredentials(
  accountSidCandidate?: string | null,
  authTokenCandidate?: string | null,
  phoneNumberCandidate?: string | null,
): Promise<TwilioValidation> {
  const trimmedSid = typeof accountSidCandidate === "string" ? accountSidCandidate.trim() : "";
  const trimmedToken = typeof authTokenCandidate === "string" ? authTokenCandidate.trim() : "";
  const accountSid = trimmedSid || resolveSecret("TWILIO_ACCOUNT_SID") || "";
  const authToken = trimmedToken || resolveSecret("TWILIO_AUTH_TOKEN") || "";
  const source: "input" | "saved" = trimmedSid || trimmedToken ? "input" : "saved";
  const phoneNumber =
    (typeof phoneNumberCandidate === "string" ? phoneNumberCandidate.trim() : "") ||
    resolveSecret("TWILIO_PHONE_NUMBER") ||
    "";

  if (!accountSid || !authToken) {
    return {
      ok: false,
      error: "Enter a Twilio Account SID (AC…) and Auth Token, or save them first.",
      friendly_name: null,
      status: null,
      phone_number: phoneNumber || null,
      phone_number_ok: null,
      owned_numbers: [],
      source,
    };
  }

  if (!/^AC[a-fA-F0-9]{32}$/.test(accountSid)) {
    return {
      ok: false,
      error: `Twilio Account SID must start with "AC" followed by 32 hex characters (got "${accountSid}").`,
      friendly_name: null,
      status: null,
      phone_number: phoneNumber || null,
      phone_number_ok: null,
      owned_numbers: [],
      source,
    };
  }

  const basicAuth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const headers = {
    authorization: `Basic ${basicAuth}`,
    accept: "application/json",
  };

  try {
    const accountRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}.json`,
      { method: "GET", headers },
    );
    const accountData = await readJsonSafe<{
      friendly_name?: string;
      status?: string;
      message?: string;
    }>(accountRes, "Twilio account");
    if (!accountRes.ok) {
      return {
        ok: false,
        error: accountData.message || `HTTP ${accountRes.status}`,
        friendly_name: null,
        status: null,
        phone_number: phoneNumber || null,
        phone_number_ok: null,
        owned_numbers: [],
        source,
      };
    }

    const numsRes = await fetch(
      `https://api.twilio.com/2010-04-01/Accounts/${encodeURIComponent(accountSid)}/IncomingPhoneNumbers.json?PageSize=20`,
      { method: "GET", headers },
    );
    const numsData = await readJsonSafe<{
      incoming_phone_numbers?: Array<{ phone_number?: string }>;
    }>(numsRes, "Twilio incoming phone numbers");
    const ownedNumbers = (numsData.incoming_phone_numbers ?? [])
      .map((n) => String(n.phone_number || "").trim())
      .filter(Boolean);

    if (phoneNumber) {
      if (!/^\+[1-9]\d{6,14}$/.test(phoneNumber)) {
        return {
          ok: false,
          error: `Mobile number must be in E.164 format like +15551234567 (got "${phoneNumber}").`,
          friendly_name: accountData.friendly_name ?? null,
          status: accountData.status ?? null,
          phone_number: phoneNumber,
          phone_number_ok: false,
          owned_numbers: ownedNumbers,
          source,
        };
      }
      if (ownedNumbers.length > 0 && !ownedNumbers.includes(phoneNumber)) {
        return {
          ok: false,
          error: `Account is valid, but ${phoneNumber} was not found among owned numbers (${ownedNumbers.slice(0, 5).join(", ")}).`,
          friendly_name: accountData.friendly_name ?? null,
          status: accountData.status ?? null,
          phone_number: phoneNumber,
          phone_number_ok: false,
          owned_numbers: ownedNumbers,
          source,
        };
      }
    }

    return {
      ok: true,
      error: null,
      friendly_name: accountData.friendly_name ?? null,
      status: accountData.status ?? null,
      phone_number: phoneNumber || ownedNumbers[0] || null,
      phone_number_ok: phoneNumber ? true : null,
      owned_numbers: ownedNumbers,
      source,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      friendly_name: null,
      status: null,
      phone_number: phoneNumber || null,
      phone_number_ok: null,
      owned_numbers: [],
      source,
    };
  }
}
