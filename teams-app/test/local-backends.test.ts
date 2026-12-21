import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  isSplashModelId,
  KNOWN_SPLASH_MODEL_IDS,
  pickLoadedModelId,
  resolveLocalBackend,
  rewriteLoopbackForDocker,
} from "../bot/lib/local-backends.js";

describe("local backends", () => {
  it("detects Splash model ids", () => {
    assert.equal(isSplashModelId(KNOWN_SPLASH_MODEL_IDS[0]), true);
    assert.equal(isSplashModelId("qwen3.5-2b"), false);
  });

  it("resolves backend from model when member pin unset", () => {
    assert.equal(
      resolveLocalBackend({ model: "incoai/Qwen3.6-35B-A3B-Splash" }),
      "splash",
    );
    assert.equal(resolveLocalBackend({ model: "qwen3.5-2b" }), "lmstudio");
  });

  it("member pin overrides model inference", () => {
    assert.equal(
      resolveLocalBackend({
        model: "qwen3.5-2b",
        local_backend: "splash",
      }),
      "splash",
    );
  });

  it("maps Splash Qwen3.6 to a loaded LM Studio GGUF when Splash is down", () => {
    assert.equal(
      pickLoadedModelId("incoai/Qwen3.6-35B-A3B-Splash", [
        "qwen3.5-2b",
        "qwen/qwen3.6-35b-a3b",
      ]),
      "qwen/qwen3.6-35b-a3b",
    );
  });

  it("prefers an exact Splash model id when the server lists it", () => {
    assert.equal(
      pickLoadedModelId("incoai/Qwen3.6-35B-A3B-Splash", [
        "incoai/Qwen3.6-35B-A3B-Splash",
        "qwen/qwen3.6-35b-a3b",
      ]),
      "incoai/Qwen3.6-35B-A3B-Splash",
    );
  });

  it("maps Splash catalog …-4bit id to the LM Studio non-4bit twin", () => {
    assert.equal(
      pickLoadedModelId("mlx-community/Qwen3.6-35B-A3B-4bit", [
        "qwen3.5-2b",
        "mlx-community/qwen3.6-35b-a3b",
        "unsloth/qwen3.6-35b-a3b",
      ]),
      "mlx-community/qwen3.6-35b-a3b",
    );
  });

  it("prefers an alias the server already has loaded over an unloaded catalog id", () => {
    assert.equal(
      pickLoadedModelId(
        "mlx-community/Qwen3.6-35B-A3B-4bit",
        [
          "qwen3.5-2b",
          "mlx-community/qwen3.6-35b-a3b",
          "qwen/qwen3.6-35b-a3b",
          "unsloth/qwen3.6-35b-a3b",
        ],
        ["qwen/qwen3.6-35b-a3b", "unsloth/qwen3.6-35b-a3b"],
      ),
      "qwen/qwen3.6-35b-a3b",
    );
  });

  it("keeps the catalog match when no alias is reported as loaded", () => {
    assert.equal(
      pickLoadedModelId(
        "mlx-community/Qwen3.6-35B-A3B-4bit",
        ["mlx-community/qwen3.6-35b-a3b", "qwen/qwen3.6-35b-a3b"],
        [],
      ),
      "mlx-community/qwen3.6-35b-a3b",
    );
  });

  it("rewrites loopback local URLs to host.docker.internal only when enabled for Docker", () => {
    const prev = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    try {
      delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
      assert.equal(
        rewriteLoopbackForDocker("http://127.0.0.1:11434/v1"),
        "http://127.0.0.1:11434/v1",
      );

      process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "1";
      assert.equal(
        rewriteLoopbackForDocker("http://127.0.0.1:11434/v1"),
        "http://host.docker.internal:11434/v1",
      );
      assert.equal(
        rewriteLoopbackForDocker("http://localhost:8000/v1"),
        "http://host.docker.internal:8000/v1",
      );
      assert.equal(
        rewriteLoopbackForDocker("https://api.openai.com/v1"),
        "https://api.openai.com/v1",
      );
    } finally {
      if (prev === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
      else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = prev;
    }
  });
});