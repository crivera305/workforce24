import { getMemberDetail } from "./team.js";
import { appendMemberLog } from "./member-logs.js";
import { getSecretStatus, isAppEnabled } from "./team-settings.js";
import { listDeclarativeApps, runDeclarativeAppAction } from "./declarative-app.js";
import { buildPluginMemberTools } from "./app-registry.js";
import {
  coerceE164PhoneNumber,
  type MemberAppTool,
} from "./app-plugin.js";

export type { MemberAppTool };
export { coerceE164PhoneNumber };

/**
 * Build the live, permission-gated app tools this member is allowed to invoke directly
 * from chat across Cursor SDK (`customTools`), OpenAI, Anthropic, and Local LLM turns.
 */
export async function buildMemberAppTools(memberId: string): Promise<MemberAppTool[]> {
  const detail = getMemberDetail(memberId);
  const secrets = getSecretStatus();
  const tools = await buildPluginMemberTools({
    memberId,
    apps: detail.apps,
    secrets: secrets as unknown as Record<string, unknown>,
  });

  const assignedAppIds = new Set(detail.apps.map((a) => a.id));
  for (const declApp of listDeclarativeApps()) {
    if (!assignedAppIds.has(declApp.id) || !isAppEnabled(declApp.id)) continue;
    for (const [actionKey, actionSpec] of Object.entries(declApp.integration.actions || {})) {
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const field of actionSpec.inputs || []) {
        properties[field.key] = {
          type: "string",
          description: field.label || field.placeholder || field.key,
        };
        if (field.required) required.push(field.key);
      }
      const toolName = `${declApp.id.replace(/[^a-z0-9_]/gi, "_")}__${actionKey.replace(/[^a-z0-9_]/gi, "_")}`;
      tools.push({
        name: toolName,
        description: `[${declApp.name}] ${actionSpec.description || actionSpec.label || `${actionSpec.method} ${actionSpec.path}`}`,
        parameters: {
          type: "object",
          properties,
          ...(required.length ? { required } : {}),
        },
        execute: async (input) => {
          const res = await runDeclarativeAppAction({
            appId: declApp.id,
            action: actionKey,
            params: input,
            memberId,
          });
          appendMemberLog(memberId, {
            level: res.ok ? "action" : "error",
            source: `app.${declApp.id}`,
            message: `${declApp.id}.${actionKey} → HTTP ${res.status}`,
            details: { ok: res.ok, status: res.status },
          });
          if (!res.ok) {
            throw new Error(res.error || `HTTP ${res.status}`);
          }
          return res;
        },
      });
    }
  }

  return tools;
}
