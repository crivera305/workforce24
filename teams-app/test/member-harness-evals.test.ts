import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { after, before, describe, it } from "node:test";
import { reloadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import { createChat, getChat, sendChatMessage } from "../bot/lib/member-chat.js";
import { piSessionPath } from "../bot/lib/member-chat-store.js";
import type { ChatStreamEvent } from "../bot/lib/member-chat-types.js";
import {
  runCursorReply,
  type CursorAgentLike,
  type CursorAgentRunLike,
  type CursorRuntimeDeps,
} from "../bot/lib/harness/cursor-adapter.js";
import { ensureMemberWorkspace, withTeam } from "../bot/lib/paths.js";
import { assignMemberApp, createMember } from "../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import {
  HARNESS_FIXTURE_APP_ID,
  HARNESS_FIXTURE_SECRET,
  installHarnessFixtureApp,
  removeHarnessFixtureApp,
  startScriptedLlmServer,
  type ScriptedLlmServer,
} from "./member-harness-fixture.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const ASSIGNED_MEMBER = "assigned-member";
const DENIED_MEMBER = "denied-member";

function fixtureToolNames(names: string[]): string[] {
  return names.filter((name) => name.startsWith("fixture_")).sort();
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string") {
          return (part as { text: string }).text;
        }
        return "";
      })
      .join("");
  }
  return content === undefined || content === null ? "" : JSON.stringify(content);
}

