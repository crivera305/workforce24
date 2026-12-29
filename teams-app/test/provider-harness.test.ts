import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { withTeam } from "../bot/lib/paths.js";
import {
  defaultProviderRuntimeSettings,
  getProviderRuntimeSettings,
  normalizeProviderRuntimeSettings,
  normalizeSettings,
  readTeam,
  updateTeam,
} from "../bot/lib/team-settings.js";
import { listProviderRegistry, normalizeHarnessSelection } from "../bot/lib/providers.js";
import { getHarnessAdapter, resolveHarnessForProvider } from "../bot/lib/harness/registry.js";
import { buildPiModelsConfig, buildPiProviderConfig } from "../bot/lib/harness/pi-model.js";
import {
  checkBashCommand,
  checkToolPathAccess,
  isPathWithinWorkspace,
} from "../bot/lib/harness/sandbox.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

describe("Provider runtime modes (API / Harness)", () => {
  let teamId = "";

  before(() => {
    teamId = createMaterializedTempTeam("test-provider-harness");
  });

  after(() => {
    removeTempTeam(teamId);
  });

  it("defaults every provider to API and Harness on with the default harness", () => {
    const defaults = defaultProviderRuntimeSettings();
    for (const provider of listProviderRegistry()) {
      assert.deepEqual(defaults[provider.id], {
        api_enabled: true,
        harness_enabled: true,
        harness: "default",
      });
    }
  });

  it("normalizes malformed provider runtime values safely", () => {
    const settings = normalizeSettings({
      providers: {
        deepseek: { api_enabled: false, harness: "pi" },
        local: { harness_enabled: false, harness: "codex" as never },
      },
    });
    assert.deepEqual(settings.providers?.deepseek, {
      api_enabled: false,
      harness_enabled: true,
      harness: "pi",
    });
    assert.deepEqual(settings.providers?.local, {
      api_enabled: true,
      harness_enabled: false,
      harness: "default",
    });
    assert.equal(normalizeHarnessSelection("cursor", "deepseek"), "default");
    assert.equal(normalizeHarnessSelection("cursor", "cursor"), "cursor");
    assert.equal(normalizeHarnessSelection("pi", "anthropic"), "pi");
    assert.equal(normalizeHarnessSelection("opencode", "opencode"), "opencode");
    assert.equal(normalizeHarnessSelection("opencode", "deepseek"), "default");
  });

  it("exposes harness metadata on the provider catalog", () => {
    const byId = new Map(listProviderRegistry().map((entry) => [entry.id, entry]));
    assert.equal(byId.get("cursor")?.default_harness, "cursor");
    assert.deepEqual(byId.get("cursor")?.harness_options, ["default", "cursor"]);
    assert.equal(byId.get("anthropic")?.default_harness, "pi");
    assert.equal(byId.get("openai")?.default_harness, "pi");
    assert.equal(byId.get("deepseek")?.default_harness, "pi");
    assert.equal(byId.get("local")?.default_harness, "pi");
    assert.deepEqual(byId.get("openai")?.harness_options, ["default", "pi"]);
    assert.equal(byId.get("opencode")?.default_harness, "opencode");
    assert.deepEqual(byId.get("opencode")?.harness_options, ["default", "opencode"]);
    assert.equal(byId.get("opencode")?.requires_secret, false);
    assert.equal(byId.get("opencode")?.default_model, "opencode/big-pickle");
    assert.equal(byId.get("opencode")?.default_base_url, "https://opencode.ai/inference/openai/v1");
    assert.equal(byId.get("opencode")?.secret, "OPENCODE_API_KEY");
  });

  it("persists provider runtime patches without clobbering other providers", () => {
    withTeam(teamId, () => {
      updateTeam({
        settings: {
          providers: {
            deepseek: { api_enabled: false },
            anthropic: { harness: "pi" },
          },
        },
      });
      updateTeam({
        settings: {
          providers: {
            anthropic: { harness_enabled: false },
            local: { api_enabled: false },
          },
        },
      });
      const settings = readTeam().settings!;
      assert.deepEqual(settings.providers?.deepseek, {
        api_enabled: false,
        harness_enabled: true,
        harness: "default",
      });
      assert.deepEqual(settings.providers?.anthropic, {
        api_enabled: true,
        harness_enabled: false,
        harness: "pi",
      });
      assert.deepEqual(settings.providers?.local, {
        api_enabled: false,
        harness_enabled: true,
        harness: "default",
      });
      assert.deepEqual(getProviderRuntimeSettings("openai"), {
        api_enabled: true,
        harness_enabled: true,
        harness: "default",
      });
      assert.equal(getProviderRuntimeSettings("cursor").harness_enabled, true);
      assert.deepEqual(normalizeProviderRuntimeSettings("local", undefined), {
        api_enabled: true,
        harness_enabled: true,
        harness: "default",
      });
    });
  });

  it("registers Cursor, Pi, and OpenCode behind one harness adapter seam", () => {
    const cursor = getHarnessAdapter("cursor");
    const pi = getHarnessAdapter("pi");
    const opencode = getHarnessAdapter("opencode");
    assert.equal(cursor?.supports("cursor"), true);
    assert.equal(cursor?.supports("deepseek"), false);
    assert.equal(pi?.supports("cursor"), false);
    assert.equal(pi?.supports("deepseek"), true);
    assert.equal(pi?.supports("opencode"), true);
    assert.equal(opencode?.supports("opencode"), true);
    assert.equal(opencode?.supports("deepseek"), false);
    assert.equal(cursor?.capabilities.skills, false);
    assert.equal(pi?.capabilities.skills, true);
    assert.equal(opencode?.capabilities.tools, true);
    assert.equal(opencode?.capabilities.streaming, true);
    assert.equal(opencode?.capabilities.resume, true);
    assert.equal(opencode?.capabilities.usage, true);
    assert.equal(opencode?.capabilities.skills, false);
    assert.equal(opencode?.capabilities.extensions, false);
    assert.equal(opencode?.capabilities.sessionFile, false);
  });

  it("resolves provider harness defaults to Cursor, Pi, or OpenCode", () => {
    assert.deepEqual(resolveHarnessForProvider("cursor", "default"), {
      requested: "cursor",
      id: "cursor",
      fellBack: false,
    });
    assert.deepEqual(resolveHarnessForProvider("cursor", "cursor"), {
      requested: "cursor",
      id: "cursor",
      fellBack: false,
    });
    assert.deepEqual(resolveHarnessForProvider("deepseek", "cursor"), {
      requested: "cursor",
      id: "pi",
      fellBack: true,
    });
    for (const provider of ["deepseek", "local", "anthropic", "openai"] as const) {
      assert.deepEqual(resolveHarnessForProvider(provider, "default"), {
        requested: "pi",
        id: "pi",
        fellBack: false,
      });
      assert.deepEqual(resolveHarnessForProvider(provider, "pi"), {
        requested: "pi",
        id: "pi",
        fellBack: false,
      });
    }
    assert.deepEqual(resolveHarnessForProvider("opencode", "default"), {
      requested: "opencode",
      id: "opencode",
      fellBack: false,
    });
    assert.deepEqual(resolveHarnessForProvider("opencode", "opencode"), {
      requested: "opencode",
      id: "opencode",
      fellBack: false,
    });
    assert.deepEqual(resolveHarnessForProvider("opencode", "pi"), {
      requested: "pi",
      id: "pi",
      fellBack: false,
    });
    assert.deepEqual(resolveHarnessForProvider("deepseek", "opencode"), {
      requested: "opencode",
      id: "pi",
      fellBack: true,
    });
  });
});

