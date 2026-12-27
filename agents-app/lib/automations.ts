import { CREDIT_COSTS } from "./config.js";
import {
  nextRunAtForLabel,
  resolveScheduleSpec,
  scheduleSummaryForLabel,
} from "./catalog.js";
import { agentNameFor, ensureWorkspaceAgentProvisioned } from "./workspace.js";
import { newId, pushActivity, writeWorkspace, listWorkspaces, type WorkspaceAutomation, type WorkspaceMeta } from "./store.js";
import { ensureChatForSlot, sendTurn } from "./conversations.js";
import { badRequest, notFound } from "./http.js";
import { withTeam } from "../../teams-app/bot/lib/paths.js";
import { deleteChat, listChats } from "../../teams-app/bot/lib/member-chat.js";
import type { ChatSession, ChatStreamEvent } from "../../teams-app/bot/lib/member-chat.js";

export type AutomationInput = {
  name?: string;
  agent?: string;
  schedule?: string;
  prompt?: string;
  enabled?: boolean;
};

function requireAutomation(meta: WorkspaceMeta, id: string): WorkspaceAutomation {
  const aut = meta.automations.find((a) => a.id === id);
  if (!aut) throw notFound("Automation not found.", "automation_missing");
  return aut;
}

export function createAutomation(meta: WorkspaceMeta, input: AutomationInput): WorkspaceAutomation {
  const agentId = String(input.agent ?? "").trim();
  if (!agentId || !meta.agents.includes(agentId)) {
    throw badRequest("Choose an agent for this automation.", "agent_required");
  }
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt) throw badRequest("Describe what the agent should do.", "prompt_required");
  if (prompt.length > 8_000) throw badRequest("Automation prompt is too long.", "prompt_too_long");
  const name = String(input.name ?? "").trim() || `${agentNameFor(meta, agentId)} automation`;
  if (name.length > 120) throw badRequest("Automation name is too long.", "name_too_long");
  const spec = resolveScheduleSpec(String(input.schedule ?? ""));
  const now = new Date().toISOString();
  const aut: WorkspaceAutomation = {
    id: newId("aut"),
    name,
    agent: agentId,
    schedule: spec.label,
    prompt,
    enabled: input.enabled !== false,
    last_run: null,
    next_run_at:
      spec.kind === "recurring" && input.enabled !== false ? nextRunAtForLabel(spec.label) : null,
    trigger: spec.kind === "event" ? "event" : "recurring",
    ...(spec.kind === "event" ? { event: spec.event } : {}),
    chat_id: null,
    created_at: now,
  };
  meta.automations.unshift(aut);
  pushActivity(meta, `Created automation "${name}" · ${spec.summary}`);
  writeWorkspace(meta);
  return aut;
}

export function updateAutomation(
  meta: WorkspaceMeta,
  id: string,
  patch: AutomationInput,
): WorkspaceAutomation {
  const aut = requireAutomation(meta, id);
  if (patch.name !== undefined) {
    const name = String(patch.name).trim();
    if (!name) throw badRequest("Automation name cannot be empty.", "name_required");
    aut.name = name.slice(0, 120);
  }
  if (patch.prompt !== undefined) {
    const prompt = String(patch.prompt).trim();
    if (!prompt) throw badRequest("Describe what the agent should do.", "prompt_required");
    aut.prompt = prompt.slice(0, 8_000);
  }
  if (patch.agent !== undefined) {
    const agentId = String(patch.agent).trim();
    if (!meta.agents.includes(agentId)) throw badRequest("Choose a hired agent.", "agent_required");
    aut.agent = agentId;
  }
  if (patch.schedule !== undefined) {
    const spec = resolveScheduleSpec(String(patch.schedule));
    aut.schedule = spec.label;
    aut.trigger = spec.kind === "event" ? "event" : "recurring";
    aut.event = spec.kind === "event" ? spec.event : undefined;
    aut.next_run_at = spec.kind === "recurring" ? nextRunAtForLabel(spec.label) : null;
  }
  if (typeof patch.enabled === "boolean") {
    aut.enabled = patch.enabled;
    if (aut.enabled && aut.trigger === "recurring" && !aut.next_run_at) {
      aut.next_run_at = nextRunAtForLabel(aut.schedule);
    }
    if (!aut.enabled) aut.next_run_at = null;
  }
  pushActivity(meta, `${aut.enabled ? "Enabled" : "Paused"} automation "${aut.name}"`);
  writeWorkspace(meta);
  return aut;
}

export function deleteAutomation(meta: WorkspaceMeta, id: string): { deleted: true; id: string } {
  const aut = requireAutomation(meta, id);
  if (aut.chat_id) {
    try {
      withTeam(meta.id, () => {
        if (listChats(aut.agent).some((c) => c.id === aut.chat_id)) {
          deleteChat(aut.agent, aut.chat_id!);
        }
      });
    } catch {
      // best-effort cleanup
    }
  }
  meta.automations = meta.automations.filter((a) => a.id !== id);
  pushActivity(meta, `Deleted automation "${aut.name}"`);
  writeWorkspace(meta);
  return { deleted: true, id };
}