describe("Member harness eval contract (Pi + Cursor runtime)", () => {
  let llm: ScriptedLlmServer;
  let teamId = "";
  let previousDockerRewrite: string | undefined;

  before(async () => {
    previousDockerRewrite = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
    installHarnessFixtureApp();
    await reloadCatalogAppPlugins();
    llm = await startScriptedLlmServer();
    teamId = createMaterializedTempTeam("member-harness-evals");
    await withTeam(teamId, async () => {
      updateTeam({
        settings: {
          enabled_providers: ["deepseek"],
          default_provider: "deepseek",
          provider_priority: ["deepseek"],
          enabled_apps: [HARNESS_FIXTURE_APP_ID],
          deepseek: { base_url: `${llm.origin}/v1` },
          providers: {
            deepseek: { api_enabled: true, harness_enabled: true, harness: "pi" },
          },
        },
      });
      updateTeamSecrets({
        DEEPSEEK_API_KEY: "sk-member-harness-eval",
        HARNESS_FIXTURE_TOKEN: HARNESS_FIXTURE_SECRET,
      });
      await createMember({
        id: ASSIGNED_MEMBER,
        name: "Assigned Member",
        description: "Member with only the fixture echo permission.",
        provider: "deepseek",
        model: "deepseek-flash",
        apps: [],
      });
      assignMemberApp(ASSIGNED_MEMBER, HARNESS_FIXTURE_APP_ID, { tools: ["fixture.echo"] });
      await createMember({
        id: DENIED_MEMBER,
        name: "Denied Member",
        description: "Member assigned the app without any tool permissions.",
        provider: "deepseek",
        model: "deepseek-flash",
        apps: [],
      });
      assignMemberApp(DENIED_MEMBER, HARNESS_FIXTURE_APP_ID, { tools: [] });
    });
  });

  after(async () => {
    await llm?.close();
    removeTempTeam(teamId);
    removeHarnessFixtureApp();
    await reloadCatalogAppPlugins();
    if (previousDockerRewrite === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
    else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = previousDockerRewrite;
  });

  it("executes an allowed app tool through Pi, streams events, and resumes its session file", async () => {
    await withTeam(teamId, async () => {
      llm.reset();
      const chat = createChat(ASSIGNED_MEMBER);
      const events: ChatStreamEvent[] = [];
      const updated = await sendChatMessage(
        ASSIGNED_MEMBER,
        chat.id,
        "CALL_ECHO",
        { skipHostShortcuts: true, onEvent: (event) => events.push(event) },
      );

      assert.equal(llm.requests.length, 2);
      assert.deepEqual(fixtureToolNames(llm.requests[0].offeredTools), [
        "fixture_echo",
        "fixture_secret",
      ]);

      const assistant = updated.messages[updated.messages.length - 1];
      assert.equal(assistant.role, "assistant");
      assert.equal(assistant.content, "Echo complete.");
      assert.equal(assistant.tool_calls?.length, 1);
      assert.equal(assistant.tool_calls?.[0].name, "fixture_echo");
      assert.equal(assistant.tool_calls?.[0].status, "completed");
      assert.equal(assistant.tool_calls?.[0].ok, true);
      assert.match(JSON.stringify(assistant.tool_calls?.[0].output), /alpha/);
      assert.equal(assistant.analytics?.provider, "deepseek");
      assert.ok((assistant.analytics?.usage.total_tokens ?? 0) > 0);

      assert.ok(events.some((event) => event.type === "status" && event.status === "thinking"));
      const deltas = events
        .filter((event): event is Extract<ChatStreamEvent, { type: "text_delta" }> => event.type === "text_delta")
        .map((event) => event.delta)
        .join("");
      assert.equal(deltas, "Echo complete.");
      const toolEvents = events.filter(
        (event): event is Extract<ChatStreamEvent, { type: "tool_call" }> => event.type === "tool_call",
      );
      assert.ok(toolEvents.some((event) => event.tool_call.status === "running"));
      assert.ok(toolEvents.some((event) => event.tool_call.status === "completed"));

      const sessionPath = piSessionPath(ASSIGNED_MEMBER, chat.id);
      assert.equal(existsSync(sessionPath), true);
      const sessionRaw = readFileSync(sessionPath, "utf8");
      assert.match(sessionRaw, /CALL_ECHO/);
      assert.equal(sessionRaw.includes(HARNESS_FIXTURE_SECRET), false);

      llm.reset();
      const secondEvents: ChatStreamEvent[] = [];
      const resumed = await sendChatMessage(
        ASSIGNED_MEMBER,
        chat.id,
        "SECOND_TURN",
        { skipHostShortcuts: true, onEvent: (event) => secondEvents.push(event) },
      );
      assert.equal(llm.requests.length, 1);
      const secondTurnMessages = llm.requests[0].messages;
      const echoUserTurns = secondTurnMessages.filter(
        (message) => message.role === "user" && textOf(message.content).includes("CALL_ECHO"),
      );
      const secondUserTurns = secondTurnMessages.filter(
        (message) => message.role === "user" && textOf(message.content).includes("SECOND_TURN"),
      );
      const priorAssistantReplies = secondTurnMessages.filter(
        (message) =>
          message.role === "assistant" && textOf(message.content).includes("Echo complete."),
      );
      assert.equal(echoUserTurns.length, 1, "resumed Pi session must not duplicate seeded history");
      assert.equal(secondUserTurns.length, 1);
      assert.equal(priorAssistantReplies.length, 1);
      assert.equal(resumed.messages.length, 4);
      assert.equal(resumed.messages[1].content, "Echo complete.");
      assert.equal(resumed.messages[3].content, "Second turn reply");
      assert.match(readFileSync(sessionPath, "utf8"), /SECOND_TURN/);
      assert.equal(
        secondEvents
          .filter((event): event is Extract<ChatStreamEvent, { type: "text_delta" }> => event.type === "text_delta")
          .map((event) => event.delta)
          .join(""),
        "Second turn reply",
      );
    });
  });

  it("rejects unassigned or ungranted tools and redacts runtime secrets from model input and transcript", async () => {
    await withTeam(teamId, async () => {
      const assignedChat = createChat(ASSIGNED_MEMBER);
      llm.reset();
      const writeAttempt = await sendChatMessage(
        ASSIGNED_MEMBER,
        assignedChat.id,
        "CALL_WRITE",
        { skipHostShortcuts: true },
      );
      assert.deepEqual(fixtureToolNames(llm.requests[0].offeredTools), [
        "fixture_echo",
        "fixture_secret",
      ]);
      const writeReply = writeAttempt.messages[writeAttempt.messages.length - 1];
      assert.equal(writeReply.content, "Requested tool is unavailable.");
      assert.equal(writeReply.tool_calls, undefined);

      const deniedChat = createChat(DENIED_MEMBER);
      llm.reset();
      const deniedAttempt = await sendChatMessage(
        DENIED_MEMBER,
        deniedChat.id,
        "CALL_SECRET",
        { skipHostShortcuts: true },
      );
      assert.deepEqual(fixtureToolNames(llm.requests[0].offeredTools), []);
      const deniedReply = deniedAttempt.messages[deniedAttempt.messages.length - 1];
      assert.equal(deniedReply.content, "Requested tool is unavailable.");
      assert.equal(deniedReply.tool_calls, undefined);

      const secretChat = createChat(ASSIGNED_MEMBER);
      llm.reset();
      const secretAttempt = await sendChatMessage(
        ASSIGNED_MEMBER,
        secretChat.id,
        "CALL_SECRET",
        { skipHostShortcuts: true },
      );
      const secretReply = secretAttempt.messages[secretAttempt.messages.length - 1];
      assert.equal(secretReply.role, "assistant");
      assert.equal(secretReply.tool_calls?.length, 1);
      assert.equal(secretReply.tool_calls?.[0].name, "fixture_secret");
      assert.equal(secretReply.tool_calls?.[0].status, "error");
      assert.equal(secretReply.tool_calls?.[0].ok, false);
      assert.match(JSON.stringify(secretReply.tool_calls), /\[REDACTED\]/);
      assert.match(secretReply.content, /\[REDACTED\]/);
      assert.equal(JSON.stringify(secretReply).includes(HARNESS_FIXTURE_SECRET), false);
      assert.equal(
        llm.requests.some((request) => request.rawBody.includes(HARNESS_FIXTURE_SECRET)),
        false,
      );
      assert.equal(
        JSON.stringify(getChat(ASSIGNED_MEMBER, secretChat.id)).includes(HARNESS_FIXTURE_SECRET),
        false,
      );
    });
  });

  it("keeps Cursor Agent runtime tool, permission, event, and redaction behavior in parity with Pi", async () => {
    await withTeam(teamId, async () => {
      const seenCustomTools: string[] = [];
      let capturedSecretToolResult: unknown = null;
      const fakeAgent: CursorAgentLike = {
        agentId: "cursor-eval-agent",
        send: async (prompt, options) => {
          const local = (options as {
            local?: {
              customTools?: Record<
                string,
                {
                  execute: (
                    args: Record<string, unknown>,
                    ctx: { toolCallId?: string },
                  ) => Promise<unknown>;
                }
              >;
            };
          })?.local;
          const customTools = local?.customTools ?? {};
          seenCustomTools.splice(
            0,
            seenCustomTools.length,
            ...Object.keys(customTools).sort(),
          );
          const promptText = typeof prompt === "string" ? prompt : prompt.text;
          if (promptText.includes("CALL_ECHO")) {
            await customTools.fixture_echo.execute(
              { text: "alpha" },
              { toolCallId: "cursor-call-echo" },
            );
          }
          if (promptText.includes("CALL_SECRET")) {
            capturedSecretToolResult = await customTools.fixture_secret.execute(
              {},
              { toolCallId: "cursor-call-secret" },
            );
          }
          const run: CursorAgentRunLike = {
            id: "run-eval-1",
            supports: (capability) => capability === "stream",
            stream: async function* () {
              // The injected fake tool invocations already emitted the tool_call events.
            },
            wait: async () => ({
              status: "finished",
              result: "Cursor done.",
              usage: {
                inputTokens: 20,
                outputTokens: 6,
                cacheReadTokens: 0,
                cacheWriteTokens: 0,
                totalTokens: 26,
              },
            }),
            usage: {
              inputTokens: 20,
              outputTokens: 6,
              cacheReadTokens: 0,
              cacheWriteTokens: 0,
              totalTokens: 26,
            },
          };
          return run;
        },
        getUsage: async () => ({ cost: null, runs: [{ runId: "run-eval-1", cost: null }] }),
        close: () => {},
      };
      const createAgent = async () => fakeAgent;
      const deps: CursorRuntimeDeps = {
        apiKey: "cursor-eval-key",
        createAgent,
        resumeAgent: createAgent,
      };

      const cursorWorkspace = ensureMemberWorkspace(ASSIGNED_MEMBER);
      const cursorEchoEvents: ChatStreamEvent[] = [];
      const cursorEcho = await runCursorReply({
        memberId: ASSIGNED_MEMBER,
        userMessage: "CALL_ECHO",
        contextText: "Eval context",
        history: [],
        workspaceDir: cursorWorkspace,
        model: "auto",
        memberName: "Assigned Member",
        onEvent: (event) => cursorEchoEvents.push(event),
        deps,
      });
      const cursorCustomToolNames = [...seenCustomTools];
      assert.deepEqual(cursorCustomToolNames, [
        "fixture_echo",
        "fixture_secret",
        "knowledge_base_list",
        "knowledge_base_read",
        "knowledge_base_search",
        "memory_delete",
        "memory_list",
        "memory_read",
        "memory_save",
        "memory_search",
      ]);
      assert.equal(cursorEcho.reply, "Cursor done.");
      assert.equal(cursorEcho.toolCalls.length, 1);
      assert.equal(cursorEcho.toolCalls[0].name, "fixture_echo");
      assert.equal(cursorEcho.toolCalls[0].status, "completed");
      assert.equal(cursorEcho.toolCalls[0].ok, true);
      assert.match(JSON.stringify(cursorEcho.toolCalls[0].output), /alpha/);
      assert.ok(
        cursorEchoEvents.some(
          (event) => event.type === "tool_call" && event.tool_call.status === "running",
        ),
      );
      assert.ok(
        cursorEchoEvents.some(
          (event) => event.type === "tool_call" && event.tool_call.status === "completed",
        ),
      );

      const cursorSecretEvents: ChatStreamEvent[] = [];
      const cursorSecret = await runCursorReply({
        memberId: ASSIGNED_MEMBER,
        userMessage: "CALL_SECRET",
        contextText: "Eval context",
        history: [],
        workspaceDir: cursorWorkspace,
        model: "auto",
        memberName: "Assigned Member",
        onEvent: (event) => cursorSecretEvents.push(event),
        deps,
      });
      assert.equal(cursorSecret.toolCalls.length, 1);
      assert.equal(cursorSecret.toolCalls[0].name, "fixture_secret");
      assert.equal(cursorSecret.toolCalls[0].status, "error");
      assert.equal(cursorSecret.toolCalls[0].ok, false);
      assert.match(JSON.stringify(cursorSecret.toolCalls), /\[REDACTED\]/);
      assert.equal(JSON.stringify(cursorSecret).includes(HARNESS_FIXTURE_SECRET), false);
      assert.equal(
        JSON.stringify(capturedSecretToolResult).includes(HARNESS_FIXTURE_SECRET),
        false,
      );
      assert.equal((capturedSecretToolResult as { isError?: boolean })?.isError, true);
      assert.match(JSON.stringify(capturedSecretToolResult), /\[REDACTED\]/);
      assert.ok(
        cursorSecretEvents.some(
          (event) => event.type === "tool_call" && event.tool_call.status === "running",
        ),
      );
      assert.ok(
        cursorSecretEvents.some(
          (event) => event.type === "tool_call" && event.tool_call.status === "error",
        ),
      );

      // Run the same scenarios through the Pi-backed member chat and compare normalized contracts.
      llm.reset();
      const piEchoChat = createChat(ASSIGNED_MEMBER);
      await sendChatMessage(ASSIGNED_MEMBER, piEchoChat.id, "CALL_ECHO", {
        skipHostShortcuts: true,
      });
      const piEcho = getChat(ASSIGNED_MEMBER, piEchoChat.id);
      const piEchoCall = piEcho.messages[piEcho.messages.length - 1].tool_calls?.[0];
      assert.deepEqual(
        fixtureToolNames(llm.requests[0].offeredTools),
        cursorCustomToolNames.filter((name) => name.startsWith("fixture_")),
      );

      const piSecretChat = createChat(ASSIGNED_MEMBER);
      llm.reset();
      await sendChatMessage(ASSIGNED_MEMBER, piSecretChat.id, "CALL_SECRET", {
        skipHostShortcuts: true,
      });
      const piSecret = getChat(ASSIGNED_MEMBER, piSecretChat.id);
      const piSecretCall = piSecret.messages[piSecret.messages.length - 1].tool_calls?.[0];

      const normalize = (
        call:
          | { name: string; status?: string; ok: boolean; output?: unknown }
          | undefined,
        marker: string,
      ) => ({
        name: call?.name,
        status: call?.status,
        ok: call?.ok,
        hasMarker: JSON.stringify(call?.output).includes(marker),
        leaked: JSON.stringify(call).includes(HARNESS_FIXTURE_SECRET),
      });
      assert.deepEqual(
        normalize(cursorEcho.toolCalls[0], "alpha"),
        normalize(piEchoCall, "alpha"),
      );
      assert.deepEqual(
        normalize(cursorSecret.toolCalls[0], "[REDACTED]"),
        normalize(piSecretCall, "[REDACTED]"),
      );
    });
  });
});
