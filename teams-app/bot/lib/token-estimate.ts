/** Cheap Pi-style token estimate (ceil(chars / 4)) for prompt budgeting. */
export function estimateTextTokens(text: string): number {
  return Math.ceil(String(text || "").length / 4);
}

export function estimateJsonTokens(value: unknown): number {
  return estimateTextTokens(JSON.stringify(value ?? null) ?? "");
}
