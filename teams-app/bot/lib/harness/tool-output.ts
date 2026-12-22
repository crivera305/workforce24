/** Shared truncation for tool inputs and outputs surfaced in chat events. */

const MAX_TOOL_STRING_CHARS = 4_000;
const MAX_TOOL_JSON_CHARS = 8_000;

export function truncateToolValue(
  value: unknown,
  maxJsonChars = MAX_TOOL_JSON_CHARS,
): unknown {
  if (value === undefined || value === null) return value;
  if (typeof value === "string") {
    return value.length > MAX_TOOL_STRING_CHARS
      ? `${value.slice(0, MAX_TOOL_STRING_CHARS)}…`
      : value;
  }
  try {
    const serialized = JSON.stringify(value);
    if (typeof serialized !== "string") return value;
    return serialized.length > maxJsonChars
      ? `${serialized.slice(0, maxJsonChars)}…`
      : value;
  } catch {
    return String(value).slice(0, MAX_TOOL_STRING_CHARS);
  }
}
