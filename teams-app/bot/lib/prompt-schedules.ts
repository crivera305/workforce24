import { createSchedule, type ScheduleMode } from "./schedules.js";
import { createWorkflow, deleteWorkflow } from "./team/workflows.js";
import type { WorkflowDef, WorkflowSchedule } from "./types.js";
import { assertWorkflowName, WORKFLOW_CORE_PREFIX } from "./workflow-naming.js";

/** Upper bound for a prompt saved into a generated workflow definition. */
export const MAX_SCHEDULED_PROMPT_CHARS = 8000;

const MAX_WORKFLOW_ACTION_CHARS = 80;

/** Workflow names follow the `<App>: <Action>` convention; prompts are app-less (`Team`). */
export function scheduledPromptWorkflowName(title: string): string {
  const raw = String(title || "").replace(/\s+/g, " ").trim() || "Scheduled prompt";
  const action =
    raw.length > MAX_WORKFLOW_ACTION_CHARS
      ? `${raw.slice(0, MAX_WORKFLOW_ACTION_CHARS - 1).trimEnd()}…`
      : raw;
  return assertWorkflowName(`${WORKFLOW_CORE_PREFIX}: ${action}`);
}

/**
 * Schedules a prompt by creating a single-step `ai.run` workflow for the member
 * and pointing a schedule at it. Rolls the generated workflow back if the
 * schedule cannot be created.
 */
export function createPromptSchedule(input: {
  member_id: string;
  prompt: string;
  prompt_title?: string;
  name?: string;
  mode: ScheduleMode;
  run_at?: string | null;
  interval_minutes?: number | null;
  days_of_week?: number[] | null;
  time_of_day?: string | null;
  timezone_offset_minutes?: number | null;
  next_run_at?: string | null;
  input?: Record<string, unknown>;
}): { schedule: WorkflowSchedule; workflow: WorkflowDef } {
  const prompt = String(input.prompt ?? "").trim();
  if (!prompt) throw new Error("Prompt is required.");
  if (prompt.length > MAX_SCHEDULED_PROMPT_CHARS) {
    throw new Error(`Prompt is too long (max ${MAX_SCHEDULED_PROMPT_CHARS} characters).`);
  }
  const title = String(input.prompt_title ?? "").replace(/\s+/g, " ").trim();
  const workflowName = scheduledPromptWorkflowName(title);

  const workflow = createWorkflow({
    name: workflowName,
    description: "Scheduled prompt from the member prompt library.",
    members: [input.member_id],
    steps: [
      {
        name: "Run scheduled prompt",
        type: "ai.run",
        config: {
          member_id: input.member_id,
          prompt,
        },
      },
    ],
  });

  try {
    const schedule = createSchedule({
      member_id: input.member_id,
      workflow_id: workflow.id,
      name: String(input.name ?? "").trim() || title || workflowName,
      mode: input.mode,
      run_at: input.run_at ?? null,
      interval_minutes: input.interval_minutes ?? null,
      days_of_week: input.days_of_week ?? null,
      time_of_day: input.time_of_day ?? null,
      timezone_offset_minutes: input.timezone_offset_minutes ?? null,
      next_run_at: input.next_run_at ?? null,
      input: input.input ?? {},
    });
    return { schedule, workflow };
  } catch (err) {
    try {
      deleteWorkflow(workflow.id);
    } catch {
      // Best-effort cleanup of the generated workflow.
    }
    throw err;
  }
}
