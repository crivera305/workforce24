/**
 * Member work categories. Each member's category tailors which proactive
 * prompts and suggestions are surfaced in chat, so a CEO sees Operations
 * prompts while a Software Engineer sees Engineering prompts.
 *
 * Clients keep a mirrored list in `ui/client/app/01-core.js`.
 */
export const MEMBER_CATEGORIES = [
  "Operations",
  "Engineering",
  "Sales",
  "Support",
  "Marketing",
  "Finance",
  "Team",
  "Data",
] as const;

/** Canonical spelling for a known category; unknown non-empty values pass through trimmed. */
export function normalizeMemberCategory(value: unknown, fallback = ""): string {
  if (typeof value !== "string") return fallback;
  const trimmed = value.trim();
  if (!trimmed) return fallback;
  const canonical = MEMBER_CATEGORIES.find(
    (category) => category.toLowerCase() === trimmed.toLowerCase(),
  );
  return canonical || trimmed;
}

