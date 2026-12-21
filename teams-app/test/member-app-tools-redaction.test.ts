import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { withRedactedErrors } from "../bot/lib/member-app-tools.js";
import { createTeam, deleteTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { withTeam } from "../bot/lib/paths.js";
import { safeErrorMessage } from "../ui/http.js";

const TEST_TEAM_ID = `test-tool-redaction-${Date.now()}`;
const APP_SECRET = "super_secret_tool_error_token_987654321";

describe("app member tool error redaction", () => {
  it("redacts runtime secret values thrown by app tools and preserves successful results", async () => {
    createTeam({
      id: TEST_TEAM_ID,
      name: "Test Tool Redaction Team",
      description: "Temporary team for app tool redaction tests",
    });
    try {
      await withTeam(TEST_TEAM_ID, async () => {
        updateTeamSecrets({ MOCK_API_KEY: APP_SECRET });

        const failing = withRedactedErrors({
          name: "leaky_tool",
          description: "Throws an error containing a secret",
          parameters: { type: "object", properties: {} },
          execute: async () => {
            throw new Error(`upstream failed with secret ${APP_SECRET}`);
          },
        });
        await assert.rejects(
          () => failing.execute({}),
          (err: Error) => {
            assert.equal(err.message.includes(APP_SECRET), false);
            assert.equal(err.message.includes("[REDACTED]"), true);
            return true;
          },
        );

        const succeeding = withRedactedErrors({
          name: "ok_tool",
          description: "Returns a result",
          parameters: { type: "object", properties: {} },
          execute: async (input) => ({ ok: true, value: input.value }),
        });
        assert.deepEqual(await succeeding.execute({ value: 42 }), { ok: true, value: 42 });
      });
    } finally {
      deleteTeam(TEST_TEAM_ID);
    }
  });

  it("redacts runtime secrets from HTTP error responses", () => {
    createTeam({
      id: TEST_TEAM_ID,
      name: "Test HTTP Error Redaction Team",
      description: "Temporary team for HTTP error redaction tests",
    });
    try {
      withTeam(TEST_TEAM_ID, () => {
        updateTeamSecrets({ MOCK_API_KEY: APP_SECRET });

        const message = safeErrorMessage(new Error(`upstream failed with secret ${APP_SECRET}`));
        assert.equal(message.includes(APP_SECRET), false);
        assert.equal(message.includes("[REDACTED]"), true);
        assert.equal(safeErrorMessage("plain error"), "plain error");
      });
    } finally {
      deleteTeam(TEST_TEAM_ID);
    }
  });
});
