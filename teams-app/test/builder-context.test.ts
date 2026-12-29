import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  createBuilderSession,
  deleteBuilderSession,
  executeBuilderTool,
  getBuilderSession,
  listBuilderSessions,
  normalizeBuilderContext,
} from "../bot/lib/builder-agent.js";
import { projectRoot, withTeam } from "../bot/lib/paths.js";
import { deleteWorkflow } from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");
const TEAM_ID = `test-builder-context-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

before(() => {
  createTeam({
    id: TEAM_ID,
    name: "Builder Context Test Team",
    description: "Temporary team for Builder page-context tests",
  });
});

after(() => {
  try {
    deleteTeam(TEAM_ID);
  } catch {
    // already removed
  }
});

describe("Builder contextual sessions", () => {
  it("scopes a session to the workflow being edited and defaults tool ids from context", async () => {
    await withTeam(TEAM_ID, async () => {
      const setupSession = createBuilderSession({ title: "Workflow setup" });
      const created = await executeBuilderTool(setupSession, "create_or_update_workflow", {
        name: "Team: Context Flow",
        steps: [{ name: "Set greeting", type: "set_value", config: { value: "Hello" } }],
      });
      assert.equal(created.ok, true);
      const workflowId = (created.output as { workflow_id: string }).workflow_id;

      const session = createBuilderSession({
        title: "Workflow editing session",
        context: {
          workflow_id: workflowId,
          workflow_name: "Team: Context Flow",
          page: "workflow-editor",
        },
      });
      try {
        const stored = getBuilderSession(session.id);
        assert.equal(stored.context?.workflow_id, workflowId);
        assert.equal(stored.context?.workflow_name, "Team: Context Flow");
        assert.equal(stored.context?.page, "workflow-editor");

        const summary = listBuilderSessions().find((s) => s.id === session.id);
        assert.ok(summary);
        assert.equal(summary?.context?.workflow_id, workflowId);

        // get_workflow omits id -> falls back to the session's active workflow context.
        const readRes = await executeBuilderTool(session, "get_workflow", {});
        assert.equal(readRes.ok, true);
        const detail = readRes.output as { workflow: { id: string; steps: unknown[] } };
        assert.equal(detail.workflow.id, workflowId);
        assert.equal(detail.workflow.steps.length, 1);

        const patched = await executeBuilderTool(session, "create_or_update_workflow", {
          id: workflowId,
          description: "Edited from the workflow editor chat",
        });
        assert.equal(patched.ok, true);
        const reread = await executeBuilderTool(session, "get_workflow", {});
        assert.equal(
          (reread.output as { workflow: { description: string } }).workflow.description,
          "Edited from the workflow editor chat",
        );
      } finally {
        try {
          deleteWorkflow(workflowId);
        } catch {
          // already cleaned up
        }
        deleteBuilderSession(session.id);
        deleteBuilderSession(setupSession.id);
      }
    });
  });

  it("sanitizes context payloads and titles workflow sessions automatically", () => {
    assert.deepEqual(
      normalizeBuilderContext({
        workflow_id: "  context-flow  ",
        workflow_name: " Team: Context Flow ",
        page: "workflow-editor",
        secret: "should-be-stripped",
      }),
      {
        workflow_id: "context-flow",
        workflow_name: "Team: Context Flow",
        page: "workflow-editor",
      },
    );
    assert.equal(normalizeBuilderContext(null), null);
    assert.equal(normalizeBuilderContext({ unknown: "value" }), null);

    const session = createBuilderSession({
      context: { workflow_id: "context-flow", workflow_name: "Team: Context Flow" },
    });
    try {
      assert.equal(session.title, "Edit workflow: Team: Context Flow");
    } finally {
      deleteBuilderSession(session.id);
    }
  });

  it("mounts Builder as a global drawer and wires workflow editor chat", () => {
    const html = read("ui/public/index.html");
    const builder = read("ui/public/builder.js");
    const app = readClientAsset("app.js").text;

    // Builder is a global slide-over drawer, not its own page view.
    assert.match(html, /<aside id="builder-view" class="builder-drawer"/);
    assert.doesNotMatch(html, /<main id="builder-view"/);
    assert.ok(html.includes('id="builder-backdrop"'));
    assert.ok(html.includes('id="builder-fab"'));
    assert.ok(html.includes('id="builder-topbar-btn"'));
    assert.ok(html.includes('aria-controls="builder-view"'));

    // Workflow editor exposes chat-driven editing through Builder.
    assert.ok(html.includes('id="workflow-builder-open-btn"'));
    assert.match(html, /Edit with Builder/);
    assert.ok(app.includes("openBuilderForWorkflow"));
    assert.ok(app.includes("workflow-builder-open-btn"));
    assert.ok(app.includes("setBuilderPageContext"));
    assert.match(builder, /openForWorkflow/);
    assert.match(builder, /workflow_id/);

    // The legacy /builder route opens the drawer over Home instead of a separate view.
    assert.match(app, /function showBuilderPage\(/);
    assert.match(app, /Builder is no longer a standalone page/);

    // Drawer persists across page changes.
    assert.doesNotMatch(app, /builderViewEl\?\.classList\.add\("hidden"\)/);
    assert.match(builder, /resetForTeamChange/);
  });
});
