/**
 * Member default reply languages. A member's language is injected into the
 * member prompt so chat defaults to that language while still allowing an
 * explicit user request to switch languages for the conversation.
 *
 * Includes cross-language (code-switching) modes such as Spanglish, Hinglish,
 * and Portuñol. Those entries carry a `mix` descriptor so the prompt can tell
 * the model to blend both languages naturally instead of picking one.
 *
 * Clients keep a mirrored list in `ui/client/app/01-core.js`.
 */
export const MEMBER_LANGUAGES = [
  { id: "en", label: "English" },
  { id: "es", label: "Spanish" },
  { id: "fr", label: "French" },
  { id: "de", label: "German" },
  { id: "it", label: "Italian" },
  { id: "pt", label: "Portuguese" },
  { id: "nl", label: "Dutch" },
  { id: "sv", label: "Swedish" },
  { id: "pl", label: "Polish" },
  { id: "ru", label: "Russian" },
  { id: "uk", label: "Ukrainian" },
  { id: "tr", label: "Turkish" },
  { id: "ar", label: "Arabic" },
  { id: "hi", label: "Hindi" },
  { id: "id", label: "Indonesian" },
  { id: "ja", label: "Japanese" },
  { id: "ko", label: "Korean" },
  { id: "zh", label: "Chinese" },
  // Cross-language mixes: the member writes in a natural blend of both.
  { id: "es-en", label: "Spanglish", mix: "Spanish + English" },
  { id: "hi-en", label: "Hinglish", mix: "Hindi + English" },
  { id: "es-pt", label: "Portuñol", mix: "Spanish + Portuguese" },
  { id: "fr-en", label: "Franglais", mix: "French + English" },
  { id: "de-en", label: "Denglisch", mix: "German + English" },
  { id: "tl-en", label: "Taglish", mix: "Tagalog + English" },
  { id: "zh-en", label: "Chinglish", mix: "Chinese (Mandarin) + English" },
] as const;

export type MemberLanguageId = (typeof MEMBER_LANGUAGES)[number]["id"];

export const MEMBER_LANGUAGE_IDS = MEMBER_LANGUAGES.map((entry) => entry.id) as [
  MemberLanguageId,
  ...MemberLanguageId[],
];

export const DEFAULT_MEMBER_LANGUAGE: MemberLanguageId = "en";

function findMemberLanguage(value: unknown) {
  if (typeof value !== "string") return undefined;
  const raw = value.trim().toLowerCase().replace(/_/g, "-");
  if (!raw) return undefined;
  // Match full ids first so cross-language ids like `es-en` beat the `es` primary tag.
  const exact = MEMBER_LANGUAGES.find((entry) => entry.id === raw);
  if (exact) return exact;
  const labeled = MEMBER_LANGUAGES.find((entry) => entry.label.toLowerCase() === raw);
  if (labeled) return labeled;
  const primary = raw.split("-")[0];
  return MEMBER_LANGUAGES.find(
    (entry) => !("mix" in entry) && entry.id === primary,
  );
}

/**
 * Normalize a language code, BCP-47 tag (`es-MX`), cross-language id (`es-en`),
 * or display name (`Spanish`, `Spanglish`) to a supported language id.
 * Unknown or empty values fall back.
 */
export function normalizeMemberLanguage(
  value: unknown,
  fallback: MemberLanguageId = DEFAULT_MEMBER_LANGUAGE,
): MemberLanguageId {
  return findMemberLanguage(value)?.id ?? fallback;
}

export function memberLanguageLabel(id: unknown): string {
  return findMemberLanguage(id)?.label ?? "English";
}

/** True for cross-language (code-switching) entries such as Spanglish. */
export function isHybridMemberLanguage(value: unknown): boolean {
  const entry = findMemberLanguage(value);
  return Boolean(entry && "mix" in entry && entry.mix);
}

/** Prompt lines for the `## Language` section of the member context. */
export function memberLanguagePromptLines(value: unknown): string[] {
  const entry = findMemberLanguage(value) ?? MEMBER_LANGUAGES[0];
  const lines = [
    `- Write replies in ${entry.label} by default, even when the user writes in another language.`,
  ];
  if ("mix" in entry && entry.mix) {
    lines.push(
      `- ${entry.label} is a natural cross-language mix (${entry.mix}): code-switch between both languages mid-sentence the way bilingual speakers do, roughly balanced between them.`,
    );
  }
  lines.push(
    "- If the user explicitly asks you to reply in a different language, switch to the language they request for the conversation.",
  );
  return lines;
}
