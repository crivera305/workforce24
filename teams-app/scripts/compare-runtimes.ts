#!/usr/bin/env node
/**
 * Compare the Cursor Agent runtime against the Pi harness on a member chat turn.
 *
 * Runs the same prompt through runMemberReply with fallback disabled so each
 * target is measured independently, and reports wall time, provider token
 * usage, cost, tool calls, and reply size.
 *
 * Usage:
 *   node --import tsx scripts/compare-runtimes.ts --member software-engineer \
 *     --prompt "Reply with exactly: comparison check ok"
 *   node --import tsx scripts/compare-runtimes.ts --member software-engineer \
 *     --providers pi:local,cursor --cursor-model composer-2.5 --json
 */
import { rmSync } from "node:fs";
import { piSessionPath } from "../bot/lib/member-chat-store.js";
import type { ChatSession } from "../bot/lib/member-chat-types.js";
import { runMemberReply } from "../bot/lib/member-chat-runtime.js";
import { listMemberConfigIds, withTeam } from "../bot/lib/paths.js";
import type { ModelProvider } from "../bot/lib/providers.js";
import { getMemberDetail } from "../bot/lib/team.js";

type Target = { label: string; provider: ModelProvider; model?: string };

type RunRecord = {
  label: string;
  provider: ModelProvider;
  model: string;
  ok: boolean;
  durationMs: number;
  analytics?: {
    provider: string;
    model: string;
    usage: {
      input_tokens: number;
      output_tokens: number;
      cache_read_tokens: number;
      cache_write_tokens: number;
      total_tokens: number;
    };
    cost_usd: number | null;
    cost_source: string;
    duration_ms?: number;
  };
  toolCalls: number;
  replyChars: number;
  replyPreview: string;
  error?: string;
};

function argValue(args: string[], name: string): string | undefined {
  const index = args.indexOf(name);
  return index >= 0 ? args[index + 1] : undefined;
}

function parseTargets(raw: string, cursorModel?: string, piModel?: string): Target[] {
  return raw
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      if (part === "cursor") {
        return { label: "cursor", provider: "cursor" as const, model: cursorModel };
      }
      if (part === "pi" || part === "pi:local" || part === "local") {
        return { label: "pi:local", provider: "local" as const, model: piModel };
      }
      if (part === "pi:deepseek" || part === "deepseek") {
        return { label: "pi:deepseek", provider: "deepseek" as const, model: piModel };
      }
      if (part === "pi:openai" || part === "openai") {
        return { label: "pi:openai", provider: "openai" as const, model: piModel };
      }
      if (part === "pi:anthropic" || part === "anthropic") {
        return { label: "pi:anthropic", provider: "anthropic" as const, model: piModel };
      }
      throw new Error(`Unknown benchmark target "${part}". Use cursor, pi:local, pi:deepseek, pi:openai, or pi:anthropic.`);
    });
}

function formatTokens(value: number | undefined): string {
  return typeof value === "number" ? value.toLocaleString("en-US") : "-";
}

