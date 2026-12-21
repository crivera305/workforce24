import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { withTeam } from "../bot/lib/paths.js";
import { listProviderPriority, normalizeSettings, readTeam, updateTeam } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

describe("Provider fallback priority", () => {
  let teamId = "";

  before(() => {
    teamId = createMaterializedTempTeam("test-provider-priority");
  });

  after(() => {
    removeTempTeam(teamId);
  });

  it("normalizes priority to enabled providers in the requested order", () => {
    const settings = normalizeSettings({
      default_provider: "deepseek",
      enabled_providers: ["cursor", "deepseek", "local"],
      provider_priority: ["local", "deepseek"],
    } as Parameters<typeof normalizeSettings>[0]);
    assert.deepEqual(settings.provider_priority, ["local", "deepseek", "cursor"]);
  });

  it("drops disabled or unknown providers from priority", () => {
    const settings = normalizeSettings({
      default_provider: "cursor",
      enabled_providers: ["cursor", "deepseek"],
      provider_priority: ["anthropic", "deepseek", "cursor", "deepseek"],
    } as Parameters<typeof normalizeSettings>[0]);
    assert.deepEqual(settings.provider_priority, ["deepseek", "cursor"]);
  });

  it("persists reordered priority and keeps it in sync with provider toggles", () => {
    withTeam(teamId, () => {
      updateTeam({
        settings: {
          enabled_providers: ["cursor", "deepseek", "local"],
          default_provider: "cursor",
        },
      });
      updateTeam({ settings: { provider_priority: ["deepseek", "local", "cursor"] } });
      assert.deepEqual(readTeam().settings?.provider_priority, ["deepseek", "local", "cursor"]);
      assert.deepEqual(listProviderPriority(), ["deepseek", "local", "cursor"]);

      updateTeam({ settings: { enabled_providers: ["cursor", "deepseek"] } });
      assert.deepEqual(readTeam().settings?.provider_priority, ["deepseek", "cursor"]);

      updateTeam({ settings: { enabled_providers: ["cursor", "deepseek", "local"] } });
      assert.deepEqual(readTeam().settings?.provider_priority, ["deepseek", "cursor", "local"]);
    });
  });
});