export type AutomationRunResult = {
  automation: WorkspaceAutomation;
  chat: ChatSession;
  reply: string;
  credits: number;
  charged: number;
  durationMs: number;
};

export async function runAutomation(args: {
  meta: WorkspaceMeta;
  id: string;
  trigger?: "manual" | "schedule" | "event";
  eventContext?: Record<string, unknown>;
  onEvent?: (event: ChatStreamEvent) => void;
}): Promise<AutomationRunResult> {
  const { meta, id } = args;
  const aut = requireAutomation(meta, id);
  if (!meta.agents.includes(aut.agent)) {
    throw badRequest(`Agent "${aut.agent}" is no longer hired.`, "agent_missing");
  }
  await ensureWorkspaceAgentProvisioned(meta, aut.agent);
  const chat = ensureChatForSlot(meta, { kind: "automation", automationId: aut.id });
  let message = aut.prompt;
  if (args.eventContext && Object.keys(args.eventContext).length) {
    message += `\n\nTriggering event context:\n${JSON.stringify(args.eventContext).slice(0, 4000)}`;
  }
  const startedAt = Date.now();
  const result = await sendTurn({
    meta,
    memberId: aut.agent,
    chatId: chat.id,
    message,
    cost: CREDIT_COSTS.automation_run,
    onEvent: args.onEvent,
    activityLabel: `Automation "${aut.name}"`,
  });
  const durationMs = Date.now() - startedAt;
  const lastAssistant = [...result.chat.messages].reverse().find((m) => m.role === "assistant");
  const reply = lastAssistant?.content ?? "";

  // Refresh meta because sendTurn charged against the freshest snapshot.
  const fresh = listWorkspaces().find((ws) => ws.id === meta.id) ?? meta;
  const freshAut = fresh.automations.find((a) => a.id === id) ?? aut;
  freshAut.last_run = new Date().toISOString();
  freshAut.chat_id = chat.id;
  if (freshAut.trigger === "recurring" && freshAut.enabled) {
    freshAut.next_run_at = nextRunAtForLabel(freshAut.schedule);
  } else {
    freshAut.next_run_at = null;
  }
  if (args.trigger && args.trigger !== "manual") {
    pushActivity(fresh, `Automation "${freshAut.name}" ran (${args.trigger}) · ${CREDIT_COSTS.automation_run} credits`);
  }
  writeWorkspace(fresh);
  Object.assign(meta, fresh);

  return {
    automation: freshAut,
    chat: result.chat,
    reply,
    credits: fresh.credits,
    charged: result.charged,
    durationMs,
  };
}

/** Fire all enabled event automations matching `event`. */
export async function triggerEventAutomations(
  meta: WorkspaceMeta,
  event: string,
  context: Record<string, unknown> = {},
): Promise<AutomationRunResult[]> {
  const wanted = String(event || "").trim();
  if (!wanted) throw badRequest("Event name is required.", "event_required");
  const matches = meta.automations.filter(
    (aut) => aut.enabled && aut.trigger === "event" && aut.event === wanted,
  );
  const results: AutomationRunResult[] = [];
  for (const aut of matches) {
    try {
      results.push(await runAutomation({ meta, id: aut.id, trigger: "event", eventContext: context }));
    } catch (err) {
      console.warn(
        `[agents] event automation "${aut.name}" failed:`,
        err instanceof Error ? err.message : err,
      );
    }
  }
  return results;
}

/** Scheduler tick: execute every enabled recurring automation whose next_run_at is due. */
export async function runDueAutomations(nowMs: number = Date.now()): Promise<number> {
  let executed = 0;
  const nowIso = new Date(nowMs).toISOString();
  for (const ws of listWorkspaces()) {
    if (!ws.onboarded) continue;
    let ranAny = false;
    for (const aut of ws.automations) {
      if (!aut.enabled || aut.trigger !== "recurring") continue;
      if (!aut.next_run_at || aut.next_run_at > nowIso) continue;
      try {
        await runAutomation({ meta: ws, id: aut.id, trigger: "schedule" });
        executed += 1;
        ranAny = true;
      } catch (err) {
        // Advance to the next occurrence and keep going — one failing
        // automation (for example out of credits) must not stall the loop.
        const message = err instanceof Error ? err.message : String(err);
        console.warn(`[agents] scheduled automation "${aut.name}" (${ws.id}) failed: ${message}`);
        const fresh = listWorkspaces().find((w) => w.id === ws.id);
        const freshAut = fresh?.automations.find((a) => a.id === aut.id);
        if (fresh && freshAut) {
          freshAut.next_run_at = nextRunAtForLabel(freshAut.schedule, nowMs);
          pushActivity(fresh, `Automation "${freshAut.name}" failed to run: ${message}`);
          writeWorkspace(fresh);
        }
        ranAny = true;
      }
    }
    if (ranAny) {
      // meta already persisted by runAutomation
    }
  }
  return executed;
}

export function scheduleSummary(schedule: string): string {
  return scheduleSummaryForLabel(schedule);
}