describe("Pi harness config and workspace sandbox", () => {
  it("targets Pi's built-in providers with API keys supplied at runtime", () => {
    const local = buildPiProviderConfig({
      provider: "local",
      model: "qwen3.5-2b",
      baseUrl: "http://127.0.0.1:11434/v1/",
      apiKey: "",
    });
    assert.equal(local.providerId, "local");
    assert.equal(local.modelId, "qwen3.5-2b");
    assert.equal(local.api, "openai-completions");
    assert.equal(local.baseUrl, "http://127.0.0.1:11434/v1");
    assert.equal(local.apiKey, "ollama");
    assert.equal(local.custom, true);

    const deepseek = buildPiProviderConfig({
      provider: "deepseek",
      model: "deepseek-flash",
      baseUrl: "https://api.deepseek.com/v1",
      apiKey: "sk-test-deepseek",
    });
    assert.equal(deepseek.providerId, "deepseek");
    assert.equal(deepseek.api, "openai-completions");
    assert.equal(deepseek.apiKey, "sk-test-deepseek");
    assert.equal(deepseek.custom, false);
    // Built-in providers only need a baseUrl override unless the model is missing.
    assert.deepEqual(buildPiModelsConfig(deepseek), {
      providers: { deepseek: { baseUrl: "https://api.deepseek.com/v1" } },
    });
    assert.deepEqual(buildPiModelsConfig(deepseek, { addModel: true }), {
      providers: {
        deepseek: {
          baseUrl: "https://api.deepseek.com/v1",
          models: [
            {
              type: "chat",
              id: "deepseek-flash",
              name: "deepseek-flash",
              api: "openai-completions",
              reasoning: false,
              input: ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 128_000,
              maxTokens: 8192,
            },
          ],
        },
      },
    });
  });

  it("builds Anthropic/OpenAI targets and normalizes a trailing Anthropic /v1", () => {
    const anthropic = buildPiProviderConfig({
      provider: "anthropic",
      model: "claude-sonnet-4-5",
      baseUrl: "https://api.anthropic.com/v1/",
      apiKey: "sk-ant-test",
    });
    assert.equal(anthropic.providerId, "anthropic");
    assert.equal(anthropic.api, "anthropic-messages");
    assert.equal(anthropic.baseUrl, "https://api.anthropic.com");
    assert.equal(anthropic.custom, false);

    const openai = buildPiProviderConfig({
      provider: "openai",
      model: "gpt-4.1-mini",
      baseUrl: "https://api.openai.com/v1",
      apiKey: "sk-openai-test",
    });
    assert.equal(openai.providerId, "openai");
    assert.equal(openai.api, "openai-responses");
    assert.equal(openai.custom, false);
  });

  it("targets the OpenCode gateway through Pi's OpenAI-compatible runtime", () => {
    const opencode = buildPiProviderConfig({
      provider: "opencode",
      model: "opencode/big-pickle",
      baseUrl: "https://opencode.ai/inference/openai/v1/",
      apiKey: "",
    });
    assert.equal(opencode.providerId, "opencode");
    assert.equal(opencode.modelId, "big-pickle");
    assert.equal(opencode.api, "openai-completions");
    assert.equal(opencode.baseUrl, "https://opencode.ai/inference/openai/v1");
    assert.equal(opencode.apiKey, "public");
    assert.equal(opencode.custom, true);

    const withKey = buildPiProviderConfig({
      provider: "opencode",
      model: "openai/gpt-4.1",
      baseUrl: "https://opencode.ai/inference/openai/v1",
      apiKey: "sk-opencode-test",
    });
    assert.equal(withKey.modelId, "openai/gpt-4.1");
    assert.equal(withKey.apiKey, "sk-opencode-test");

    assert.deepEqual(buildPiModelsConfig(opencode), {
      providers: {
        opencode: {
          name: "OpenCode",
          baseUrl: "https://opencode.ai/inference/openai/v1",
          api: "openai-completions",
          models: [
            {
              type: "chat",
              id: "big-pickle",
              name: "big-pickle",
              api: "openai-completions",
              reasoning: false,
              input: ["text"],
              cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
              contextWindow: 128_000,
              maxTokens: 8192,
            },
          ],
        },
      },
    });
  });

  it("rejects Cursor and empty models for Pi", () => {
    assert.throws(() => buildPiProviderConfig({ provider: "cursor", model: "auto" }));
    assert.throws(() =>
      buildPiProviderConfig({ provider: "local", model: "", baseUrl: "http://127.0.0.1:11434/v1", apiKey: "x" }),
    );
  });

  it("confines file tool paths and bash commands to the member workspace", () => {
    const workspace = "/tmp/team-workspace/member-1";
    assert.equal(isPathWithinWorkspace(workspace, "notes/todo.md"), true);
    assert.equal(isPathWithinWorkspace(workspace, "/tmp/team-workspace/member-1/out.txt"), true);
    assert.equal(isPathWithinWorkspace(workspace, "../other-member/secret.txt"), false);
    assert.equal(isPathWithinWorkspace(workspace, "/etc/passwd"), false);
    assert.equal(isPathWithinWorkspace(workspace, "~/secret.txt"), false);

    assert.equal(checkToolPathAccess(workspace, "read", { path: "notes/todo.md" }), undefined);
    assert.equal(checkToolPathAccess(workspace, "read", { path: "../../etc/passwd" })?.block, true);
    assert.equal(checkToolPathAccess(workspace, "grep", { path: "/etc" })?.block, true);
    assert.equal(checkToolPathAccess(workspace, "app_tool", { path: "/etc/passwd" }), undefined);

    assert.equal(checkBashCommand(workspace, "ls -la && grep -r foo src"), undefined);
    assert.equal(checkBashCommand(workspace, "python3 script.py 2>/dev/null"), undefined);
    assert.equal(checkBashCommand(workspace, `cat ${workspace}/notes/todo.md`), undefined);
    assert.equal(checkBashCommand(workspace, "cat /etc/passwd")?.block, true);
    assert.equal(checkBashCommand(workspace, "cd ../other-member && ls")?.block, true);
    assert.equal(checkBashCommand(workspace, "cat ~/.ssh/id_rsa")?.block, true);
  });
});
