import assert from "node:assert/strict";
import { chmodSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, afterEach, before, beforeEach, describe, it } from "node:test";
import {
  assertSupportedModel,
  clearModelsCache,
  defaultModelForProvider,
  listOpenCodeModelsLive,
  listSupportedModels,
  OPENCODE_MODELS,
  opencodeModelLabel,
  parseOpenCodeModelsOutput,
} from "../bot/lib/models.js";

const MOCK_OPENCODE_MODELS_SCRIPT = `#!/usr/bin/env node
const fs = require("node:fs");

const scenario = process.env.OPENCODE_MOCK_MODELS_SCENARIO || "ok";
const logFile = process.env.OPENCODE_MOCK_MODELS_LOG || "";
const delayMs = Number(process.env.OPENCODE_MOCK_MODELS_DELAY_MS || 0);
const argv = process.argv.slice(2);

if (logFile) {
  fs.appendFileSync(
    logFile,
    JSON.stringify({
      argv,
      env: {
        XDG_CACHE_HOME: process.env.XDG_CACHE_HOME || null,
        HOME: process.env.HOME || null,
      },
    }) + "\\n",
  );
}

if (scenario === "nonzero") {
  process.stderr.write("models catalog unavailable\\n");
  process.exit(9);
}
if (scenario === "empty") {
  process.exit(0);
}
if (scenario === "timeout") {
  setInterval(() => {}, 1000);
  return;
}

setTimeout(() => {
  process.stdout.write(
    [
      "opencode/big-pickle",
      "opencode/muse-ember-1.1-free",
      "opencode/flint-v1.1-free",
      "opencode/muse-ember-1.1-free",
      "deepseek/deepseek-flash",
      "opencode/new-model-x-free",
      "",
    ].join("\\n"),
  );
}, delayMs);
`;

type LoggedInvocation = {
  argv: string[];
  env?: { XDG_CACHE_HOME: string | null; HOME: string | null };
};

function parseLog(logFile: string): LoggedInvocation[] {
  if (!existsSync(logFile)) return [];
  return readFileSync(logFile, "utf8")
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line) as LoggedInvocation);
}

