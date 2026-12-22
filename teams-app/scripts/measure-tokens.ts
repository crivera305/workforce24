#!/usr/bin/env node
/**
 * Measure member prompt token budgets offline.
 *
 * Builds the real member context and runs one Pi harness turn against an
 * in-process mock OpenAI-compatible server, then reports estimated tokens for
 * each part of the first model request. Uses the same chars/4 heuristic Pi
 * uses for context compaction, so numbers are stable and offline.
 *
 * Usage:
 *   node --import tsx scripts/measure-tokens.ts --team 1
 *   node --import tsx scripts/measure-tokens.ts --team 1 --member software-engineer --json
 */
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildMemberAppTools, buildMemberPiExtensions } from "../bot/lib/member-app-tools.js";
import { buildMemberContext } from "../bot/lib/member-prompt.js";
import { piHarnessAdapter } from "../bot/lib/harness/pi-adapter.js";
import { preparePiSkillPaths } from "../bot/lib/harness/pi-skills.js";
import { listMemberConfigIds, withTeam } from "../bot/lib/paths.js";
import { getMemberDetail } from "../bot/lib/team.js";
import { estimateJsonTokens, estimateTextTokens } from "../bot/lib/token-estimate.js";
import { startScriptedLlmServer } from "../test/member-harness-fixture.js";

type Message = { role?: string; content?: unknown };

function contentText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("\n");
  }
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const teamId = argValue(args, "--team") || "1";
  const memberArg = argValue(args, "--member");
  const jsonMode = args.includes("--json");

  const llm = await startScriptedLlmServer();
  const results: unknown[] = [];
  try {
    await withTeam(teamId, async () => {
      const members = memberArg ? memberArg.split(",").map((id) => id.trim()).filter(Boolean) : listMemberConfigIds(teamId);
      for (const memberId of members) {
        const detail = getMemberDetail(memberId);
        const contextPi = await buildMemberContext(memberId, "Measure prompt size", {
          includeSkillGuidance: false,
        });
        const contextLegacy = await buildMemberContext(memberId, "Measure prompt size", {
          includeSkillGuidance: true,
        });
        const appTools = await buildMemberAppTools(memberId);
        const preparedSkills = preparePiSkillPaths(
          detail.skills.map((skill) => ({
            id: skill.id,
            name: skill.name,
            description: skill.description,
          })),
        );
        const workspaceDir = mkdtempSync(join(tmpdir(), "measure-tokens-"));
        try {
          llm.reset();
          await piHarnessAdapter.run({
            provider: "local",
            model: "mock-model",
            memberId,
            memberName: detail.member.name,
            systemPrompt: contextPi,
            history: [],
            userMessage: "Measure prompt size",
            workspaceDir,
            tools: appTools,
            sessionFile: join(workspaceDir, "session.jsonl"),
            skillPaths: preparedSkills.paths,
            extensionFactories: await buildMemberPiExtensions(memberId),
            connection: { baseUrl: `${llm.origin}/v1`, apiKey: "measure-tokens" },
            timeoutMs: 20_000,
          });

          const rawBody = llm.requests[0]?.rawBody || "{}";
          const body = JSON.parse(rawBody) as { messages?: Message[]; tools?: unknown[] };
          const messages = body.messages || [];
          const systemText = messages
            .filter((message) => message.role === "system")
            .map((message) => contentText(message.content))
            .join("\n");
          const userText = messages
            .filter((message) => message.role !== "system")
            .map((message) => contentText(message.content))
            .join("\n");
          const tools = body.tools || [];
          const appToolNames = new Set(appTools.map((tool) => tool.name));
          const toolNameOf = (tool: unknown): string => {
            const fn = (tool as { function?: { name?: unknown } })?.function;
            return typeof fn?.name === "string" ? fn.name : "";
          };
          const workspaceTools = tools.filter((tool) => !appToolNames.has(toolNameOf(tool)));
          const appToolDefs = tools.filter((tool) => appToolNames.has(toolNameOf(tool)));
          const systemTokens = estimateTextTokens(systemText);
          const contextTokens = estimateTextTokens(contextPi);
          const legacyContextTokens = estimateTextTokens(contextLegacy);
          const result = {
            teamId,
            memberId,
            memberName: detail.member.name,
            contextChars: contextPi.length,
            contextTokens,
            legacyContextChars: contextLegacy.length,
            legacyContextTokens,
            skillGuidanceSavingsTokens: legacyContextTokens - contextTokens,
            piBasePromptTokens: Math.max(0, systemTokens - contextTokens),
            workspaceToolTokens: estimateJsonTokens(workspaceTools),
            workspaceToolCount: workspaceTools.length,
            appToolTokens: estimateJsonTokens(appToolDefs),
            appToolCount: appToolDefs.length,
            firstRequestTokens:
              systemTokens + estimateTextTokens(userText) + estimateJsonTokens(tools),
          };
          results.push(result);
          if (!jsonMode) {
            console.log(`Team ${teamId} · member ${result.memberId} (${result.memberName})`);
            console.log(
              `  context (Pi, no raw skills): ${result.contextChars} chars (~${result.contextTokens} tokens)`,
            );
            console.log(
              `  context (with raw skills):   ${result.legacyContextChars} chars (~${result.legacyContextTokens} tokens)`,
            );
            console.log(`  Pi base system prompt:       ~${result.piBasePromptTokens} tokens`);
            console.log(
              `  Pi workspace tools (${result.workspaceToolCount}):      ~${result.workspaceToolTokens} tokens`,
            );
            console.log(`  App tools (${result.appToolCount}):             ~${result.appToolTokens} tokens`);
            console.log(`  First-request estimate:      ~${result.firstRequestTokens} tokens`);
          }
        } finally {
          preparedSkills.cleanup();
          rmSync(workspaceDir, { recursive: true, force: true });
        }
      }
    });
  } finally {
    await llm.close();
  }
  if (jsonMode) console.log(JSON.stringify(results, null, 2));
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
