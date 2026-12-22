import assert from "node:assert/strict";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  buildBwrapArgs,
  buildSandboxExecProfile,
  createConfinedBashOperations,
  resolveShellSandboxConfig,
  sanitizedShellEnv,
} from "../bot/lib/harness/confined-tools.js";
import { piHarnessAdapter } from "../bot/lib/harness/pi-adapter.js";
import { checkBashCommand, checkToolPathAccess } from "../bot/lib/harness/sandbox.js";

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chatChunk(delta: Record<string, unknown>, finishReason: string | null) {
  return {
    id: "chatcmpl-sandbox-mock",
    object: "chat.completion.chunk",
    created: 1700000000,
    model: "mock-model",
    choices: [{ index: 0, delta, finish_reason: finishReason }],
  };
}

function textFromContent(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((block) =>
        block && typeof block === "object" && typeof (block as { text?: unknown }).text === "string"
          ? (block as { text: string }).text
          : "",
      )
      .join("\n");
  }
  return "";
}

async function runShell(workspace: string, command: string, env: NodeJS.ProcessEnv) {
  const operations = createConfinedBashOperations(workspace, {
    env: { ...env, PATH: process.env.PATH },
  });
  let output = "";
  const result = await operations.exec(command, workspace, {
    onData: (chunk) => {
      output += chunk.toString("utf8");
    },
    timeout: 15_000,
  });
  return { output, exitCode: result.exitCode ?? 1 };
}