describe("OpenCode live model catalog", () => {
  let tempRoot = "";
  let mockBin = "";
  let logSeq = 0;
  let savedOpenCodeBin: string | undefined;
  let savedTimeout: string | undefined;

  before(() => {
    savedOpenCodeBin = process.env.OPENCODE_BIN;
    savedTimeout = process.env.OPENCODE_MODELS_TIMEOUT_MS;
    tempRoot = mkdtempSync(join(tmpdir(), "opencode-models-test-"));
    mockBin = join(tempRoot, "opencode-mock.cjs");
    writeFileSync(mockBin, MOCK_OPENCODE_MODELS_SCRIPT);
    chmodSync(mockBin, 0o755);
  });

  beforeEach(() => {
    clearModelsCache();
    delete process.env.OPENCODE_BIN;
    delete process.env.OPENCODE_MODELS_TIMEOUT_MS;
    delete process.env.OPENCODE_MOCK_MODELS_SCENARIO;
    delete process.env.OPENCODE_MOCK_MODELS_LOG;
    delete process.env.OPENCODE_MOCK_MODELS_DELAY_MS;
  });

  afterEach(() => {
    clearModelsCache();
    delete process.env.OPENCODE_BIN;
    delete process.env.OPENCODE_MODELS_TIMEOUT_MS;
    delete process.env.OPENCODE_MOCK_MODELS_SCENARIO;
    delete process.env.OPENCODE_MOCK_MODELS_LOG;
    delete process.env.OPENCODE_MOCK_MODELS_DELAY_MS;
  });

  after(() => {
    rmSync(tempRoot, { recursive: true, force: true });
    if (savedOpenCodeBin === undefined) delete process.env.OPENCODE_BIN;
    else process.env.OPENCODE_BIN = savedOpenCodeBin;
    if (savedTimeout === undefined) delete process.env.OPENCODE_MODELS_TIMEOUT_MS;
    else process.env.OPENCODE_MODELS_TIMEOUT_MS = savedTimeout;
  });

  function nextLogFile(label = "models"): string {
    logSeq += 1;
    return join(tempRoot, `${label}-${logSeq}.ndjson`);
  }

  it("parses and filters opencode/<slug> lines with friendly labels", () => {
    const models = parseOpenCodeModelsOutput(
      [
        "\u001b[32mopencode/big-pickle\u001b[0m",
        "opencode/muse-ember-1.1-free",
        "deepseek/deepseek-flash",
        "opencode/flint-v1.1-free",
        "  opencode/muse-ember-1.1-free  ",
        "opencode/not a model",
        "",
      ].join("\n"),
    );
    assert.deepEqual(
      models.map((model) => model.id),
      [
        "opencode/big-pickle",
        "opencode/muse-ember-1.1-free",
        "opencode/flint-v1.1-free",
      ],
    );
    assert.equal(models.every((model) => model.provider === "opencode"), true);
    assert.deepEqual(
      models.map((model) => model.label),
      ["Big Pickle", "Muse Ember 1.1 Free", "Flint V1.1 Free"],
    );
    assert.equal(opencodeModelLabel("opencode/new-model-x-free"), "New Model X Free");
    assert.equal(opencodeModelLabel("opencode/glm-5.3-flash-free"), "GLM 5.3 Flash Free");
    assert.equal(opencodeModelLabel("opencode/some-v2-coder"), "Some V2 Coder");
    assert.equal(opencodeModelLabel("opencode/unknown_thing"), "Unknown_thing");
  });

  it("pulls live models from the OpenCode CLI, caches them, and validates live ids", async () => {
    const logFile = nextLogFile("live");
    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_MODELS_SCENARIO = "ok";
    process.env.OPENCODE_MOCK_MODELS_LOG = logFile;

    const listed = await listSupportedModels("opencode");
    assert.equal(listed.provider, "opencode");
    assert.equal(listed.source, "live");
    assert.deepEqual(
      listed.models.map((model) => model.id),
      [
        "opencode/big-pickle",
        "opencode/muse-ember-1.1-free",
        "opencode/flint-v1.1-free",
        "opencode/new-model-x-free",
      ],
    );
    assert.deepEqual(
      listed.models.map((model) => model.label),
      ["Big Pickle", "Muse Ember 1.1 Free", "Flint V1.1 Free", "New Model X Free"],
    );
    assert.equal(
      listed.models.some((model) => model.id.startsWith("deepseek/")),
      false,
    );
    assert.equal(
      listed.models.some((model) => model.id === "opencode/muse-ember-1.1-free"),
      true,
    );
    assert.equal(
      listed.models.some((model) => model.id === "opencode/flint-v1.1-free"),
      true,
    );

    assert.equal(defaultModelForProvider("opencode"), "opencode/big-pickle");
    assert.equal(
      await assertSupportedModel("opencode/muse-ember-1.1-free", "opencode"),
      "opencode/muse-ember-1.1-free",
    );
    assert.equal(
      await assertSupportedModel("opencode/new-model-x-free", "opencode"),
      "opencode/new-model-x-free",
    );
    await assert.rejects(
      () => assertSupportedModel("opencode/beam-free", "opencode"),
      /Unsupported opencode model/,
    );

    const firstCalls = parseLog(logFile);
    assert.equal(firstCalls.length, 1);
    assert.deepEqual(firstCalls[0].argv, ["models", "opencode"]);

    // Cached: repeated listings do not respawn the CLI.
    const cached = await listSupportedModels("opencode");
    assert.equal(cached.source, "live");
    assert.equal(parseLog(logFile).length, 1);

    // Force refresh bypasses the cache and respawns once.
    const refreshed = await listSupportedModels("opencode", { forceRefresh: true });
    assert.equal(refreshed.source, "live");
    assert.equal(parseLog(logFile).length, 2);
  });

  it("uses the shared cache environment for live model listing", async () => {
    const logFile = nextLogFile("cache-env");
    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_MODELS_SCENARIO = "ok";
    process.env.OPENCODE_MOCK_MODELS_LOG = logFile;
    const savedCacheHome = process.env.XDG_CACHE_HOME;
    process.env.XDG_CACHE_HOME = "/shared/opencode-cache";
    try {
      const models = await listOpenCodeModelsLive();
      assert.ok(models.length > 0);
      const calls = parseLog(logFile);
      assert.equal(calls.length, 1);
      assert.equal(calls[0].env?.XDG_CACHE_HOME, "/shared/opencode-cache");
    } finally {
      if (savedCacheHome === undefined) delete process.env.XDG_CACHE_HOME;
      else process.env.XDG_CACHE_HOME = savedCacheHome;
    }
  });

  it("dedupes concurrent in-flight model listings", async () => {
    const logFile = nextLogFile("inflight");
    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_MODELS_SCENARIO = "ok";
    process.env.OPENCODE_MOCK_MODELS_LOG = logFile;
    process.env.OPENCODE_MOCK_MODELS_DELAY_MS = "120";

    const [first, second] = await Promise.all([
      listSupportedModels("opencode"),
      listSupportedModels("opencode"),
    ]);
    assert.equal(first.source, "live");
    assert.equal(second.source, "live");
    assert.deepEqual(first.models, second.models);
    assert.equal(parseLog(logFile).length, 1);
  });

  it("falls back to the updated static catalog on CLI failure, empty output, missing binary, or timeout", async () => {
    const staticIds = OPENCODE_MODELS.map((model) => model.id);
    assert.deepEqual(staticIds, [
      "opencode/big-pickle",
      "opencode/deepseek-v4.1-flash-free",
      "opencode/flint-v1.1-free",
      "opencode/hy4-flash-free",
      "opencode/iceman-free",
      "opencode/mimo-v2.6-flash-free",
      "opencode/muse-ember-1.1-free",
      "opencode/nemotron-3.5-lightning-free",
      "opencode/nemotron-3.5-super-vl-free",
    ]);
    for (const retired of [
      "opencode/beam-free",
      "opencode/flint-40b-free",
      "opencode/glm-5.3-flash-free",
      "opencode/inkling-2-small-free",
      "opencode/longcat-2.5-free",
    ]) {
      assert.equal(staticIds.includes(retired), false);
    }
    assert.equal(
      OPENCODE_MODELS.find((model) => model.id === "opencode/muse-ember-1.1-free")?.label,
      "Muse Ember 1.1 Free",
    );

    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_MODELS_SCENARIO = "nonzero";
    const failed = await listSupportedModels("opencode");
    assert.equal(failed.source, "static");
    assert.deepEqual(
      failed.models.map((model) => model.id),
      staticIds,
    );
    assert.equal(
      await assertSupportedModel("opencode/muse-ember-1.1-free", "opencode"),
      "opencode/muse-ember-1.1-free",
    );
    await assert.rejects(
      () => assertSupportedModel("opencode/beam-free", "opencode"),
      /Unsupported opencode model/,
    );

    clearModelsCache();
    process.env.OPENCODE_MOCK_MODELS_SCENARIO = "empty";
    const empty = await listSupportedModels("opencode");
    assert.equal(empty.source, "static");
    assert.deepEqual(
      empty.models.map((model) => model.id),
      staticIds,
    );

    clearModelsCache();
    process.env.OPENCODE_BIN = join(tempRoot, "does-not-exist-opencode");
    const missing = await listSupportedModels("opencode");
    assert.equal(missing.source, "static");
    assert.deepEqual(
      missing.models.map((model) => model.id),
      staticIds,
    );

    clearModelsCache();
    process.env.OPENCODE_BIN = mockBin;
    process.env.OPENCODE_MOCK_MODELS_SCENARIO = "timeout";
    process.env.OPENCODE_MODELS_TIMEOUT_MS = "150";
    const started = Date.now();
    const timedOut = await listSupportedModels("opencode");
    assert.equal(timedOut.source, "static");
    assert.deepEqual(
      timedOut.models.map((model) => model.id),
      staticIds,
    );
    assert.ok(Date.now() - started < 3_000);
  });

  it("supports dependency injection for direct live listing", async () => {
    const models = await listOpenCodeModelsLive({
      binPath: mockBin,
      env: { ...process.env, OPENCODE_MOCK_MODELS_SCENARIO: "ok" },
      timeoutMs: 2_000,
    });
    assert.equal(models[0]?.id, "opencode/big-pickle");
    assert.equal(
      models.some((model) => model.id === "opencode/muse-ember-1.1-free"),
      true,
    );

    assert.deepEqual(
      await listOpenCodeModelsLive({
        env: { ...process.env },
        resolveBinary: () => null,
      }),
      [],
    );
  });
});
