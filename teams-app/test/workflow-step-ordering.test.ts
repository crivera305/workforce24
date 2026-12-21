import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readClientAppSource } from "../ui/client-source.js";

function extractFunction(src: string, name: string): string {
  const start = src.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} not found in client source`);
  // Functions here end at a closing brace in column 0.
  const end = src.indexOf("\n}", start);
  assert.notEqual(end, -1, `end of ${name} not found`);
  return src.slice(start, end + 2);
}

describe("workflow action step ordering", () => {
  const js = () => readClientAppSource();

  it("sorts step types alphabetically by label for Action dropdowns", () => {
    const src = js();
    const sortedFn = extractFunction(src, "sortedWorkflowStepTypes");
    const optionsFn = extractFunction(src, "workflowStepTypeOptionsHtml");
    const run = new Function(
      "workflowStepTypes",
      "escapeHtml",
      `${sortedFn}\n${optionsFn}\nreturn { sortedWorkflowStepTypes, workflowStepTypeOptionsHtml };`,
    );
    const api = run(
      [
        { type: "set_value", label: "Set value" },
        { type: "github.list_prs", label: "GitHub: list pull requests" },
        { type: "ai.run", label: "AI: run step" },
        { type: "hubspot.get_ticket", label: "HubSpot: get ticket" },
        { type: "workflow.exit", label: "Workflow: Exit" },
      ],
      (value: unknown) => String(value),
    ) as {
      sortedWorkflowStepTypes: () => Array<{ type: string; label: string }>;
      workflowStepTypeOptionsHtml: (selected?: string) => string;
    };

    assert.deepEqual(
      api.sortedWorkflowStepTypes().map((t) => t.label),
      [
        "AI: run step",
        "GitHub: list pull requests",
        "HubSpot: get ticket",
        "Set value",
        "Workflow: Exit",
      ],
    );

    const html = api.workflowStepTypeOptionsHtml("ai.run");
    const labels = [...html.matchAll(/>([^<]+)<\/option>/g)].map((m) => m[1]);
    assert.deepEqual(labels, [
      "AI: run step",
      "GitHub: list pull requests",
      "HubSpot: get ticket",
      "Set value",
      "Workflow: Exit",
    ]);
    assert.equal(html.includes('value="ai.run" selected>AI: run step<'), true);
  });

  it("uses the sorted options helper in create and edit step selects", () => {
    const src = js();
    assert.equal(src.includes("workflowStepTypeOptionsHtml(step.type)"), true);
    assert.equal(src.includes("const typeOptions = workflowStepTypeOptionsHtml();"), true);
    // Neither builder render path should iterate raw workflowStepTypes for options.
    assert.equal(/workflowStepTypes\s*\.map\(/.test(src), false);
  });

  it("defaults a newly added step to the first alphabetical action", () => {
    const src = js();
    assert.equal(src.includes("typeEl?.value || sortedWorkflowStepTypes()[0]?.type"), true);
  });

  it("keeps the add-step Action select wired to sorted options", () => {
    const src = js();
    assert.equal(src.includes('id="add-step-type"'), true);
    assert.equal(src.includes('<select id="add-step-type" aria-label="Action">${typeOptions}</select>'), true);
  });
});
