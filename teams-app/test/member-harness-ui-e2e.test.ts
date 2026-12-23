import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import { reloadCatalogAppPlugins } from "../bot/lib/app-registry.js";
import {
  HARNESS_FIXTURE_APP_ID,
  HARNESS_FIXTURE_SECRET,
  installHarnessFixtureApp,
  removeHarnessFixtureApp,
  startScriptedLlmServer,
  type ScriptedLlmServer,
} from "./member-harness-fixture.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";
import { loginUi, startUiServer, waitForHealthy, type SpawnedServer } from "./ui-server-support.js";

type ChatSseEvent =
  | { type: "tool_call"; tool_call: { name?: string; status?: string; ok?: boolean; output?: unknown } }
  | { type: "text_delta"; delta: string }
  | { type: "status"; status?: string }
  | { type: "done"; payload: { chat?: { id?: string; messages?: Array<Record<string, unknown>> } } }
  | { type: "error"; message: string };

const parserUrl = new URL("../ui/public/client-modules/chat-sse.js", import.meta.url).href;
const { createChatSseParser } = (await import(parserUrl)) as {
  createChatSseParser: () => {
    push(chunk: string): ChatSseEvent[];
    finish(): ChatSseEvent[];
  };
};

type StreamResult = { raw: string; events: ChatSseEvent[] };

let sessionCookie = "";

async function requestJson<T>(
  baseUrl: string,
  path: string,
  init?: RequestInit,
): Promise<T> {
  const res = await fetch(`${baseUrl}${path}`, {
    ...init,
    headers: {
      "content-type": "application/json",
      cookie: sessionCookie,
      ...(init?.headers ?? {}),
    },
  });
  const text = await res.text();
  assert.equal(res.ok, true, `${init?.method ?? "GET"} ${path} failed (${res.status}): ${text}`);
  return JSON.parse(text) as T;
}

async function postStream(baseUrl: string, path: string, message: string): Promise<StreamResult> {
  const res = await fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "text/event-stream",
      cookie: sessionCookie,
    },
    body: JSON.stringify({ message }),
  });
  assert.equal(res.status, 200, `stream ${path} failed (${res.status})`);
  assert.match(String(res.headers.get("content-type") || ""), /text\/event-stream/);
  assert.ok(res.body, "SSE response body is missing");
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  const parser = createChatSseParser();
  const events: ChatSseEvent[] = [];
  let raw = "";
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    const chunk = decoder.decode(value, { stream: true });
    raw += chunk;
    events.push(...parser.push(chunk));
  }
  const tail = decoder.decode();
  raw += tail;
  events.push(...parser.push(tail));
  events.push(...parser.finish());
  return { raw, events };
}

function toolEvents(events: ChatSseEvent[], name: string) {
  return events.filter(
    (event): event is Extract<ChatSseEvent, { type: "tool_call" }> =>
      event.type === "tool_call" && event.tool_call.name === name,
  );
}

