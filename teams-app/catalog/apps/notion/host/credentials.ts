import { readJsonSafe } from "../../../../bot/lib/safe-json.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";
import { NOTION_VERSION, notionApiBase } from "./notion.js";

export type NotionTokenValidation = {
  ok: boolean;
  error: string | null;
  bot_name: string | null;
  workspace_name: string | null;
  bot_id: string | null;
  source: "input" | "saved";
};

type NotionUsersMeResponse = {
  id?: string;
  name?: string;
  type?: string;
  bot?: {
    workspace_name?: string;
    owner?: {
      type?: string;
      workspace?: boolean;
      workspace_name?: string;
    };
  };
  message?: string;
  code?: string;
};

/** Validate a pasted Notion integration token, or the saved team secret when blank. */
export async function validateNotionToken(
  candidate?: string | null,
): Promise<NotionTokenValidation> {
  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  const token = trimmed || resolveSecret("NOTION_API_TOKEN");
  const source: "input" | "saved" = trimmed ? "input" : "saved";
  if (!token) {
    return {
      ok: false,
      error: "Paste a Notion integration token or save one in Team Settings first.",
      bot_name: null,
      workspace_name: null,
      bot_id: null,
      source,
    };
  }

  let res: Response;
  try {
    res = await fetch(`${notionApiBase()}/users/me`, {
      method: "GET",
      headers: {
        authorization: `Bearer ${token}`,
        "notion-version": NOTION_VERSION,
        accept: "application/json",
      },
    });
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
      bot_name: null,
      workspace_name: null,
      bot_id: null,
      source,
    };
  }

  const data = await readJsonSafe<NotionUsersMeResponse>(res, "Notion users/me");
  if (!res.ok) {
    const message = data.message || `HTTP ${res.status}`;
    return {
      ok: false,
      error: data.code ? `${message} (${data.code})` : message,
      bot_name: null,
      workspace_name: null,
      bot_id: null,
      source,
    };
  }

  const owner = data.bot?.owner;
  return {
    ok: true,
    error: null,
    bot_name: data.name?.trim() || null,
    workspace_name: data.bot?.workspace_name?.trim() || owner?.workspace_name?.trim() || null,
    bot_id: data.id?.trim() || null,
    source,
  };
}
