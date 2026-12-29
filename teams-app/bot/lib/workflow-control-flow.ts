import type { WorkflowStep } from "./types.js";

export const FOREACH_STEP_TYPE = "workflow.foreach";
export const END_FOREACH_STEP_TYPE = "workflow.end_foreach";

/**
 * Validate block structure for bounded loops. Kept pure so both workflow
 * persistence (save-time feedback) and the runner can share one contract:
 * - every workflow.foreach has a matching workflow.end_foreach
 * - workflow.end_foreach never appears without an opener
 * - loops cannot be nested
 * - approval.request is not supported inside a loop yet (a paused run cannot
 *   persist per-iteration loop state)
 */
export function validateWorkflowControlFlow(steps: WorkflowStep[]): void {
  let open: WorkflowStep | null = null;
  for (const step of steps) {
    if (step.type === FOREACH_STEP_TYPE) {
      if (open) {
        throw new Error(
          `Step "${step.name}" (workflow.foreach) is a nested loop; nested workflow.foreach blocks are not supported.`,
        );
      }
      open = step;
      continue;
    }
    if (step.type === END_FOREACH_STEP_TYPE) {
      if (!open) {
        throw new Error(
          `Step "${step.name}" (workflow.end_foreach) has no matching earlier workflow.foreach step.`,
        );
      }
      open = null;
      continue;
    }
    if (open && step.type === "approval.request") {
      throw new Error(
        `Step "${step.name}" (approval.request) is not supported inside workflow.foreach.`,
      );
    }
  }
  if (open) {
    throw new Error(
      `Step "${open.name}" (workflow.foreach) is missing a matching workflow.end_foreach step.`,
    );
  }
}

/** Index of the workflow.end_foreach closing the block opened at startIndex. */
export function findForeachBlockEnd(steps: WorkflowStep[], startIndex: number): number {
  let depth = 0;
  for (let i = startIndex + 1; i < steps.length; i += 1) {
    const type = steps[i].type;
    if (type === FOREACH_STEP_TYPE) {
      depth += 1;
      continue;
    }
    if (type === END_FOREACH_STEP_TYPE) {
      if (depth === 0) return i;
      depth -= 1;
    }
  }
  const open = steps[startIndex];
  throw new Error(
    `Step "${open?.name ?? startIndex + 1}" (workflow.foreach) is missing a matching workflow.end_foreach step.`,
  );
}

/**
 * For a step index inside a loop body (or its end marker), return the index of
 * the enclosing workflow.foreach start; otherwise null.
 */
export function findEnclosingForeachStart(
  steps: WorkflowStep[],
  index: number,
): number | null {
  let openIndex: number | null = null;
  for (let i = 0; i < index; i += 1) {
    const type = steps[i].type;
    if (type === FOREACH_STEP_TYPE && openIndex === null) openIndex = i;
    else if (type === END_FOREACH_STEP_TYPE && openIndex !== null) openIndex = null;
  }
  if (openIndex === null) return null;
  const end = findForeachBlockEnd(steps, openIndex);
  return index > openIndex && index <= end ? openIndex : null;
}
