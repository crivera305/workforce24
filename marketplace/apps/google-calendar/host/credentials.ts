import {
  listComposioAuthConfigs,
  probeComposioPermissions,
} from "../../../../bot/lib/composio.js";
import { resolveSecret } from "../../../../bot/lib/team-settings.js";
import { GOOGLE_CALENDAR_TOOLKIT_SLUG } from "./google-calendar.js";

export type ComposioKeyValidation = {
  ok: boolean;
  error: string | null;
  toolkit_slug: string;
  auth_config_id: string | null;
  source: "input" | "saved";
};

export const COMPOSIO_SCOPED_KEY_HINT =
  "In Composio → Settings → Project Settings → API Keys, create a new key with Write All checked (or enable Auth configs write, Connected accounts write, and Tool execution (Legacy) write), then save it here. Key permissions cannot be changed after creation.";

export function isComposioPermissionError(err: unknown): boolean {
  const status =
    err && typeof err === "object" && "status" in err
      ? Number((err as { status?: unknown }).status)
      : 0;
  const message = err instanceof Error ? err.message : String(err);
  return (
    status === 403 ||
    /does not have the permissions required|InsufficientPermissions|requires .* write access/i.test(
      message,
    )
  );
}

/** Turn raw Composio permission failures into an actionable admin message. */
export function formatGoogleCalendarError(err: unknown): string {
  if (isComposioPermissionError(err)) {
    return `This Composio Project API key is missing the write permissions Google Calendar needs. ${COMPOSIO_SCOPED_KEY_HINT}`;
  }
  return err instanceof Error ? err.message : String(err);
}

/** Validate a pasted Composio API key, or the saved team secret when blank. */
export async function validateComposioApiKey(
  candidate?: string | null,
): Promise<ComposioKeyValidation> {
  const trimmed = typeof candidate === "string" ? candidate.trim() : "";
  const apiKey = trimmed || resolveSecret("COMPOSIO_API_KEY");
  const source: "input" | "saved" = trimmed ? "input" : "saved";
  if (!apiKey) {
    return {
      ok: false,
      error: "Paste a Composio API key or save one first.",
      toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
      auth_config_id: null,
      source,
    };
  }
  // Console "Sessions & API Key" keys (ck_...) and user keys (uak_...) are
  // not accepted as project keys by the Composio project REST API.
  if (/^ck_/i.test(apiKey)) {
    return {
      ok: false,
      error:
        "That is a personal Composio key (ck_…), not a Project API key. Open Composio → Settings → Project Settings → API Keys and copy or create a key that starts with ak_….",
      toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
      auth_config_id: null,
      source,
    };
  }
  if (/^uak_/i.test(apiKey)) {
    return {
      ok: false,
      error:
        "That is a Composio user API key (uak_…), not a Project API key. Open Composio → Settings → Project Settings → API Keys and copy or create a key that starts with ak_….",
      toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
      auth_config_id: null,
      source,
    };
  }
  try {
    const configs = await listComposioAuthConfigs({
      apiKey,
      toolkitSlug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
      limit: 10,
    });
    const permissions = await probeComposioPermissions({ apiKey });
    if (!permissions.ok) {
      return {
        ok: false,
        error: `This Composio Project API key is missing required write permissions: ${permissions.missing.join(", ")}. ${COMPOSIO_SCOPED_KEY_HINT}`,
        toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
        auth_config_id: configs[0]?.id ?? null,
        source,
      };
    }
    return {
      ok: true,
      error: null,
      toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
      auth_config_id: configs[0]?.id ?? null,
      source,
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    if (isComposioPermissionError(err)) {
      return {
        ok: false,
        error: `This Composio Project API key is missing the write permissions Google Calendar needs. ${COMPOSIO_SCOPED_KEY_HINT}`,
        toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
        auth_config_id: null,
        source,
      };
    }
    const hint =
      /invalid api key|unauthori[sz]ed|HTTP 401/i.test(message)
        ? " Composio rejected this key; make sure it is a Project API key (ak_…) from Settings → Project Settings → API Keys."
        : "";
    return {
      ok: false,
      error: `${message}${hint}`,
      toolkit_slug: GOOGLE_CALENDAR_TOOLKIT_SLUG,
      auth_config_id: null,
      source,
    };
  }
}
