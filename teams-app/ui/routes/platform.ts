import { validateComposioApiKey } from "../../catalog/apps/google-calendar/host/credentials.js";
import {
  getPlatformSecretStatus,
  updatePlatformSecrets,
  type PlatformSecretStatusEntry,
} from "../../bot/lib/platform-secrets.js";
import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";

type PlatformIntegrationDefinition = {
  id: string;
  name: string;
  description: string;
  secretKey: string;
  docsUrl: string;
};

const PLATFORM_INTEGRATIONS: PlatformIntegrationDefinition[] = [
  {
    id: "composio",
    name: "Composio",
    description:
      "Shared Composio Project API key used by Composio-backed apps (Google Calendar and future integrations). Teams connect their own app accounts after this key is configured.",
    secretKey: "COMPOSIO_API_KEY",
    docsUrl: "https://dashboard.composio.dev/~/project/settings/api-keys",
  },
];

function integrationView(
  def: PlatformIntegrationDefinition,
  status: Record<string, PlatformSecretStatusEntry>,
): Record<string, unknown> {
  const entry = status[def.secretKey] ?? { configured: false, source: null };
  return {
    id: def.id,
    name: def.name,
    description: def.description,
    key: def.secretKey,
    configured: entry.configured,
    source: entry.source,
    docs_url: def.docsUrl,
  };
}

function integrationsPayload(): { integrations: Record<string, unknown>[] } {
  const status = getPlatformSecretStatus();
  return {
    integrations: PLATFORM_INTEGRATIONS.map((def) => integrationView(def, status)),
  };
}

export async function handlePlatformRoutes({
  req,
  res,
  pathname,
  session,
}: RouteContext): Promise<boolean> {
  if (!pathname.startsWith("/api/platform/")) return false;

  if (!session?.superAdmin) {
    sendJson(res, 403, {
      error: "Only a platform administrator can manage platform integrations.",
      code: "forbidden",
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/platform/integrations") {
    sendJson(res, 200, integrationsPayload());
    return true;
  }

  if (req.method === "POST" && pathname === "/api/platform/integrations/composio") {
    try {
      const body = (await readBody(req)) as { api_key?: unknown };
      const rawKey = typeof body?.api_key === "string" ? body.api_key.trim() : "";
      if (!rawKey) {
        sendJson(res, 400, {
          error:
            "Paste a Composio Project API key (starts with ak_…) or send \"-\" to clear the saved key.",
        });
        return true;
      }
      if (rawKey !== "-") {
        const validation = await validateComposioApiKey(rawKey);
        if (!validation.ok) {
          sendJson(res, 400, { error: validation.error ?? "Invalid Composio API key." });
          return true;
        }
      }
      updatePlatformSecrets({ COMPOSIO_API_KEY: rawKey });
      sendJson(res, 200, {
        ok: true,
        ...integrationsPayload(),
      });
    } catch (err) {
      sendJson(res, 400, { error: safeErrorMessage(err) });
    }
    return true;
  }

  return false;
}
