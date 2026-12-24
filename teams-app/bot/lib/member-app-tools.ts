import type { ExtensionFactory } from "@earendil-works/pi-coding-agent";
import { getMemberDetail } from "./team.js";
import { redactSecrets } from "./app-credentials.js";
import { getSecretStatus } from "./team-settings.js";
import { buildPluginMemberTools, buildPluginPiExtensions } from "./app-registry.js";
import { buildKnowledgeMemberTools } from "./knowledge-base.js";
import { buildMemoryMemberTools, isMemberMemoryEnabled } from "./memory.js";
import {
  coerceE164PhoneNumber,
  type MemberAppTool,
} from "./app-plugin.js";

export type { MemberAppTool };
export { coerceE164PhoneNumber };

function redactToolError(err: unknown): Error {
  const message = err instanceof Error ? err.message : String(err);
  let safe = message;
  try {
    safe = redactSecrets(message);
  } catch {
    safe = "App tool execution failed.";
  }
  return new Error(safe, { cause: err instanceof Error ? err : undefined });
}

export function withRedactedErrors(tool: MemberAppTool): MemberAppTool {
  return {
    ...tool,
    execute: async (input) => {
      try {
        return await tool.execute(input);
      } catch (err) {
        throw redactToolError(err);
      }
    },
  };
}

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
    secrets,
  });
  tools.push(...buildKnowledgeMemberTools(memberId));
  if (isMemberMemoryEnabled(detail.member)) {
    tools.push(...buildMemoryMemberTools(memberId));
  }
  return tools.map(withRedactedErrors);
}

export async function buildMemberPiExtensions(memberId: string): Promise<ExtensionFactory[]> {
  const detail = getMemberDetail(memberId);
  const secrets = getSecretStatus();
  return buildPluginPiExtensions({
    memberId,
    apps: detail.apps,
    secrets,
  });
}
