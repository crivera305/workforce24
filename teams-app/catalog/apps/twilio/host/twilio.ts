import { isAppEnabled, requireSecret, resolveSecret } from "../../../../bot/lib/team-settings.js";
import { assertTeamPresent } from "../../../../bot/lib/paths.js";
import { errorMessage, readJsonSafe } from "../../../../bot/lib/safe-json.js";

export const TWILIO_APP_ID = "twilio";
const TWILIO_API_ROOT = "https://api.twilio.com/2010-04-01";
const TWILIO_MONITOR_ROOT = "https://monitor.twilio.com/v1";
const TWILIO_TRUSTHUB_ROOT = "https://trusthub.twilio.com/v1";

export type TwilioPhoneNumber = {
  sid: string;
  phone_number: string;
  friendly_name: string;
  sms: boolean;
  voice: boolean;
  mms: boolean;
  voice_url?: string | null;
  sms_url?: string | null;
  status_callback?: string | null;
  trunk_sid?: string | null;
  date_created?: string | null;
};

export type TwilioTrustHubProfile = {
  sid: string;
  friendly_name: string;
  status: string;
  date_updated: string | null;
};

export type TwilioAccountOverview = {
  account_sid: string;
  friendly_name: string;
  status: string;
  type: string;
  date_created: string | null;
  balance: string | null;
  currency: string | null;
  default_phone_number: string | null;
  trust_hub_profiles: TwilioTrustHubProfile[];
};

export type TwilioSmsResult = {
  sent: true;
  sid: string;
  status: string;
  from: string;
  to: string;
  body: string;
  date_created: string | null;
};

export type TwilioMessageRecord = {
  sid: string;
  direction: string;
  status: string;
  from: string;
  to: string;
  body: string;
  date_sent: string | null;
  date_created?: string | null;
  error_code?: number | null;
  error_message?: string | null;
  num_segments?: string | null;
  price?: string | null;
  price_unit?: string | null;
};

export type TwilioCallResult = {
  placed: true;
  sid: string;
  status: string;
  from: string;
  to: string;
  date_created: string | null;
};

export type TwilioCallRecord = {
  sid: string;
  direction: string;
  status: string;
  from: string;
  to: string;
  duration: string | null;
  start_time: string | null;
  end_time?: string | null;
  date_created?: string | null;
  price?: string | null;
  price_unit?: string | null;
  answered_by?: string | null;
};

export type TwilioAlertRecord = {
  sid: string;
  error_code: string;
  log_level: string;
  alert_text: string | null;
  resource_sid: string | null;
  date_generated: string | null;
  date_created: string | null;
  more_info: string | null;
  request_url?: string | null;
  request_method?: string | null;
  response_body?: string | null;
};

export function assertTwilioEnabled(): void {
  assertTeamPresent();
  if (!isAppEnabled(TWILIO_APP_ID)) {
    throw new Error(
      "Twilio app is not enabled for this team. Enable it under Team Settings → Apps.",
    );
  }
}

export function normalizeTwilioPhoneNumber(raw: string): string {
  const cleaned = String(raw || "").trim().replace(/[\s()-]+/g, "");
  if (!/^\+[1-9]\d{6,14}$/.test(cleaned)) {
    throw new Error(
      `Phone number must be in E.164 format like +15551234567 (got "${raw}").`,
    );
  }
  return cleaned;
}

