// Reply TL;DR derivation for long assistant replies. Voice replies speak the
// TL;DR instead of the full detailed write-up, and the chat bubble shows it at
// the top of long replies.

export const LONG_REPLY_CHARS = 420;
export const LONG_REPLY_WORDS = 75;
export const SUMMARY_MAX_CHARS = 300;
export const SUMMARY_MAX_SENTENCES = 2;
export const SUMMARY_MAX_WORDS = 50;
export const SPOKEN_TLDR_MAX_CHARS = 520;

const TLDR_LINE_RE =
  /^\s*(?:[-*+]\s+)?(?:#{1,6}\s*)?(?:\*\*|__)?\s*tl\s*[;:,]?\s*d[rz]?\s*(?:\*\*|__)?\s*[:：\-–—]?\s*(?:\*\*|__)?\s*(.*)$/i;

function stripMarkdownForSpeech(rawText: string): string {
  let text = String(rawText || "");
  let hadCode = false;
  text = text.replace(/```[\s\S]*?```/g, () => {
    hadCode = true;
    return " ";
  });
  text = text.replace(/`([^`]+)`/g, "$1");
  text = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
  text = text.replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1");
  text = text.replace(/<[^>]+>/g, " ");
  text = text
    .split(/\r?\n/)
    .map((line) => {
      const trimmed = line.trim();
      if (/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?$/.test(trimmed)) return "";
      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        return trimmed
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim())
          .filter(Boolean)
          .join(", ");
      }
      return line;
    })
    .join("\n");
  text = text
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*[-*+]\s+/gm, "")
    .replace(/^\s*\d+[.)]\s+/gm, "")
    .replace(/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/gm, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/(\*|_)(.*?)\1/g, "$2")
    .replace(/~~(.*?)~~/g, "$1")
    .replace(/[\u2022]/g, "");
  text = text.replace(/[ \t]+/g, " ").replace(/\n+/g, "\n").trim();
  if (!text) return hadCode ? "Code block omitted." : "";
  return text;
}

/** Pull an explicit `TL;DR` block or line out of a reply, if the member wrote one. */
export function extractReplyTldr(rawText: string): string {
  const text = String(rawText || "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = TLDR_LINE_RE.exec(lines[i]);
    if (!match) continue;
    const collected: string[] = [];
    const first = String(match[1] || "").trim().replace(/^[-*+]\s+/, "");
    if (first && !/^[:：\-–—*_]+$/.test(first)) collected.push(first);
    let j = i + 1;
    if (!collected.length) {
      while (j < lines.length && !lines[j].trim()) j += 1;
    }
    for (; j < lines.length; j += 1) {
      const line = lines[j].trim();
      if (!line) break;
      if (/^#{1,6}\s+/.test(line)) break;
      if (/^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) break;
      if (TLDR_LINE_RE.test(line)) break;
      collected.push(line.replace(/^[-*+]\s+/, "").replace(/^\d+[.)]\s+/, ""));
    }
    const summary = collected.join(" ").trim();
    if (summary) return summary;
  }
  return "";
}

export function isLongReply(rawText: string, cleanText?: string): boolean {
  const clean =
    typeof cleanText === "string" ? cleanText : stripMarkdownForSpeech(rawText);
  if (clean.length >= LONG_REPLY_CHARS) return true;
  return clean.split(/\s+/).filter(Boolean).length >= LONG_REPLY_WORDS;
}

function truncateAtWord(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const slice = text.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = slice.slice(0, lastSpace > 80 ? lastSpace : maxChars).trim();
  return `${cut.replace(/[.,;:]+$/, "")}…`;
}

/** Best-effort short spoken summary when a long reply has no explicit TL;DR. */
export function summarizeReplyText(rawText: string): string {
  const clean = stripMarkdownForSpeech(rawText).replace(/[ \t]+/g, " ").trim();
  if (!clean) return "";
  const words = clean.split(/\s+/).filter(Boolean);
  if (clean.length <= SUMMARY_MAX_CHARS && words.length <= SUMMARY_MAX_WORDS) {
    return clean;
  }
  // Treat each non-empty line (headings, paragraphs, list items) as a candidate
  // segment so a summary starts with the intro/takeaway rather than running on.
  const segments: string[] = [];
  for (const line of clean.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    // Split only at punctuation followed by whitespace so decimals (2.6K) and
    // version numbers stay inside their sentence.
    for (const sentence of trimmed.split(/(?<=[.!?])\s+/)) {
      const s = sentence.trim();
      if (s) segments.push(s);
    }
  }
  const picked: string[] = [];
  let length = 0;
  for (const segment of segments) {
    if (picked.length >= SUMMARY_MAX_SENTENCES) break;
    const candidate = length + segment.length + 1;
    if (picked.length && candidate > SUMMARY_MAX_CHARS) break;
    picked.push(segment);
    length = candidate;
  }
  let summary = picked.join(" ").trim() || clean;
  if (summary.length > SUMMARY_MAX_CHARS) {
    summary = truncateAtWord(summary, SUMMARY_MAX_CHARS);
  }
  return summary;
}

/** Keep an explicit spoken TL;DR intact (only clean markdown), clipping only if huge. */
function cleanSpokenTldr(rawText: string): string {
  const clean = stripMarkdownForSpeech(rawText).replace(/[ \t]+/g, " ").replace(/\n+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= SPOKEN_TLDR_MAX_CHARS) return clean;
  return truncateAtWord(clean, SPOKEN_TLDR_MAX_CHARS);
}

/** TL;DR for a reply: explicit TL;DR when present, else a concise summary for long replies. */
export function buildReplyTldr(rawText: string): string {
  const raw = String(rawText || "");
  const explicit = extractReplyTldr(raw);
  if (explicit) return cleanSpokenTldr(explicit);
  const clean = stripMarkdownForSpeech(raw);
  if (!clean || !isLongReply(raw, clean)) return "";
  return summarizeReplyText(raw);
}
