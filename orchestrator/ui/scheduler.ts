import type { KvStore } from "../bot/lib/runtime.js";
import { withTeam } from "../bot/lib/paths.js";
import {
  finishExecution,
  recordEvent,
  startExecution,
} from "../bot/lib/runtime.js";
import {
  getDueSchedules,
  updateSchedule,
  type WorkflowSchedule,
} from "../bot/lib/schedules.js";
import { listOrganizations } from "../bot/lib/team-settings.js";
import type { JsonObject } from "../bot/lib/types.js";
import {
  buildStepEventPayload,
  runWorkflowSteps,
  stepEventType,
} from "../bot/lib/workflow-steps.js";

export async function executeSchedule(kv: KvStore, sch: WorkflowSchedule) {
  const started = await startExecution(kv, sch.workflow_id, { memberId: sch.member_id });
  let run: Awaited<ReturnType<typeof runWorkflowSteps>>;
  try {
    run = await runWorkflowSteps({
      workflowId: sch.workflow_id,
      input: sch.input ?? {},
      executionId: started.execution.id,
      executingMemberId: sch.member_id,
    });
  } catch (err) {
    await finishExecution(kv, started.execution.id, "failed");
    throw err;
  }
  for (const [index, stepResult] of run.results.entries()) {
    const eventId = String(index + 2).padStart(6, "0");
    await recordEvent(kv, {
      execution_id: started.execution.id,
      event_id: eventId,
      type: stepEventType(stepResult),
      payload: buildStepEventPayload(stepResult, index) as JsonObject,
    });
  }
  const finished = await finishExecution(
    kv,
    started.execution.id,
    run.ok ? "completed" : "failed",
  );
  const nowIso = new Date().toISOString();
  const nextRunAt =
    sch.mode === "recurring" && sch.interval_minutes
      ? new Date(Date.now() + sch.interval_minutes * 60_000).toISOString()
      : null;
  const updated = updateSchedule(sch.id, {
    last_run_at: nowIso,
    last_execution_id: started.execution.id,
    last_status: run.ok ? "completed" : "failed",
    next_run_at: nextRunAt,
    ...(sch.mode === "once" ? { enabled: false } : {}),
  });
  return { ok: run.ok, schedule: updated, execution: finished ?? started.execution, run };
}

let schedulerTickBusy = false;

export function startSchedulerLoop(kv: KvStore): void {
  setInterval(async () => {
    if (schedulerTickBusy) return;
    schedulerTickBusy = true;
    try {
      for (const org of listOrganizations()) {
        await withTeam(org.id, async () => {
          const due = getDueSchedules();
          for (const sch of due) {
            try {
              await executeSchedule(kv, sch);
            } catch (err) {
              console.error(`[scheduler] org=${org.id} schedule=${sch.id} failed:`, err);
            }
          }
        });
      }
    } finally {
      schedulerTickBusy = false;
    }
  }, 30_000).unref();
}
