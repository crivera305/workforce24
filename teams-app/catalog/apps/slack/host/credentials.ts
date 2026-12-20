import { resolveSecret } from "../../../../bot/lib/team-settings.js";

export type SlackTokenValidation = {
  ok: boolean;
  error: string | null;
  team: string | null;
  user: string | null;
  bot_id: string | null;
  source: "input" | "saved";
};

/** Validate a pasted token, or the saved team secret when input is blank. */
export async function validateSlackBotToken(
  candidate?: string | null,
): Promise<SlackTokenValidation> {
  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  const token = trimmed || resolveSecret("SLACK_BOT_TOKEN");
  const source: "input" | "saved" = trimmed ? "input" : "saved";
  if (!token) {
    return {
      ok: false,
      error: "Paste a bot token (xoxb-…) or save one first.",
      team: null,
      user: null,
      bot_id: null,
      source,
    };
  }

  const res = await fetch("https://slack.com/api/auth.test", {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/x-www-form-urlencoded",
    },
  });
  const data = (await res.json()) as {
    ok?: boolean;
    error?: string;
    team?: string;
    user?: string;
    bot_id?: string;
  };

  if (!res.ok || !data.ok) {
    return {
      ok: false,
      error: data.error || `HTTP ${res.status}`,
      team: null,
      user: null,
      bot_id: null,
      source,
    };
  }

  return {
    ok: true,
    error: null,
    team: data.team ?? null,
    user: data.user ?? null,
    bot_id: data.bot_id ?? null,
    source,
  };
}
