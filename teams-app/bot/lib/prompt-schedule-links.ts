import { currentTeamId } from "./paths.js";

export type PromptScheduleLinkContextArgs = {
  /** Browser-facing origin (for example `http://teams.localhost:3924`). */
  origin: string;
  teamId?: string;
  memberId: string;
  chatId: string;
};

function firstHeaderValue(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return String(value[0] || "").trim();
  return String(value || "").trim();
}

/**
 * Resolve the origin the operator is using so generated links open the Teams UI
 * they are already looking at (including non-default hosts/ports).
 */
export function publicOriginFromHeaders(
  headers: Record<string, string | string[] | undefined>,
): string {
  const forwardedProto = firstHeaderValue(headers["x-forwarded-proto"]).split(",")[0].trim();
  const proto = forwardedProto === "https" ? "https" : "http";
  const forwardedHost = firstHeaderValue(headers["x-forwarded-host"]).split(",")[0].trim();
  const host = forwardedHost || firstHeaderValue(headers.host);
  if (!host) return "";
  return `${proto}://${host}`;
}

/** Shareable member chat URL; schedule query parameters are appended by the caller. */
export function buildMemberChatUrl(args: {
  origin: string;
  teamId?: string;
  memberId: string;
  chatId: string;
}): string {
  const origin = String(args.origin || "").trim().replace(/\/+$/, "");
  if (!origin) return "";
  const teamId = args.teamId || currentTeamId();
  return `${origin}/team/${encodeURIComponent(teamId)}/members/${encodeURIComponent(
    args.memberId,
  )}/chat/${encodeURIComponent(args.chatId)}`;
}

/**
 * Context lines that teach a member how to emit clickable Preview and Schedule
 * prompt links. The client parses these query parameters to either run the
 * prompt in a new chat thread (preview) or open the prefilled schedule dialog.
 */
export function promptScheduleLinkContextLines(args: PromptScheduleLinkContextArgs): string[] {
  if (!String(args.chatId || "").trim()) return [];
  const baseUrl = buildMemberChatUrl(args);
  if (!baseUrl) return [];
  const previewExampleUrl =
    `${baseUrl}?preview_prompt_id=ops-daily-attention` +
    "&preview_title=Morning%20triage";
  const exampleUrl =
    `${baseUrl}?schedule_prompt_id=ops-daily-attention` +
    "&schedule_title=Morning%20triage" +
    "&schedule_mode=recurring&schedule_interval=1440&schedule_time=08:00&schedule_days=1,2,3,4,5";
  return [
    "## Schedule Prompt Links",
    "When you recommend scheduling a prompt for a specific time or cadence, include clickable Markdown links so the operator can preview the response first and then open the Schedule prompt dialog already filled in with your suggestion.",
    `- Base chat URL: ${baseUrl}`,
    `- Preview link format: [Preview: <short label>](${baseUrl}?preview_prompt_id=<prompt-id>&preview_title=<URL-encoded label>)`,
    `- Preview example: [Preview: Morning triage](${previewExampleUrl})`,
    `- Schedule link format: [Schedule: <short label>](${baseUrl}?schedule_prompt_id=<prompt-id>&schedule_title=<URL-encoded label>&schedule_mode=recurring&schedule_interval=<minutes>&schedule_time=<HH:MM>&schedule_days=<days>)`,
    `- Schedule example: [Schedule: Weekdays at 8:00 AM](${exampleUrl})`,
    "- Offer a Preview link before the Schedule link when the operator may want to review the prompt before scheduling. Preview links open the Prompt Library with that prompt selected, where the operator can schedule the automation or use the prompt in chat, leaving the current thread intact.",
    "- Prefer `preview_prompt_id` / `schedule_prompt_id` using a prompt id from Available Prompts when the suggestion matches a library prompt. For a custom prompt, use `preview_prompt=<URL-encoded prompt text>` / `schedule_prompt=<URL-encoded prompt text>` instead.",
    "- Recurring parameters: `schedule_mode=recurring`, `schedule_interval` in minutes (15, 60, 360, 1440 = daily, 10080 = weekly), `schedule_time` as 24-hour HH:MM in the operator's local time, and `schedule_days` as comma-separated weekdays with 0=Sunday through 6=Saturday (for example 1,2,3,4,5 = weekdays; omit for every day).",
    "- One-time parameters: `schedule_mode=once` and `schedule_run_at=<YYYY-MM-DDTHH:MM>` in the operator's local time; omit the recurring parameters.",
    "- URL-encode query values and replace parentheses with `%28` and `%29` so the Markdown link stays valid.",
  ];
}
