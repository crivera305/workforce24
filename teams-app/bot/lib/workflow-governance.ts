import {
  END_FOREACH_STEP_TYPE,
  FOREACH_STEP_TYPE,
  findForeachBlockEnd,
} from "./workflow-control-flow.js";
import {
  loadGovernancePolicy,
  type GovernancePolicy,
} from "./governance-policy.js";
import type { WorkflowStep } from "./types.js";
import type { WorkflowRequirementIssue } from "./workflow-steps.js";

/**
 * Deterministic workflow policy checks shared by the runner, the manual run
 * route, and step tests. Policy is evaluated before any step executes.
 */

const WRITE_VERBS = new Set([
  "add",
  "archive",
  "assign",
  "call",
  "cancel",
  "charge",
  "close",
  "comment",
  "commit",
  "create",
  "delete",
  "execute",
  "forward",
  "invite",
  "make",
  "merge",
  "move",
  "outbound",
  "patch",
  "post",
  "publish",
  "push",
  "put",
  "refund",
  "remove",
  "reply",
  "restore",
  "save",
  "send",
  "set",
  "trigger",
  "unassign",
  "update",
  "upload",
  "write",
]);

const SAFE_HTTP_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const BUILT_IN_TYPE_PREFIXES = new Set(["workflow", "team", "ai"]);

export type GatedWriteClassification = {
  app: string;
  step_type: string;
  reason: string;
};

/** True when the step's app id is covered by the team policy's app filter. */
export function appIsGated(app: string, policy: GovernancePolicy): boolean {
  if (!policy.approval_apps.length) return true;
  if (policy.approval_apps.includes("*")) return true;
  return policy.approval_apps.includes(app.toLowerCase());
}

/** Classify a step as a governance-gated app write under `policy`, or null. */
export function classifyGatedWriteStep(
  step: WorkflowStep,
  policy: GovernancePolicy,
): GatedWriteClassification | null {
  if (!policy.require_approval_for_app_writes) return null;
  const type = String(step.type || "");
  if (type === "http.request") {
    const method = String(step.config?.method ?? "GET").trim().toUpperCase() || "GET";
    const isWrite = method.includes("{{") || !SAFE_HTTP_METHODS.has(method);
    if (!isWrite) return null;
    if (!appIsGated("http", policy)) return null;
    return { app: "http", step_type: type, reason: `HTTP ${method} request` };
  }
  const dot = type.indexOf(".");
  if (dot <= 0) return null;
  const app = type.slice(0, dot).toLowerCase();
  if (BUILT_IN_TYPE_PREFIXES.has(app)) return null;
  const action = type.slice(dot + 1).toLowerCase();
  const verb = action.split("_")[0] || "";
  if (!WRITE_VERBS.has(verb)) return null;
  if (!appIsGated(app, policy)) return null;
  return { app, step_type: type, reason: `${app} write step` };
}

function stepHasConditionalGate(step: WorkflowStep): boolean {
  const when = step.config?.when;
  return typeof when === "string" && when.trim().length > 0;
}

function governanceIssue(
  step: WorkflowStep,
  index: number,
  classification: GatedWriteClassification,
  policy: GovernancePolicy,
): WorkflowRequirementIssue {
  const scope = policy.approval_apps.length
    ? ` (${policy.approval_apps.join(", ")})`
    : "";
  return {
    kind: "governance_approval_required",
    step_id: step.id,
    step_index: index,
    step_name: step.name,
    field: "approval",
    field_label: "Approval gate",
    message:
      `Team governance policy requires an unconditional approval.request step before "${step.name}" ` +
      `(${classification.reason})${scope}. Add an approval step earlier in the workflow, or update the policy in Governance.`,
  };
}

/**
 * Evaluate the team governance policy against a workflow's steps.
 * Returns one issue per gated write step that lacks an earlier unconditional
 * `approval.request` step. Steps inside `workflow.foreach` are checked against
 * gates that appear before the loop opener (approvals cannot live inside loops).
 */
export function evaluateWorkflowGovernance(
  steps: WorkflowStep[],
  policy: GovernancePolicy = loadGovernancePolicy(),
): WorkflowRequirementIssue[] {
  if (!policy.require_approval_for_app_writes) return [];
  const issues: WorkflowRequirementIssue[] = [];
  let hasUnconditionalApproval = false;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (step.type === FOREACH_STEP_TYPE) {
      const end = findForeachBlockEnd(steps, i);
      for (let j = i + 1; j < end; j += 1) {
        const bodyStep = steps[j];
        const classification = classifyGatedWriteStep(bodyStep, policy);
        if (classification && !hasUnconditionalApproval) {
          issues.push(governanceIssue(bodyStep, j, classification, policy));
        }
      }
      i = end;
      continue;
    }
    if (step.type === END_FOREACH_STEP_TYPE) continue;
    if (step.type === "approval.request") {
      if (!stepHasConditionalGate(step)) hasUnconditionalApproval = true;
      continue;
    }
    const classification = classifyGatedWriteStep(step, policy);
    if (classification && !hasUnconditionalApproval) {
      issues.push(governanceIssue(step, i, classification, policy));
    }
  }
  return issues;
}

/** Evidence summary for a workflow: write steps and whether it carries an unconditional approval gate. */
export function summarizeWorkflowGovernance(
  steps: WorkflowStep[],
  policy: GovernancePolicy = loadGovernancePolicy(),
): {
  approval_gate: boolean;
  write_steps: number;
  gated_write_steps: number;
} {
  const allAppsPolicy: GovernancePolicy = {
    require_approval_for_app_writes: true,
    approval_apps: ["*"],
  };
  let approvalGate = false;
  let writeSteps = 0;
  let gatedWriteSteps = 0;
  for (let i = 0; i < steps.length; i += 1) {
    const step = steps[i];
    if (step.type === "approval.request" && !stepHasConditionalGate(step)) {
      approvalGate = true;
    }
    if (step.type === FOREACH_STEP_TYPE) {
      const end = findForeachBlockEnd(steps, i);
      for (let j = i + 1; j < end; j += 1) {
        const stepBody = steps[j];
        if (classifyWriteAnyApp(stepBody, allAppsPolicy)) writeSteps += 1;
        if (classifyGatedWriteStep(stepBody, policy)) gatedWriteSteps += 1;
      }
      i = end;
      continue;
    }
    if (classifyWriteAnyApp(step, allAppsPolicy)) writeSteps += 1;
    if (classifyGatedWriteStep(step, policy)) gatedWriteSteps += 1;
  }
  return {
    approval_gate: approvalGate,
    write_steps: writeSteps,
    gated_write_steps: gatedWriteSteps,
  };
}

function classifyWriteAnyApp(
  step: WorkflowStep,
  allAppsPolicy: GovernancePolicy,
): boolean {
  return Boolean(classifyGatedWriteStep(step, allAppsPolicy));
}