describe("member workspace sandbox boundary", () => {
  it("blocks symlink escapes for file tools while allowing real workspace paths", () => {
    const root = mkdtempSync(join(tmpdir(), "sandbox-boundary-"));
    const workspace = join(root, "workspace");
    const sibling = join(root, "sibling");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(sibling, "secret.txt"), "outside-secret");
    writeFileSync(join(workspace, "note.txt"), "inside");
    symlinkSync(sibling, join(workspace, "escape-dir"));
    symlinkSync(join(sibling, "secret.txt"), join(workspace, "escape-file.txt"));
    try {
      assert.equal(checkToolPathAccess(workspace, "read", { path: "note.txt" }), undefined);
      assert.equal(
        checkToolPathAccess(workspace, "write", { path: "nested/new.txt" }),
        undefined,
      );
      for (const path of ["escape-dir/secret.txt", "escape-file.txt", "../sibling/secret.txt"]) {
        assert.equal(
          checkToolPathAccess(workspace, "read", { path })?.block,
          true,
          `read ${path} must be blocked`,
        );
      }
      assert.equal(
        checkToolPathAccess(workspace, "write", { path: "escape-dir/new.txt" })?.block,
        true,
      );
      assert.equal(
        checkToolPathAccess(workspace, "edit", { path: "escape-file.txt" })?.block,
        true,
      );
      // Read-only skill roots allow reading (including wrapper symlinks) but never writes.
      const skillSource = join(root, "skill-source");
      const wrapper = join(root, "skill-wrapper");
      mkdirSync(skillSource, { recursive: true });
      mkdirSync(wrapper, { recursive: true });
      writeFileSync(join(skillSource, "SKILL.md"), "# skill");
      symlinkSync(join(skillSource, "SKILL.md"), join(wrapper, "SKILL.md"));
      assert.equal(
        checkToolPathAccess(
          workspace,
          "read",
          { path: join(wrapper, "SKILL.md") },
          { readOnlyPaths: [wrapper, skillSource] },
        ),
        undefined,
      );
      assert.equal(
        checkToolPathAccess(
          workspace,
          "write",
          { path: join(skillSource, "SKILL.md") },
          { readOnlyPaths: [wrapper, skillSource] },
        )?.block,
        true,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("keeps the lexical bash check as defense in depth", () => {
    const workspace = mkdtempSync(join(tmpdir(), "sandbox-bash-check-"));
    try {
      assert.equal(checkBashCommand(workspace, "ls -la && cat notes.txt"), undefined);
      assert.equal(checkBashCommand(workspace, "cat /etc/passwd")?.block, true);
      assert.equal(checkBashCommand(workspace, "cat ~/.ssh/id_rsa")?.block, true);
      assert.equal(checkBashCommand(workspace, "cd ../other-member && ls")?.block, true);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("detects sandbox backends, modes, and strips secrets from the shell environment", () => {
    const root = mkdtempSync(join(tmpdir(), "sandbox-config-"));
    const workspace = join(root, "workspace");
    const binDir = join(root, "bin");
    mkdirSync(workspace, { recursive: true });
    mkdirSync(binDir, { recursive: true });
    const fakeBwrap = join(binDir, "bwrap");
    writeFileSync(fakeBwrap, "#!/bin/sh\nexit 0\n");
    chmodSync(fakeBwrap, 0o755);
    const emptyDir = join(root, "empty-bin");
    mkdirSync(emptyDir, { recursive: true });
    try {
      assert.deepEqual(resolveShellSandboxConfig({ PATH: emptyDir }, "linux"), {
        mode: "auto",
        backend: "none",
      });
      assert.equal(
        resolveShellSandboxConfig({ PATH: emptyDir, TEAMS_MEMBER_SANDBOX: "off" }, "linux").mode,
        "off",
      );
      assert.equal(
        resolveShellSandboxConfig({ PATH: emptyDir, TEAMS_MEMBER_SANDBOX: "unsafe" }, "linux").mode,
        "unsafe",
      );
      const detected = resolveShellSandboxConfig({ PATH: binDir }, "linux");
      assert.equal(detected.backend, "bwrap");
      assert.equal(detected.executable, fakeBwrap);

      const env = sanitizedShellEnv(workspace, {
        PATH: "/usr/bin",
        TEAMS_SECRETS_KEY: "super-secret-key",
        TEAMS_STATE_ROOT: "/state",
        OPENAI_API_KEY: "sk-secret",
        CURSOR_API_KEY: "cursor-secret",
        HOME: "/root",
        LANG: "en_US.UTF-8",
      });
      assert.equal(env.HOME, workspace);
      assert.equal(env.TMPDIR, "/tmp");
      assert.equal(env.PATH, "/usr/bin");
      assert.equal(JSON.stringify(env).includes("super-secret-key"), false);
      assert.equal(JSON.stringify(env).includes("sk-secret"), false);
      assert.equal(env.TEAMS_SECRETS_KEY, undefined);
      assert.equal(env.TEAMS_STATE_ROOT, undefined);

      const bwrapArgs = buildBwrapArgs({
        workspaceDir: workspace,
        readOnlyRoots: [binDir],
        command: "echo ok",
        env: { PATH: "/usr/bin", HOME: workspace },
      });
      const joined = bwrapArgs.join(" ");
      assert.match(joined, /--unshare-user/);
      assert.match(joined, /--unshare-pid/);
      assert.match(joined, /--clearenv/);
      assert.match(joined, /--bind .*workspace .*workspace/);
      assert.match(joined, /--ro-bind .*bin .*bin/);
      assert.equal(bwrapArgs.includes("/state"), false);
      assert.equal(bwrapArgs.includes("/app"), false);
      assert.equal(joined.includes("TEAMS_SECRETS_KEY"), false);

      const profile = buildSandboxExecProfile(workspace, [binDir]);
      assert.match(profile, /\(deny default\)/);
      assert.match(profile, /\(deny file-read\* /);
      assert.match(profile, /\(allow file-read\* .*workspace/);
      assert.match(profile, /\(allow file-write\* .*workspace/);
      assert.equal(profile.includes(`(subpath "${binDir}")`), true);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("runs confined shell commands only inside the workspace with a clean environment", async () => {
    const config = resolveShellSandboxConfig(process.env, process.platform);
    if (config.mode !== "auto" || config.backend === "none") {
      // Fail closed: without an OS sandbox backend, confined shell refuses to run.
      const root = mkdtempSync(join(tmpdir(), "sandbox-none-"));
      try {
        const shell = createConfinedBashOperations(root, {
          env: { PATH: "" },
          platform: process.platform,
        });
        await assert.rejects(
          () => shell.exec("echo should-not-run", root, { onData: () => {} }),
          /sandbox|disabled|not available|refus/i,
        );
      } finally {
        rmSync(root, { recursive: true, force: true });
      }
      return;
    }
    const root = mkdtempSync(join(tmpdir(), "sandbox-exec-"));
    const workspace = join(root, "workspace");
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(root, "outside-marker.txt"), "OUTSIDE_MARKER_VALUE");
    try {
      const inside = await runShell(
        workspace,
        'echo made > made.txt && cat made.txt && echo "home=$HOME" && echo "secret=${TEAMS_SECRETS_KEY:-unset}"',
        { TEAMS_SECRETS_KEY: "LEAKED_SECRET_VALUE", OPENAI_API_KEY: "sk-leaked" },
      );
      assert.equal(inside.exitCode, 0);
      assert.match(inside.output, /made/);
      assert.match(
        inside.output,
        new RegExp(`home=${workspace.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`),
      );
      assert.equal(inside.output.includes("LEAKED_SECRET_VALUE"), false);
      assert.equal(inside.output.includes("sk-leaked"), false);

      // Bypass the lexical token check: resolve the parent at runtime and read a
      // sibling marker. Only the OS sandbox prevents this.
      const outside = await runShell(
        workspace,
        'p=$(dirname "$PWD"); cat "$p/outside-marker.txt"',
        {},
      );
      assert.notEqual(outside.exitCode, 0);
      assert.equal(outside.output.includes("OUTSIDE_MARKER_VALUE"), false);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("blocks out-of-workspace bash and read calls through Pi end to end", async () => {
    let outsideMarkerPath = "";
    const server: Server = createServer((req, res) => {
      if (req.method !== "POST" || !req.url?.endsWith("/chat/completions")) {
        res.writeHead(404).end();
        return;
      }
      let raw = "";
      req.on("data", (chunk) => {
        raw += chunk;
      });
      req.on("end", () => {
        const body = JSON.parse(raw) as {
          messages?: Array<{ role?: string; content?: unknown }>;
        };
        const messages = body.messages || [];
        const lastUser = [...messages].reverse().find((m) => m.role === "user");
        const text = lastUser ? textFromContent(lastUser.content) : "";
        const hasToolResult = messages.some((m) => m.role === "tool");
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        if (!hasToolResult) {
          const command = 'p=$(dirname "$PWD"); cat "$p/outside-marker.txt"';
          const toolCall =
            text === "READ_OUTSIDE"
              ? {
                  name: "read",
                  arguments: JSON.stringify({ path: outsideMarkerPath }),
                }
              : {
                  name: "bash",
                  arguments: JSON.stringify({ command }),
                };
          res.write(
            sseChunk(
              chatChunk(
                {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_1",
                      type: "function",
                      function: toolCall,
                    },
                  ],
                },
                null,
              ),
            ),
          );
          res.write(
            sseChunk({
              ...chatChunk({}, "tool_calls"),
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
          );
        } else {
          const toolText = messages
            .filter((m) => m.role === "tool")
            .map((m) => textFromContent(m.content))
            .join("\n");
          res.write(sseChunk(chatChunk({ role: "assistant", content: `TOOL:${toolText}` }, null)));
          res.write(
            sseChunk({
              ...chatChunk({}, "stop"),
              usage: { prompt_tokens: 10, completion_tokens: 4, total_tokens: 14 },
            }),
          );
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", () => resolve()));
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    const baseUrl = `http://127.0.0.1:${address.port}/v1`;
    const root = mkdtempSync(join(tmpdir(), "sandbox-pi-"));
    const workspace = join(root, "workspace");
    mkdirSync(workspace, { recursive: true });
    writeFileSync(join(root, "outside-marker.txt"), "OUTSIDE_MARKER_VALUE");
    outsideMarkerPath = join(root, "outside-marker.txt");
    try {
      const config = resolveShellSandboxConfig(process.env, process.platform);
      const missingBackend = config.mode === "auto" && config.backend === "none";
      const bashRun = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "sandbox-member",
        memberName: "Sandbox Tester",
        systemPrompt: "Test sandbox.",
        history: [],
        userMessage: "BASH_OUTSIDE",
        workspaceDir: workspace,
        includeWorkspaceTools: true,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 30_000,
        tools: [],
      });
      assert.equal(bashRun.reply.includes("OUTSIDE_MARKER_VALUE"), false);
      if (missingBackend) {
        assert.match(String(bashRun.toolCalls[0]?.output ?? ""), /Member shell is disabled/);
      } else {
        // The shell ran inside the OS sandbox, so reading the sibling marker failed.
        assert.equal(bashRun.toolCalls[0]?.ok, false);
      }

      const readRun = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "sandbox-member",
        memberName: "Sandbox Tester",
        systemPrompt: "Test sandbox.",
        history: [],
        userMessage: "READ_OUTSIDE",
        workspaceDir: workspace,
        includeWorkspaceTools: true,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 30_000,
        tools: [],
      });
      assert.equal(readRun.reply.includes("OUTSIDE_MARKER_VALUE"), false);
      assert.equal(readRun.toolCalls[0].ok, false);
    } finally {
      await new Promise<void>((resolve, reject) =>
        server.close((err) => (err ? reject(err) : resolve())),
      );
      rmSync(root, { recursive: true, force: true });
    }
  });
});
