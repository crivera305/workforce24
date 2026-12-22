import assert from "node:assert/strict";
import { describe, it } from "node:test";

type ChatSseEvent =
  | { type: "tool_call"; tool_call: unknown }
  | { type: "text_delta"; delta: string }
  | { type: "status"; status?: string }
  | { type: "done"; payload: unknown }
  | { type: "error"; message: string };

const moduleUrl = new URL("../ui/public/client-modules/chat-sse.js", import.meta.url).href;
const { createChatSseParser } = (await import(moduleUrl)) as {
  createChatSseParser: () => {
    push(chunk: string): ChatSseEvent[];
    finish(): ChatSseEvent[];
  };
};

function sse(event: string, data: unknown): string {
  return `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`;
}

describe("member chat SSE parser", () => {
  it("emits normalized events for one complete frame", () => {
    const parser = createChatSseParser();
    const events = parser.push(
      [
        sse("status", { status: "thinking" }),
        sse("text_delta", { delta: "Hi" }),
        sse("tool_call", { tool_call: { name: "search" } }),
        sse("done", { reply: "Hi", chat: { id: "c1" } }),
      ].join(""),
    );
    assert.deepEqual(events, [
      { type: "status", status: "thinking" },
      { type: "text_delta", delta: "Hi" },
      { type: "tool_call", tool_call: { name: "search" } },
      { type: "done", payload: { reply: "Hi", chat: { id: "c1" } } },
    ]);
    assert.deepEqual(parser.finish(), []);
  });

  it("reassembles frames split across arbitrary chunk boundaries", () => {
    const raw =
      sse("text_delta", { delta: "hel" }) +
      sse("text_delta", { delta: "lo" }) +
      sse("done", { reply: "hello" });
    const parser = createChatSseParser();
    const events: ChatSseEvent[] = [];
    for (let i = 0; i < raw.length; i += 3) {
      events.push(...parser.push(raw.slice(i, i + 3)));
    }
    events.push(...parser.finish());
    assert.deepEqual(events, [
      { type: "text_delta", delta: "hel" },
      { type: "text_delta", delta: "lo" },
      { type: "done", payload: { reply: "hello" } },
    ]);
  });

  it("supports CRLF framing, comments, and multiline data", () => {
    const parser = createChatSseParser();
    const events = parser.push(
      ": heartbeat\r\n\r\n" +
        "event: text_delta\r\ndata: {\r\ndata: \"delta\":\"ok\"}\r\n\r\n",
    );
    assert.deepEqual(events, [{ type: "text_delta", delta: "ok" }]);
  });

  it("surfaces error frames and ignores malformed JSON frames", () => {
    const parser = createChatSseParser();
    const events = parser.push(
      "event: text_delta\ndata: {not-json}\n\n" +
        sse("error", { error: "boom" }),
    );
    assert.deepEqual(events, [{ type: "error", message: "boom" }]);

    const fallback = createChatSseParser();
    assert.deepEqual(fallback.push(sse("error", {})), [
      { type: "error", message: "Member chat failed" },
    ]);
  });

  it("flushes a trailing frame on finish", () => {
    const parser = createChatSseParser();
    assert.deepEqual(parser.push('event: done\ndata: {"reply":"tail"}'), []);
    assert.deepEqual(parser.finish(), [
      { type: "done", payload: { reply: "tail" } },
    ]);
  });
});