export function escapeTwimlText(text: string): string {
  return String(text || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

async function twilioFetchUrl<T>(
  rawUrl: string,
  label: string,
  init?: {
    method?: "GET" | "POST";
    query?: Record<string, string>;
    form?: Record<string, string>;
  },
): Promise<T> {
  assertTwilioEnabled();
  const accountSid = requireSecret("TWILIO_ACCOUNT_SID");
  const authToken = requireSecret("TWILIO_AUTH_TOKEN");
  const url = new URL(rawUrl);
  if (init?.query) {
    for (const [k, v] of Object.entries(init.query)) {
      if (v) url.searchParams.set(k, v);
    }
  }
  const method = init?.method ?? (init?.form ? "POST" : "GET");
  const auth = Buffer.from(`${accountSid}:${authToken}`).toString("base64");
  const params = init?.form ? new URLSearchParams(init.form) : undefined;

  const res = await fetch(url, {
    method,
    headers: {
      authorization: `Basic ${auth}`,
      accept: "application/json",
      ...(params ? { "content-type": "application/x-www-form-urlencoded" } : {}),
    },
    body: params ? params.toString() : undefined,
  });

  const data = await readJsonSafe<
    T & {
      message?: string;
      code?: number;
    }
  >(res, `Twilio ${method} ${label}`);
  if (!res.ok) {
    throw new Error(
      `Twilio ${method} ${label} failed: ${data.message || `HTTP ${res.status}`}${
        data.code ? ` (code ${data.code})` : ""
      }. Check TWILIO_ACCOUNT_SID and TWILIO_AUTH_TOKEN.`,
    );
  }
  return data;
}

async function twilioRequest<T>(
  resourcePath: string,
  init?: {
    method?: "GET" | "POST";
    query?: Record<string, string>;
    form?: Record<string, string>;
  },
): Promise<T> {
  assertTwilioEnabled();
  const accountSid = requireSecret("TWILIO_ACCOUNT_SID");
  const cleanPath = resourcePath.replace(/^\/+/, "");
  return twilioFetchUrl<T>(
    `${TWILIO_API_ROOT}/Accounts/${encodeURIComponent(accountSid)}/${cleanPath}`,
    cleanPath,
    init,
  );
}

export async function getTwilioAccountOverview(): Promise<TwilioAccountOverview> {
  assertTwilioEnabled();
  const accountSid = requireSecret("TWILIO_ACCOUNT_SID");
  const [account, balance, profilesRes] = await Promise.all([
    twilioFetchUrl<{
      sid?: string;
      friendly_name?: string;
      status?: string;
      type?: string;
      date_created?: string;
    }>(`${TWILIO_API_ROOT}/Accounts/${encodeURIComponent(accountSid)}.json`, "Account"),
    twilioRequest<{ balance?: string; currency?: string }>("Balance.json").catch((err) => {
      console.warn(`[twilio] balance lookup failed; continuing without balance: ${errorMessage(err)}`);
      return { balance: undefined, currency: undefined };
    }),
    twilioFetchUrl<{
      results?: Array<{
        sid?: string;
        friendly_name?: string;
        status?: string;
        date_updated?: string;
      }>;
    }>(`${TWILIO_TRUSTHUB_ROOT}/CustomerProfiles`, "TrustHub/CustomerProfiles", {
      query: { PageSize: "20" },
    }).catch((err) => {
      console.warn(
        `[twilio] TrustHub customer profiles lookup failed; continuing without profiles: ${errorMessage(err)}`,
      );
      return { results: [] };
    }),
  ]);

  const rawDefault = (resolveSecret("TWILIO_PHONE_NUMBER") || "").trim();
  let defaultNumber: string | null = null;
  if (rawDefault) {
    try {
      defaultNumber = normalizeTwilioPhoneNumber(rawDefault);
    } catch {
      defaultNumber = rawDefault;
    }
  }

  return {
    account_sid: String(account.sid || accountSid),
    friendly_name: String(account.friendly_name || accountSid),
    status: String(account.status || "unknown"),
    type: String(account.type || "unknown"),
    date_created: account.date_created ?? null,
    balance: balance.balance != null ? String(balance.balance) : null,
    currency: balance.currency ? String(balance.currency) : null,
    default_phone_number: defaultNumber,
    trust_hub_profiles: (profilesRes.results ?? [])
      .filter((p) => Boolean(p.sid))
      .map((p) => ({
        sid: String(p.sid),
        friendly_name: String(p.friendly_name || p.sid),
        status: String(p.status || "unknown"),
        date_updated: p.date_updated ?? null,
      })),
  };
}

export function resolveTwilioFromNumber(override?: string | null): string {
  const candidate = (override || resolveSecret("TWILIO_PHONE_NUMBER") || "").trim();
  if (!candidate) {
    throw new Error(
      "Twilio mobile number (TWILIO_PHONE_NUMBER) is not configured. Save it under Team Settings → Apps → Twilio or pass `from`.",
    );
  }
  return normalizeTwilioPhoneNumber(candidate);
}

export async function listTwilioPhoneNumbers(opts: {
  limit?: number;
} = {}): Promise<TwilioPhoneNumber[]> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const data = await twilioRequest<{
    incoming_phone_numbers?: Array<{
      sid?: string;
      phone_number?: string;
      friendly_name?: string;
      capabilities?: { sms?: boolean; voice?: boolean; mms?: boolean };
      voice_url?: string | null;
      sms_url?: string | null;
      status_callback?: string | null;
      trunk_sid?: string | null;
      date_created?: string | null;
    }>;
  }>("IncomingPhoneNumbers.json", {
    query: { PageSize: String(limit) },
  });

  return (data.incoming_phone_numbers ?? [])
    .filter((n) => Boolean(n.phone_number))
    .map((n) => ({
      sid: String(n.sid || ""),
      phone_number: String(n.phone_number),
      friendly_name: String(n.friendly_name || n.phone_number),
      sms: Boolean(n.capabilities?.sms),
      voice: Boolean(n.capabilities?.voice),
      mms: Boolean(n.capabilities?.mms),
      voice_url: n.voice_url || null,
      sms_url: n.sms_url || null,
      status_callback: n.status_callback || null,
      trunk_sid: n.trunk_sid || null,
      date_created: n.date_created || null,
    }));
}

export async function sendTwilioSms(args: {
  to: string;
  body: string;
  from?: string;
}): Promise<TwilioSmsResult> {
  const to = normalizeTwilioPhoneNumber(args.to);
  const from = resolveTwilioFromNumber(args.from);
  const body = String(args.body || "").trim();
  if (!body) throw new Error("SMS body is required.");

  const data = await twilioRequest<{
    sid?: string;
    status?: string;
    from?: string;
    to?: string;
    body?: string;
    date_created?: string;
  }>("Messages.json", {
    method: "POST",
    form: { To: to, From: from, Body: body },
  });

  return {
    sent: true,
    sid: String(data.sid || ""),
    status: String(data.status || "queued"),
    from: String(data.from || from),
    to: String(data.to || to),
    body: String(data.body || body),
    date_created: data.date_created ?? null,
  };
}

export async function listTwilioMessages(opts: {
  to?: string;
  from?: string;
  limit?: number;
} = {}): Promise<TwilioMessageRecord[]> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const query: Record<string, string> = { PageSize: String(limit) };
  if (opts.to?.trim()) query.To = normalizeTwilioPhoneNumber(opts.to);
  if (opts.from?.trim()) query.From = normalizeTwilioPhoneNumber(opts.from);

  const data = await twilioRequest<{
    messages?: Array<{
      sid?: string;
      direction?: string;
      status?: string;
      from?: string;
      to?: string;
      body?: string;
      date_sent?: string;
      date_created?: string;
      error_code?: number | null;
      error_message?: string | null;
      num_segments?: string | null;
      price?: string | null;
      price_unit?: string | null;
    }>;
  }>("Messages.json", { query });

  return (data.messages ?? []).map((m) => ({
    sid: String(m.sid || ""),
    direction: String(m.direction || ""),
    status: String(m.status || ""),
    from: String(m.from || ""),
    to: String(m.to || ""),
    body: String(m.body || ""),
    date_sent: m.date_sent ?? null,
    date_created: m.date_created ?? null,
    error_code: typeof m.error_code === "number" ? m.error_code : null,
    error_message: m.error_message ? String(m.error_message) : null,
    num_segments: m.num_segments != null ? String(m.num_segments) : null,
    price: m.price != null ? String(m.price) : null,
    price_unit: m.price_unit ? String(m.price_unit) : null,
  }));
}

