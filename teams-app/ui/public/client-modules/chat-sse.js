// Incremental parser for the member chat Server-Sent Events stream.
// Pure ESM so the browser module graph and node:test both exercise the same parser.

function parseSseBlock(block) {
  const lines = String(block || "").split(/\r?\n/);
  let eventName = "message";
  const dataLines = [];
  for (const line of lines) {
    if (!line || line.startsWith(":")) continue;
    if (line.startsWith("event:")) {
      eventName = line.slice("event:".length).trim();
    } else if (line.startsWith("data:")) {
      dataLines.push(line.slice("data:".length).trimStart());
    }
  }
  if (!dataLines.length) return null;
  let payload;
  try {
    payload = JSON.parse(dataLines.join("\n"));
  } catch {
    return null;
  }
  if (eventName === "tool_call" && payload?.tool_call) {
    return { type: "tool_call", tool_call: payload.tool_call };
  }
  if (eventName === "text_delta" && typeof payload?.delta === "string") {
    return { type: "text_delta", delta: payload.delta };
  }
  if (eventName === "status") {
    return { type: "status", status: payload?.status };
  }
  if (eventName === "done") {
    return { type: "done", payload };
  }
  if (eventName === "error") {
    return { type: "error", message: payload?.error || "Member chat failed" };
  }
  return null;
}

export function createChatSseParser() {
  let buffer = "";

  function drain(final) {
    const events = [];
    const separator = /\r?\n\r?\n/;
    let match = separator.exec(buffer);
    while (match) {
      const block = buffer.slice(0, match.index);
      buffer = buffer.slice(match.index + match[0].length);
      const event = parseSseBlock(block);
      if (event) events.push(event);
      match = separator.exec(buffer);
    }
    if (final && buffer.trim()) {
      const event = parseSseBlock(buffer);
      if (event) events.push(event);
      buffer = "";
    }
    return events;
  }

  return {
    push(chunk) {
      buffer += String(chunk ?? "");
      return drain(false);
    },
    finish() {
      return drain(true);
    },
  };
}
