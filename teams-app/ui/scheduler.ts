import type { KvStore } from "../bot/lib/runtime.js";
import { captureError, withSpan } from "../bot/lib/observability/index.js";
import { withTeam } from "../bot/lib/paths.js";
import {
  finishExecution,
  recordEvent,
  startExecution,
} from "../bot/lib/runtime.js";
import {
  computeRecurringNextRunAt,
  getDueSchedules,
  updateSchedule,
  type WorkflowSchedule,
} from "../bot/lib/schedules.js";
import { listTeams } from "../bot/lib/team-settings.js";
import type { JsonObject } from "../bot/lib/types.js";
import {
  buildStepEventPayload,
  runWorkflowSteps,
  stepEventType,
} from "../bot/lib/workflow-steps.js";

function nextRunAtAfter(sch: WorkflowSchedule, fromMs = Date.now()): string | null {
  if (sch.mode !== "recurring") return null;
  return computeRecurringNextRunAt(sch, fromMs);
}

/**
 * Record a failed schedule attempt so the scheduler never re-selects the same
 * due schedule on the next tick. Recurring schedules advance to the next
 * interval; one-time schedules are disabled with no next run.
 */
function recordScheduleFailure(sch: WorkflowSchedule): void {
  try {
    updateSchedule(sch.id, {
      last_run_at: new Date().toISOString(),
      last_status: "failed",
      next_run_at: nextRunAtAfter(sch),
      ...(sch.mode === "once" ? { enabled: false } : {}),
    });
  } catch (err) {
    captureError(err, {
      component: "scheduler",
      message: "Could not update failed schedule",
      schedule_id: sch.id,
      workflow_id: sch.workflow_id,
    });
  }
}

export function executeSchedule(kv: KvStore, sch: WorkflowSchedule) {
  return withSpan(
    "scheduler.execute_schedule",
    () => executeScheduleInner(kv, sch),
    {
      "schedule.id": sch.id,
      "workflow.id": sch.workflow_id,
      "member.id": sch.member_id ?? "",
      "schedule.mode": sch.mode,
    },
  );
}

async function executeScheduleInner(kv: KvStore, sch: WorkflowSchedule) {
  try {
    const started = await startExecution(kv, sch.workflow_id, {
      memberId: sch.member_id,
      trigger: "schedule",
      input: sch.input ?? {},
    });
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
    const updated = updateSchedule(sch.id, {
      last_run_at: nowIso,
      last_execution_id: started.execution.id,
      last_status: run.ok ? "completed" : "failed",
      next_run_at: nextRunAtAfter(sch),
      ...(sch.mode === "once" ? { enabled: false } : {}),
    });
    return { ok: run.ok, schedule: updated, execution: finished ?? started.execution, run };
  } catch (err) {
    recordScheduleFailure(sch);
    throw err;
  }
}

let schedulerTickBusy = false;

export function startSchedulerLoop(kv: KvStore): void {
  setInterval(async () => {
    if (schedulerTickBusy) return;
    schedulerTickBusy = true;
    try {
      for (const team of listTeams()) {
        await withTeam(team.id, async () => {
          const due = getDueSchedules();
          for (const sch of due) {
            try {
              await executeSchedule(kv, sch);
            } catch (err) {
              captureError(err, {
                component: "scheduler",
                message: "Schedule execution failed",
                team_id: team.id,
                schedule_id: sch.id,
                workflow_id: sch.workflow_id,
              });
            }
          }
        });
      }
    } finally {
      schedulerTickBusy = false;
    }
  }, 30_000).unref();
}
