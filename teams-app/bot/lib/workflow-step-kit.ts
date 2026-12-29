import type { WorkflowStep } from "./types.js";
import type { StepRunContext } from "./workflow-steps.js";

function asString(value: unknown, fallback = ""): string {
  if (value == null) return fallback;
  if (typeof value === "string") return value;
  if (typeof value === "number" || typeof value === "boolean") return String(value);
  return JSON.stringify(value);
}

function getPath(root: unknown, path: string): unknown {
  const parts = path.split(".").filter(Boolean);
  let cur: unknown = root;
  for (const part of parts) {
    if (cur == null || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

export function renderTemplate(template: string, ctx: StepRunContext): string {
  return template.replace(/\{\{\s*([^}]+?)\s*\}\}/g, (_, rawPath: string) => {
    const path = rawPath.trim();
    const bag: Record<string, unknown> = {
      input: ctx.input,
      previous: ctx.previous,
      steps: ctx.steps,
    };
    const loop = ctx.loop;
    if (loop) {
      bag.item = loop.item;
      bag.loop = {
        index: loop.index,
        index0: loop.index0,
        first: loop.first,
        last: loop.last,
        length: loop.length,
        total: loop.length,
      };
      if (loop.item_var && loop.item_var !== "item") {
        bag[loop.item_var] = loop.item;
      }
    }
    const value = getPath(bag, path);
    if (value == null) return "";
    if (typeof value === "string") return value;
    if (typeof value === "number" || typeof value === "boolean") return String(value);
    return JSON.stringify(value, null, 2);
  });
}

export function workflowConfigString(step: WorkflowStep, key: string, ctx: StepRunContext): string {
  return renderTemplate(asString(step.config?.[key]), ctx).trim();
}

export function workflowIsTruthyWhen(value: string): boolean {
  const v = value.trim();
  if (!v) return false;
  if (/^(0|false|no|n|off|skipped)$/i.test(v)) return false;
  if (/^(1|true|yes|y)$/i.test(v)) return true;
  return true;
}
