import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Agent } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import { cursorModelSelection, defaultModelForProvider, type ModelProvider } from "./models.js";
import { runAnthropicChat, runLocalChat, runOpenAiChat } from "./external-chat.js";
import { getDefaultProvider, resolveSecret } from "./team-settings.js";
import { getCatalogWorkflow, updateCatalogWorkflow } from "./catalog.js";
import { normalizeWorkflowStepsInput, readWorkflow, updateWorkflow } from "./team.js";
import { WORKFLOW_STEP_TYPES } from "./workflow-steps.js";
import type { WorkflowDef } from "./types.js";

export type WorkflowAssistTurn = { role: "user" | "assistant"; content: string };

export type WorkflowAssistResult = {
  reply: string;
  /** True when the assistant changed the workflow's steps and they were saved. */
  applied: boolean;
  workflow: WorkflowDef;
};

function stepCatalogText(): string {
  return WORKFLOW_STEP_TYPES.map((t) => {
    const fields = t.fields
      .map((f) => `    - ${f.key} (${f.label}${f.required ? ", required" : ""})`)
      .join("\n");
    return `- type "${t.type}": ${t.description}\n${fields}`;
  }).join("\n");
}

function systemPrompt(workflow: WorkflowDef): string {
  return [
    "You help the user build a workflow for an AI workforce. A workflow is an ordered list of steps.",
    "Each step has: id (lowercase letters, digits, hyphens), name, type, and config (an object of field values).",
    "String config values may use {{templates}}, such as {{previous.count}} or {{input.ticket_id}}.",
    "",
    "## Workflow inputs",
    "A workflow declares run inputs as {key, label, required}. Every step's required config must be filled in, and every {{input.<key>}} a step uses must be supplied at run time.",
    `Declared inputs: ${JSON.stringify(workflow.inputs ?? [], null, 2)}`,
    "Prefer reusing a declared input key. If a step needs a new {{input.<key>}}, use a clear snake_case key; the run will require it.",
    "The workflow cannot run until all required step config and required inputs are provided.",
    "",
    "## Available step types",
    stepCatalogText(),
    "",
    "## Current workflow",
    `Name: ${workflow.name}`,
    `Description: ${workflow.description || "(none)"}`,
    `Steps: ${JSON.stringify(workflow.steps ?? [], null, 2)}`,
    "",
    "## How to answer",
    "Reply in plain language first. If the user asks you to build, change, or add steps, also return the complete new step list.",
    "Return exactly one JSON object in a ```json code block with this shape:",
    '{"reply": "short message for the user", "steps": [ ...complete ordered step list... ] }',
    'If you are only answering a question and no step change is needed, use "steps": null.',
    "Only use the step types listed above. Keep ids unique. Do not invent fields that the step type does not list.",
    "Always fill every required field of a step with a concrete value or a {{template}}; never leave a required field blank.",
  ].join("\n");
}

/** Pull the JSON object out of the model reply (fenced block or the first { ... } span). */
function parseAssistReply(raw: string): { reply: string; steps: unknown } {
  const fenced = raw.match(/```json\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1] : raw.slice(raw.indexOf("{"), raw.lastIndexOf("}") + 1);
  try {
    const parsed = JSON.parse(candidate) as { reply?: unknown; steps?: unknown };
    return {
      reply: typeof parsed.reply === "string" ? parsed.reply : raw.trim(),
      steps: parsed.steps ?? null,
    };
  } catch {
    // Not JSON: show the text and change nothing.
    return { reply: raw.trim(), steps: null };
  }
}

async function completeWithProvider(
  provider: ModelProvider,
  system: string,
  history: WorkflowAssistTurn[],
  userMessage: string,
): Promise<string> {
  const model = defaultModelForProvider(provider);
  if (provider === "openai") return (await runOpenAiChat({ model, system, history, userMessage })).reply;
  if (provider === "anthropic") return (await runAnthropicChat({ model, system, history, userMessage })).reply;
  if (provider === "local") return (await runLocalChat({ model, system, history, userMessage })).reply;

  // Cursor: a one-shot tool-free agent run, like the member chat.
  const apiKey = resolveSecret("CURSOR_API_KEY") || resolveApiKeySync({})?.apiKey;
  if (!apiKey) {
    throw new Error("Add CURSOR_API_KEY in Team Settings to use the workflow assistant.");
  }
  const cwd = mkdtempSync(join(tmpdir(), "workflow-assist-"));
  const agent = await Agent.create({
    apiKey,
    model: cursorModelSelection(model),
    tools: [] as [],
    local: { cwd },
  });
  try {
    const transcript = history
      .map((t) => `${t.role === "user" ? "User" : "Assistant"}: ${t.content}`)
      .join("\n\n");
    const prompt = `${system}\n\n## Conversation so far\n${transcript || "(none)"}\n\n## User message\n${userMessage}`;
    const run = await agent.send(prompt, { local: { force: true } });
    const result = await run.wait();
    if (result.status !== "finished") {
      throw new Error(`Workflow assistant failed (${result.status}). ${result.error?.message ?? ""}`.trim());
    }
    return String(result.result || "");
  } finally {
    agent.close();
  }
}

/**
 * Chat with the assistant about one workflow. When it returns a step list, the
 * steps are validated against the step catalog and saved to the workflow.
 */
export async function assistWorkflow(
  workflowId: string,
  message: string,
  history: WorkflowAssistTurn[] = [],
  scope: "team" | "catalog" = "team",
): Promise<WorkflowAssistResult> {
  const text = String(message || "").trim();
  if (!text) throw new Error("message is required");

  const workflow: WorkflowDef =
    scope === "catalog"
      ? (() => {
          const tpl = getCatalogWorkflow(workflowId);
          if (!tpl) throw new Error(`Unknown workflow template "${workflowId}".`);
          return { ...tpl, members: [] };
        })()
      : readWorkflow(workflowId);
  const provider = scope === "catalog" ? "cursor" : getDefaultProvider();
  const raw = await completeWithProvider(
    provider,
    systemPrompt(workflow),
    history.slice(-10),
    text,
  );
  const { reply, steps } = parseAssistReply(raw);

  if (steps === null || steps === undefined) {
    return { reply, applied: false, workflow };
  }

  // Validate against the step catalog before saving. A bad list is reported, not saved.
  let valid;
  try {
    valid = normalizeWorkflowStepsInput(steps, true);
  } catch (err) {
    const why = err instanceof Error ? err.message : String(err);
    return {
      reply: `${reply}\n\nI did not change the steps: ${why}`,
      applied: false,
      workflow,
    };
  }
  const saved: WorkflowDef =
    scope === "catalog"
      ? { ...updateCatalogWorkflow(workflowId, { steps: valid }), members: [] }
      : updateWorkflow(workflowId, { steps: valid });
  return { reply, applied: true, workflow: saved };
}