export interface TwilioTtsVoiceOption {
  id: string;
  label: string;
  provider: "Google" | "Polly" | "ElevenLabs" | "Basic";
  tier: "Generative" | "Neural" | "Basic";
  gender: "Female" | "Male";
  language: string;
}

export const DEFAULT_TWILIO_TTS_VOICE = "Google.en-US-Chirp3-HD-Aoede";

export const TWILIO_TTS_VOICES: TwilioTtsVoiceOption[] = [
  // Generative — Google Chirp3-HD (en-US)
  { id: "Google.en-US-Chirp3-HD-Aoede", label: "Aoede (US Female · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Kore", label: "Kore (US Female · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Leda", label: "Leda (US Female · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Zephyr", label: "Zephyr (US Female · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Charon", label: "Charon (US Male · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Male", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Fenrir", label: "Fenrir (US Male · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Male", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Orus", label: "Orus (US Male · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Male", language: "en-US" },
  { id: "Google.en-US-Chirp3-HD-Puck", label: "Puck (US Male · Google Chirp3-HD)", provider: "Google", tier: "Generative", gender: "Male", language: "en-US" },
  // Generative — Amazon Polly
  { id: "Polly.Joanna-Generative", label: "Joanna (US Female · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Polly.Ruth-Generative", label: "Ruth (US Female · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Polly.Danielle-Generative", label: "Danielle (US Female · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Female", language: "en-US" },
  { id: "Polly.Matthew-Generative", label: "Matthew (US Male · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Male", language: "en-US" },
  { id: "Polly.Stephen-Generative", label: "Stephen (US Male · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Male", language: "en-US" },
  { id: "Polly.Amy-Generative", label: "Amy (UK Female · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Female", language: "en-GB" },
  { id: "Polly.Lupe-Generative", label: "Lupe (ES-US Female · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Female", language: "es-US" },
  { id: "Polly.Pedro-Generative", label: "Pedro (ES-US Male · Polly Generative)", provider: "Polly", tier: "Generative", gender: "Male", language: "es-US" },
  // Generative — ElevenLabs (native Twilio <Say>)
  { id: "ElevenLabs.UgBBYS2sOqTuMpoF3BR0", label: "Mark (US Male · ElevenLabs Flash 2)", provider: "ElevenLabs", tier: "Generative", gender: "Male", language: "en-US" },
  // Neural — Amazon Polly & Google Neural2 (lower cost, still natural)
  { id: "Polly.Joanna-Neural", label: "Joanna (US Female · Polly Neural)", provider: "Polly", tier: "Neural", gender: "Female", language: "en-US" },
  { id: "Polly.Matthew-Neural", label: "Matthew (US Male · Polly Neural)", provider: "Polly", tier: "Neural", gender: "Male", language: "en-US" },
  { id: "Polly.Ruth-Neural", label: "Ruth (US Female · Polly Neural)", provider: "Polly", tier: "Neural", gender: "Female", language: "en-US" },
  { id: "Polly.Stephen-Neural", label: "Stephen (US Male · Polly Neural)", provider: "Polly", tier: "Neural", gender: "Male", language: "en-US" },
  { id: "Google.en-US-Neural2-F", label: "Neural2-F (US Female · Google Neural2)", provider: "Google", tier: "Neural", gender: "Female", language: "en-US" },
  { id: "Google.en-US-Neural2-D", label: "Neural2-D (US Male · Google Neural2)", provider: "Google", tier: "Neural", gender: "Male", language: "en-US" },
  // Basic (free, robotic)
  { id: "woman", label: "Twilio Basic — Woman (Free, robotic)", provider: "Basic", tier: "Basic", gender: "Female", language: "en-US" },
  { id: "man", label: "Twilio Basic — Man (Free, robotic)", provider: "Basic", tier: "Basic", gender: "Male", language: "en-US" },
];

export function resolveTwilioVoiceLanguage(voice?: string, explicitLanguage?: string): string {
  const cleanLang = explicitLanguage?.trim();
  if (cleanLang) return cleanLang;
  const cleanVoice = voice?.trim();
  if (cleanVoice) {
    const known = TWILIO_TTS_VOICES.find((v) => v.id === cleanVoice);
    if (known) return known.language;
    const googleLocale = cleanVoice.match(/^Google\.([a-z]{2}-[A-Z]{2})-/);
    if (googleLocale) return googleLocale[1];
  }
  return "en-US";
}

export function buildTwilioSayTwiml(message: string, opts?: { voice?: string; language?: string }): string {
  const voice = opts?.voice?.trim() || DEFAULT_TWILIO_TTS_VOICE;
  const language = resolveTwilioVoiceLanguage(voice, opts?.language);
  const attrs = `voice="${escapeTwimlText(voice)}" language="${escapeTwimlText(language)}"`;
  return `<Response><Say ${attrs}>${escapeTwimlText(message.trim())}</Say></Response>`;
}

export async function placeTwilioCall(args: {
  to: string;
  from?: string;
  message?: string;
  voice?: string;
  language?: string;
  twiml?: string;
  url?: string;
}): Promise<TwilioCallResult> {
  const to = normalizeTwilioPhoneNumber(args.to);
  const from = resolveTwilioFromNumber(args.from);

  const form: Record<string, string> = { To: to, From: from };
  if (args.url?.trim()) {
    form.Url = args.url.trim();
  } else if (args.twiml?.trim()) {
    form.Twiml = args.twiml.trim();
  } else if (args.message?.trim()) {
    form.Twiml = buildTwilioSayTwiml(args.message, {
      voice: args.voice,
      language: args.language,
    });
  } else {
    throw new Error("Provide a spoken `message`, `twiml`, or TwiML webhook `url` to place a call.");
  }

  const data = await twilioRequest<{
    sid?: string;
    status?: string;
    from?: string;
    to?: string;
    date_created?: string;
  }>("Calls.json", { method: "POST", form });

  return {
    placed: true,
    sid: String(data.sid || ""),
    status: String(data.status || "queued"),
    from: String(data.from || from),
    to: String(data.to || to),
    date_created: data.date_created ?? null,
  };
}

export async function listTwilioCalls(opts: {
  to?: string;
  from?: string;
  limit?: number;
} = {}): Promise<TwilioCallRecord[]> {
  const limit = Math.min(Math.max(opts.limit ?? 20, 1), 100);
  const query: Record<string, string> = { PageSize: String(limit) };
  if (opts.to?.trim()) query.To = normalizeTwilioPhoneNumber(opts.to);
  if (opts.from?.trim()) query.From = normalizeTwilioPhoneNumber(opts.from);

  const data = await twilioRequest<{
    calls?: Array<{
      sid?: string;
      direction?: string;
      status?: string;
      from?: string;
      to?: string;
      duration?: string;
      start_time?: string;
      end_time?: string;
      date_created?: string;
      price?: string | null;
      price_unit?: string | null;
      answered_by?: string | null;
    }>;
  }>("Calls.json", { query });

  return (data.calls ?? []).map((c) => ({
    sid: String(c.sid || ""),
    direction: String(c.direction || ""),
    status: String(c.status || ""),
    from: String(c.from || ""),
    to: String(c.to || ""),
    duration: c.duration ?? null,
    start_time: c.start_time ?? null,
    end_time: c.end_time ?? null,
    date_created: c.date_created ?? null,
    price: c.price != null ? String(c.price) : null,
    price_unit: c.price_unit ? String(c.price_unit) : null,
    answered_by: c.answered_by ? String(c.answered_by) : null,
  }));
}

export async function listTwilioAlerts(opts: {
  limit?: number;
  logLevel?: string;
} = {}): Promise<TwilioAlertRecord[]> {
  const limit = Math.min(Math.max(opts.limit ?? 30, 1), 100);
  const query: Record<string, string> = { PageSize: String(limit) };
  if (opts.logLevel?.trim()) query.LogLevel = opts.logLevel.trim();

  const data = await twilioFetchUrl<{
    alerts?: Array<{
      sid?: string;
      error_code?: string | number;
      log_level?: string;
      alert_text?: string | null;
      resource_sid?: string | null;
      date_generated?: string | null;
      date_created?: string | null;
      more_info?: string | null;
      request_url?: string | null;
      request_method?: string | null;
    }>;
  }>(`${TWILIO_MONITOR_ROOT}/Alerts`, "Monitor/Alerts", { query });

  return (data.alerts ?? [])
    .filter((a) => Boolean(a.sid))
    .map((a) => ({
      sid: String(a.sid),
      error_code: a.error_code != null ? String(a.error_code) : "",
      log_level: String(a.log_level || "error"),
      alert_text: a.alert_text ? String(a.alert_text) : null,
      resource_sid: a.resource_sid ? String(a.resource_sid) : null,
      date_generated: a.date_generated ?? null,
      date_created: a.date_created ?? null,
      more_info: a.more_info ? String(a.more_info) : null,
      request_url: a.request_url ? String(a.request_url) : null,
      request_method: a.request_method ? String(a.request_method) : null,
    }));
}

export async function getTwilioAlert(alertSid: string): Promise<TwilioAlertRecord> {
  const sid = String(alertSid || "").trim();
  if (!sid) throw new Error("Twilio alert SID is required.");
  const a = await twilioFetchUrl<{
    sid?: string;
    error_code?: string | number;
    log_level?: string;
    alert_text?: string | null;
    resource_sid?: string | null;
    date_generated?: string | null;
    date_created?: string | null;
    more_info?: string | null;
    request_url?: string | null;
    request_method?: string | null;
    response_body?: string | null;
  }>(`${TWILIO_MONITOR_ROOT}/Alerts/${encodeURIComponent(sid)}`, `Monitor/Alerts/${sid}`);

  return {
    sid: String(a.sid || sid),
    error_code: a.error_code != null ? String(a.error_code) : "",
    log_level: String(a.log_level || "error"),
    alert_text: a.alert_text ? String(a.alert_text) : null,
    resource_sid: a.resource_sid ? String(a.resource_sid) : null,
    date_generated: a.date_generated ?? null,
    date_created: a.date_created ?? null,
    more_info: a.more_info ? String(a.more_info) : null,
    request_url: a.request_url ? String(a.request_url) : null,
    request_method: a.request_method ? String(a.request_method) : null,
    response_body: a.response_body ? String(a.response_body).slice(0, 2000) : null,
  };
}

export function formatTwilioPhoneNumbers(numbers: TwilioPhoneNumber[]): string {
  if (!numbers.length) return "No Twilio phone numbers found on this account.";
  return numbers
    .map((n) => {
      const caps = [n.sms && "SMS", n.voice && "Voice", n.mms && "MMS"].filter(Boolean).join("/");
      return `- ${n.phone_number} (${n.friendly_name}${caps ? ` · ${caps}` : ""})`;
    })
    .join("\n");
}

export function formatTwilioMessages(messages: TwilioMessageRecord[]): string {
  if (!messages.length) return "No Twilio SMS messages found.";
  return messages
    .map((m) => `- [${m.direction || m.status}] ${m.from} → ${m.to}: ${m.body}`)
    .join("\n");
}