describe("Member harness SSE e2e (real UI server + browser parser)", () => {
  let llm: ScriptedLlmServer;
  let server: SpawnedServer;
  let stateRoot = "";
  let teamId = "";

  before(async () => {
    installHarnessFixtureApp();
    await reloadCatalogAppPlugins();
    llm = await startScriptedLlmServer();
    stateRoot = mkdtempSync(join(tmpdir(), "teams-member-harness-e2e-"));
    teamId = createMaterializedTempTeam("member-harness-e2e");
    server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    await waitForHealthy(server);
    sessionCookie = await loginUi(server.port);
    const baseUrl = `http://127.0.0.1:${server.port}`;
    await requestJson(baseUrl, `/api/team/${teamId}/team-settings`, {
      method: "PATCH",
      body: JSON.stringify({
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
      }),
    });
    await requestJson(baseUrl, `/api/team/${teamId}/team-settings/secrets`, {
      method: "PUT",
      body: JSON.stringify({
        DEEPSEEK_API_KEY: "sk-member-harness-ui-e2e",
        HARNESS_FIXTURE_TOKEN: HARNESS_FIXTURE_SECRET,
      }),
    });
    await requestJson(baseUrl, `/api/team/${teamId}/members`, {
      method: "POST",
      body: JSON.stringify({
        id: "ui-assigned",
        name: "UI Assigned",
        description: "Member for the member chat SSE e2e test.",
        provider: "deepseek",
        model: "deepseek-flash",
        apps: [],
      }),
    });
    await requestJson(baseUrl, `/api/team/${teamId}/members/ui-assigned/apps`, {
      method: "POST",
      body: JSON.stringify({
        app_id: HARNESS_FIXTURE_APP_ID,
        permissions: { tools: ["fixture.echo"], procedures: [] },
      }),
    });
  });

  after(async () => {
    await server?.stop();
    await llm?.close();
    removeTempTeam(teamId);
    if (stateRoot) rmSync(stateRoot, { recursive: true, force: true });
    removeHarnessFixtureApp();
    await reloadCatalogAppPlugins();
  });

  it("streams status, tool lifecycle, text deltas, and a persisted done payload to the UI parser", async () => {
    const baseUrl = `http://127.0.0.1:${server.port}`;
    llm.reset();
    const created = await requestJson<{ chat: { id: string } }>(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats`,
      { method: "POST", body: JSON.stringify({}) },
    );
    const chatId = created.chat.id;
    const stream = await postStream(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats/${chatId}/messages?stream=1`,
      "CALL_ECHO",
    );

    assert.ok(stream.events.some((event) => event.type === "status" && event.status === "thinking"));
    const echoTools = toolEvents(stream.events, "fixture_echo");
    assert.ok(echoTools.some((event) => event.tool_call.status === "running"));
    assert.ok(echoTools.some((event) => event.tool_call.status === "completed"));
    const completedEcho = echoTools.find((event) => event.tool_call.status === "completed");
    assert.match(JSON.stringify(completedEcho?.tool_call.output), /alpha/);
    assert.equal(toolEvents(stream.events, "fixture_write").length, 0);
    const deltas = stream.events
      .filter((event): event is Extract<ChatSseEvent, { type: "text_delta" }> => event.type === "text_delta")
      .map((event) => event.delta)
      .join("");
    assert.equal(deltas, "Echo complete.");
    const done = stream.events.find(
      (event): event is Extract<ChatSseEvent, { type: "done" }> => event.type === "done",
    );
    assert.ok(done, "stream did not emit a done payload");
    assert.equal(done.payload.chat?.id, chatId);
    const messages = done.payload.chat?.messages ?? [];
    assert.equal(messages.length, 2);
    const assistant = messages[1] as {
      role?: string;
      content?: string;
      tool_calls?: Array<{ name?: string; status?: string; output?: unknown }>;
    };
    assert.equal(assistant.role, "assistant");
    assert.equal(assistant.content, "Echo complete.");
    assert.equal(assistant.tool_calls?.[0].name, "fixture_echo");
    assert.equal(assistant.tool_calls?.[0].status, "completed");

    const sessionPath = join(
      stateRoot,
      "team",
      teamId,
      "member",
      "ui-assigned",
      "chats",
      `${chatId}.pi.jsonl`,
    );
    assert.equal(existsSync(sessionPath), true);
    assert.match(readFileSync(sessionPath, "utf8"), /CALL_ECHO/);

    const stored = await requestJson<{ chat: { messages: Array<Record<string, unknown>> } }>(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats/${chatId}`,
    );
    assert.equal(stored.chat.messages.length, 2);
  });

  it("streams redacted secret errors and surfaces harness errors as SSE error frames", async () => {
    const baseUrl = `http://127.0.0.1:${server.port}`;
    llm.reset();
    const created = await requestJson<{ chat: { id: string } }>(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats`,
      { method: "POST", body: JSON.stringify({}) },
    );
    const secretStream = await postStream(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats/${created.chat.id}/messages?stream=1`,
      "CALL_SECRET",
    );
    assert.equal(secretStream.raw.includes(HARNESS_FIXTURE_SECRET), false);
    assert.match(secretStream.raw, /\[REDACTED\]/);
    const secretDone = secretStream.events.find(
      (event): event is Extract<ChatSseEvent, { type: "done" }> => event.type === "done",
    );
    assert.ok(secretDone);
    const secretAssistant = (secretDone.payload.chat?.messages ?? []).at(-1) as {
      tool_calls?: Array<{ name?: string; status?: string; ok?: boolean; output?: unknown }>;
    };
    assert.equal(secretAssistant.tool_calls?.[0].name, "fixture_secret");
    assert.equal(secretAssistant.tool_calls?.[0].status, "error");
    assert.equal(secretAssistant.tool_calls?.[0].ok, false);
    assert.match(JSON.stringify(secretAssistant.tool_calls), /\[REDACTED\]/);

    await requestJson(baseUrl, `/api/team/${teamId}/team-settings`, {
      method: "PATCH",
      body: JSON.stringify({
        settings: {
          providers: { deepseek: { harness_enabled: false } },
        },
      }),
    });
    const disabledChat = await requestJson<{ chat: { id: string } }>(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats`,
      { method: "POST", body: JSON.stringify({}) },
    );
    const errorStream = await postStream(
      baseUrl,
      `/api/team/${teamId}/members/ui-assigned/chats/${disabledChat.chat.id}/messages?stream=1`,
      "Hello after disabling harness",
    );
    const errorEvent = errorStream.events.find(
      (event): event is Extract<ChatSseEvent, { type: "error" }> => event.type === "error",
    );
    assert.ok(errorEvent, "expected an SSE error frame");
    assert.match(errorEvent.message, /Harness is disabled for provider "deepseek"/);
  });
});
