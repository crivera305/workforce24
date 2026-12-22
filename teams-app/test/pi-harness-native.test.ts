import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer, type Server } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { piHarnessAdapter } from "../bot/lib/harness/pi-adapter.js";
import { preparePiSkillPaths } from "../bot/lib/harness/pi-skills.js";
import { checkToolPathAccess } from "../bot/lib/harness/sandbox.js";
import { teamPaths, teamRoot, withTeam } from "../bot/lib/paths.js";

function sseChunk(payload: unknown): string {
  return `data: ${JSON.stringify(payload)}\n\n`;
}

function chatChunk(delta: Record<string, unknown>, finishReason: string | null) {
  return {
    id: "chatcmpl-native-mock",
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

function messageText(message: { content?: unknown }): string {
  return textFromContent(message.content);
}

describe("Pi harness native session, skills, and streaming", () => {
  let server: Server;
  let baseUrl = "";
  let requests: Array<Array<{ role?: string; content?: unknown }>> = [];
  let offeredToolNames: string[] = [];

  before(async () => {
    server = createServer((req, res) => {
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
          tools?: Array<{ function?: { name?: string } }>;
        };
        const messages = body.messages || [];
        requests.push(messages);
        offeredToolNames = (body.tools || [])
          .map((tool) => tool?.function?.name)
          .filter((name): name is string => typeof name === "string");
        const lastUser = [...messages].reverse().find((message) => message.role === "user");
        const text = lastUser ? messageText(lastUser) : "unknown";
        const hasToolResult = messages.some((message) => message.role === "tool");
        res.writeHead(200, {
          "content-type": "text/event-stream",
          "cache-control": "no-cache",
          connection: "keep-alive",
        });
        if (text.startsWith("READ_SKILL:") && !hasToolResult) {
          res.write(
            sseChunk(
              chatChunk(
                {
                  role: "assistant",
                  tool_calls: [
                    {
                      index: 0,
                      id: "call_read_skill",
                      type: "function",
                      function: {
                        name: "read",
                        arguments: JSON.stringify({ path: text.slice("READ_SKILL:".length) }),
                      },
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
              usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
            }),
          );
        } else if (hasToolResult) {
          const toolText = messages
            .filter((message) => message.role === "tool")
            .map(messageText)
            .join("\n");
          res.write(
            sseChunk(chatChunk({ role: "assistant", content: `Read: ${toolText}` }, null)),
          );
          res.write(
            sseChunk({
              ...chatChunk({}, "stop"),
              usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
            }),
          );
        } else {
          res.write(sseChunk(chatChunk({ role: "assistant", content: "Reply " }, null)));
          res.write(sseChunk(chatChunk({ content: `to ${text}` }, null)));
          res.write(
            sseChunk({
              ...chatChunk({}, "stop"),
              usage: { prompt_tokens: 12, completion_tokens: 4, total_tokens: 16 },
            }),
          );
        }
        res.write("data: [DONE]\n\n");
        res.end();
      });
    });
    await new Promise<void>((resolve) => {
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("mock server did not bind");
    baseUrl = `http://127.0.0.1:${address.port}/v1`;
  });

  after(async () => {
    await new Promise<void>((resolve, reject) =>
      server.close((err) => (err ? reject(err) : resolve())),
    );
  });

  it("streams text deltas and resumes a persistent Pi session without duplicating history", async () => {
    requests = [];
    const workspace = mkdtempSync(join(tmpdir(), "pi-native-session-"));
    const sessionFile = join(workspace, "chats", "chat-1.pi.jsonl");
    try {
      const firstEvents: Array<{ type: string; delta?: string }> = [];
      const first = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "native-member",
        memberName: "Native Tester",
        systemPrompt: "You are testing native Pi sessions.",
        history: [
          { role: "user", content: "Earlier question" },
          { role: "assistant", content: "Earlier reply" },
        ],
        userMessage: "First question",
        workspaceDir: workspace,
        sessionFile,
        includeWorkspaceTools: false,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        onEvent: (event) => {
          firstEvents.push(event as { type: string; delta?: string });
        },
        tools: [],
      });

      assert.equal(first.reply, "Reply to First question");
      assert.equal(existsSync(sessionFile), true);
      assert.match(readFileSync(sessionFile, "utf8"), /First question/);
      const deltas = firstEvents
        .filter((event) => event.type === "text_delta")
        .map((event) => event.delta || "")
        .join("");
      assert.equal(deltas, first.reply);

      assert.equal(requests.length, 1);
      const firstTexts = requests[0].map(messageText);
      assert.equal(firstTexts.filter((text) => text.includes("Earlier question")).length, 1);
      assert.equal(firstTexts.filter((text) => text.includes("Earlier reply")).length, 1);
      assert.equal(firstTexts.filter((text) => text.includes("First question")).length, 1);

      const second = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "native-member",
        memberName: "Native Tester",
        systemPrompt: "You are testing native Pi sessions.",
        history: [
          { role: "user", content: "Earlier question" },
          { role: "assistant", content: "Earlier reply" },
          { role: "user", content: "First question" },
          { role: "assistant", content: first.reply },
        ],
        userMessage: "Second question",
        workspaceDir: workspace,
        sessionFile,
        includeWorkspaceTools: false,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        tools: [],
      });

      assert.equal(second.reply, "Reply to Second question");
      assert.equal(second.analytics.usage.total_tokens, 16);
      assert.equal(requests.length, 2);
      const secondUserTexts = requests[1]
        .filter((message) => message.role === "user")
        .map(messageText);
      const secondTexts = requests[1].map(messageText);
      assert.equal(secondUserTexts.filter((text) => text.includes("Earlier question")).length, 1);
      assert.equal(secondTexts.filter((text) => text.includes("Earlier reply")).length, 1);
      assert.equal(secondUserTexts.filter((text) => text.includes("First question")).length, 1);
      assert.equal(
        secondTexts.filter((text) => text.includes("Reply to First question")).length,
        1,
      );
      assert.equal(secondUserTexts.filter((text) => text.includes("Second question")).length, 1);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("loads explicit Pi skill directories into the system prompt", async () => {
    requests = [];
    const workspace = mkdtempSync(join(tmpdir(), "pi-native-skill-ws-"));
    const skillDir = mkdtempSync(join(tmpdir(), "pi-native-skill-"));
    try {
      writeFileSync(
        join(skillDir, "SKILL.md"),
        [
          "---",
          "name: alpha-guide",
          "description: Use for alpha requests.",
          "---",
          "",
          "# Alpha guide",
          "",
          "Follow the alpha procedure.",
          "",
        ].join("\n"),
      );
      const result = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "skill-member",
        memberName: "Skill Tester",
        systemPrompt: "You are testing Pi skills.",
        history: [],
        userMessage: "Use the alpha skill",
        workspaceDir: workspace,
        skillPaths: [skillDir],
        includeWorkspaceTools: true,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        tools: [],
      });

      assert.equal(result.reply, "Reply to Use the alpha skill");
      const systemTexts = requests[0]
        .filter((message) => message.role === "system")
        .map(messageText)
        .join("\n");
      assert.match(systemTexts, /alpha-guide/);
      assert.match(systemTexts, /Use for alpha requests\./);

      // The model can also read the skill body through Pi's read tool; the
      // workspace sandbox allows read-only access to explicit skill roots.
      const skillFile = join(skillDir, "SKILL.md");
      const readResult = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "skill-member",
        memberName: "Skill Tester",
        systemPrompt: "You are testing Pi skills.",
        history: [],
        userMessage: `READ_SKILL:${skillFile}`,
        workspaceDir: workspace,
        skillPaths: [skillDir],
        includeWorkspaceTools: true,
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        tools: [],
      });
      assert.match(readResult.reply, /Follow the alpha procedure\./);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(skillDir, { recursive: true, force: true });
    }
  });

  it("loads inline app Pi extensions and exposes their tools", async () => {
    requests = [];
    offeredToolNames = [];
    const workspace = mkdtempSync(join(tmpdir(), "pi-native-extension-ws-"));
    try {
      const result = await piHarnessAdapter.run({
        provider: "local",
        model: "mock-model",
        memberId: "extension-member",
        memberName: "Extension Tester",
        systemPrompt: "You are testing Pi extensions.",
        history: [],
        userMessage: "Hello extension",
        workspaceDir: workspace,
        includeWorkspaceTools: false,
        extensionFactories: [
          (pi: {
            registerTool: (tool: {
              name: string;
              label: string;
              description: string;
              parameters: Record<string, unknown>;
              execute: () => Promise<{ content: Array<{ type: string; text: string }> }>;
            }) => void;
          }) => {
            pi.registerTool({
              name: "ext_tool",
              label: "ext_tool",
              description: "Extension-provided tool.",
              parameters: { type: "object", properties: {} },
              execute: async () => ({ content: [{ type: "text", text: "ok" }] }),
            });
          },
        ],
        connection: { baseUrl, apiKey: "test-key" },
        timeoutMs: 20_000,
        tools: [],
      });

      assert.equal(result.reply, "Reply to Hello extension");
      assert.equal(offeredToolNames.includes("ext_tool"), true);
    } finally {
      rmSync(workspace, { recursive: true, force: true });
    }
  });

  it("allows read-only skill access outside the workspace but blocks writes", () => {
    const workspace = mkdtempSync(join(tmpdir(), "pi-sandbox-ws-"));
    const skillDir = mkdtempSync(join(tmpdir(), "pi-sandbox-skill-"));
    try {
      const skillFile = join(skillDir, "SKILL.md");
      assert.equal(
        checkToolPathAccess(workspace, "read", { path: skillFile })?.block,
        true,
      );
      assert.equal(
        checkToolPathAccess(workspace, "read", { path: skillFile }, { readOnlyPaths: [skillDir] }),
        undefined,
      );
      assert.equal(
        checkToolPathAccess(workspace, "write", { path: skillFile }, { readOnlyPaths: [skillDir] })
          ?.block,
        true,
      );
    } finally {
      rmSync(workspace, { recursive: true, force: true });
      rmSync(skillDir, { recursive: true, force: true });
    }
  });

  it("wraps instructions-only Team skills into Pi skill directories", () => {
    const teamId = `pi-skill-${Date.now()}`;
    const skillId = "zz-pi-wrapper-skill";
    try {
      withTeam(teamId, () => {
        const root = teamPaths().skillsRoot;
        const source = join(root, skillId);
        try {
          mkdirSync(source, { recursive: true });
          writeFileSync(
            join(source, "skill.yaml"),
            `id: ${skillId}\nname: Wrapper Skill\ndescription: Wrapper description.\n`,
          );
          writeFileSync(
            join(source, "instructions.md"),
            "# Wrapper Skill\n\nRead reference.md before answering.\n",
          );
          writeFileSync(join(source, "reference.md"), "# Reference\n\nDetails.\n");

          const prepared = preparePiSkillPaths([
            { id: skillId, name: "Wrapper Skill", description: "Wrapper description." },
          ]);
          try {
            assert.equal(prepared.paths.length, 1);
            const wrapperDir = prepared.paths[0];
            assert.notEqual(wrapperDir, source);
            const text = readFileSync(join(wrapperDir, "SKILL.md"), "utf8");
            assert.match(text, /name: "zz-pi-wrapper-skill"/);
            assert.match(text, /description: "Wrapper description\."/);
            assert.match(text, /Read reference\.md before answering\./);
            assert.equal(existsSync(join(wrapperDir, "reference.md")), true);
          } finally {
            prepared.cleanup();
          }
          assert.equal(existsSync(source), true);
        } finally {
          rmSync(source, { recursive: true, force: true });
        }
      });
    } finally {
      rmSync(join(teamRoot, teamId), { recursive: true, force: true });
    }
  });
});