async function runTarget(args: {
  memberId: string;
  prompt: string;
  target: Target;
  repeat: number;
}): Promise<RunRecord[]> {
  const records: RunRecord[] = [];
  const detail = getMemberDetail(args.memberId);
  for (let i = 0; i < args.repeat; i += 1) {
    const now = new Date().toISOString();
    // Keep the benchmark chat in memory; only Pi writes a session file, which
    // we remove right after the turn.
    const chat: ChatSession = {
      id: `bench-${Date.now()}-${i}-${Math.random().toString(16).slice(2, 6)}`,
      member_id: args.memberId,
      agent_id: null,
      title: "Runtime benchmark",
      created_at: now,
      updated_at: now,
      messages: [],
    };
    const started = Date.now();
    try {
      const res = await runMemberReply({
        memberId: args.memberId,
        chat,
        userMessage: args.prompt,
        provider: args.target.provider,
        model: args.target.model ?? detail.member.model,
        allowFallback: false,
      });
      const usage = (res.analytics?.usage || {}) as unknown as Record<string, number>;
      records.push({
        label: args.target.label,
        provider: args.target.provider,
        model: res.analytics?.model || args.target.model || detail.member.model,
        ok: true,
        durationMs: Date.now() - started,
        analytics: res.analytics
          ? {
              provider: res.analytics.provider,
              model: res.analytics.model,
              usage: {
                input_tokens: Number(usage.input_tokens ?? 0),
                output_tokens: Number(usage.output_tokens ?? 0),
                cache_read_tokens: Number(usage.cache_read_tokens ?? 0),
                cache_write_tokens: Number(usage.cache_write_tokens ?? 0),
                total_tokens: Number(usage.total_tokens ?? 0),
              },
              cost_usd: res.analytics.cost_usd,
              cost_source: res.analytics.cost_source,
              duration_ms: res.analytics.duration_ms,
            }
          : undefined,
        toolCalls: res.toolCalls?.length ?? 0,
        replyChars: res.reply.length,
        replyPreview: res.reply.slice(0, 240).replace(/\s+/g, " "),
      });
    } catch (err) {
      records.push({
        label: args.target.label,
        provider: args.target.provider,
        model: args.target.model || detail.member.model,
        ok: false,
        durationMs: Date.now() - started,
        toolCalls: 0,
        replyChars: 0,
        replyPreview: "",
        error: err instanceof Error ? err.message : String(err),
      });
    } finally {
      rmSync(piSessionPath(args.memberId, chat.id), { force: true });
    }
  }
  return records;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const teamId = argValue(args, "--team") || "1";
  const memberId = argValue(args, "--member");
  if (!memberId) {
    throw new Error(
      `Pass --member <id>. Known members for team ${teamId}: ${listMemberConfigIds(teamId).join(", ")}`,
    );
  }
  const prompt =
    argValue(args, "--prompt") || "Reply with exactly: comparison check ok";
  const targets = parseTargets(
    argValue(args, "--providers") || "cursor,pi:local",
    argValue(args, "--cursor-model"),
    argValue(args, "--pi-model"),
  );
  const repeat = Math.max(1, Number(argValue(args, "--repeat") || "1") || 1);
  const jsonMode = args.includes("--json");

  const results: RunRecord[] = [];
  await withTeam(teamId, async () => {
    for (const target of targets) {
      const records = await runTarget({ memberId, prompt, target, repeat });
      results.push(...records);
    }
  });

  if (jsonMode) {
    console.log(JSON.stringify(results, null, 2));
    return;
  }

  console.log(`Team ${teamId} · member ${memberId} · prompt: ${JSON.stringify(prompt)}`);
  for (const r of results) {
    const usage = r.analytics?.usage || {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_tokens: 0,
      cache_write_tokens: 0,
      total_tokens: 0,
    };
    console.log("");
    console.log(`${r.label} (${r.model}) — ${r.ok ? "ok" : "FAILED"}`);
    console.log(`  wall time     : ${(r.durationMs / 1000).toFixed(2)}s`);
    if (r.analytics) {
      console.log(`  analytics time: ${((r.analytics.duration_ms || 0) / 1000).toFixed(2)}s`);
      console.log(
        `  tokens        : total ${formatTokens(usage.total_tokens)} (input ${formatTokens(usage.input_tokens)}, output ${formatTokens(usage.output_tokens)}, cache read ${formatTokens(usage.cache_read_tokens)}, cache write ${formatTokens(usage.cache_write_tokens)})`,
      );
      console.log(
        `  cost          : ${r.analytics.cost_usd === null ? "unavailable" : `$${r.analytics.cost_usd.toFixed(4)}`} (${r.analytics.cost_source})`,
      );
    }
    console.log(`  tool calls    : ${r.toolCalls}`);
    console.log(`  reply         : ${r.replyChars} chars — ${JSON.stringify(r.replyPreview)}`);
    if (r.error) console.log(`  error         : ${r.error}`);
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exitCode = 1;
});
