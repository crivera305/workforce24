import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { assertNoSecretsInConfig, redactSecrets } from "../bot/lib/app-credentials.js";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import {
  createBuilderSession,
  deleteBuilderSession,
  getBuilderSession,
  listBuilderSessions,
  sendBuilderMessage,
} from "../bot/lib/builder-agent.js";
import { createWorkflow } from "../bot/lib/team.js";
import {
  allProvidersCatalog,
  createTeam,
  deleteTeam,
  updateTeam,
  updateTeamSecrets,
} from "../bot/lib/team-settings.js";
import { PROVIDER_IDS, PROVIDER_REGISTRY } from "../bot/lib/providers.js";
import { withTeam } from "../bot/lib/paths.js";

const TEST_TEAM_ID = `test-builder-${Date.now()}`;
const TEAM_SECRET = "super_secret_team_token_987654321";

before(async () => {
  // App plugins declare their own credential patterns (for example GitHub PATs).
  await loadCatalogAppPlugins();
  createTeam({
    id: TEST_TEAM_ID,
    name: "Test Builder Team",
    description: "Temporary team for builder session and secret guard tests",
  });
});

after(() => {
  try {
    deleteTeam(TEST_TEAM_ID);
  } catch {
    // already removed
  }
});

describe("builder sessions and shareable config secret guardrails", () => {
  it("blocks literal secrets from being written into shareable workflow configs", async () => {
    await withTeam(TEST_TEAM_ID, async () => {
      updateTeamSecrets({ MOCK_UPSTREAM_TOKEN: TEAM_SECRET });

      assert.throws(
        () =>
          createWorkflow({
            name: "HubSpot: Leaky Workflow",
            steps: [
              {
                name: "Bad step",
                type: "set_value",
                config: { value: `leaked ${TEAM_SECRET}` },
              },
            ],
          }),
        /Refusing to save a runtime secret value/,
      );

      assert.equal(redactSecrets(`token=${TEAM_SECRET}`), "token=[REDACTED]");
      assert.throws(
        () => assertNoSecretsInConfig({ headers: { "x-api-key": "literal-key-123" } }),
        /Refusing to save literal credential/,
      );
    });
  });

  it("manages builder sessions strictly in runtime/ and blocks secrets pasted into builder chat", async () => {
    await withTeam(TEST_TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Support Triage Build" });
      assert.ok(session.id.startsWith("bld-"));
      assert.equal(listBuilderSessions().some((s) => s.id === session.id), true);
      assert.equal(getBuilderSession(session.id).title, "Support Triage Build");

      await assert.rejects(
        () =>
          sendBuilderMessage({
            sessionId: session.id,
            message: "Here is my key: ghp_1234567890abcdefghij1234567890",
          }),
        /Refusing to save GitHub token/,
      );

      deleteBuilderSession(session.id);
      assert.equal(listBuilderSessions().some((s) => s.id === session.id), false);

      // Restrict team to only "local" and confirm disabled providers are rejected.
      updateTeam({
        settings: {
          default_provider: "local",
          enabled_providers: ["local"],
        },
      });
      assert.throws(
        () => createBuilderSession({ title: "Disallowed Provider", provider: "openai" }),
        /disabled in Team Settings/,
      );
      const localSession = createBuilderSession({ title: "Allowed Local", provider: "local" });
      assert.equal(localSession.provider, "local");
      assert.equal(localSession.provider_override, true);
      deleteBuilderSession(localSession.id);

      // Without an explicit provider, sessions follow the current team default
      // rather than pinning an old one.
      const defaultSession = createBuilderSession({ title: "Team Default" });
      assert.equal(defaultSession.provider, "local");
      assert.equal(defaultSession.provider_override, undefined);
      deleteBuilderSession(defaultSession.id);

      // Single provider registry matches the exported API catalog 1-to-1.
      const apiProviders = allProvidersCatalog();
      assert.deepEqual(
        apiProviders.map((p) => p.id),
        [...PROVIDER_IDS],
      );
      assert.equal(apiProviders.length, PROVIDER_REGISTRY.length);
    });
  });
});
