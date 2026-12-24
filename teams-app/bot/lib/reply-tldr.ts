// Reply TL;DR derivation for long assistant replies. Voice replies speak the
// TL;DR instead of the full detailed write-up, and the chat bubble shows it at
// the top of long replies.

export const LONG_REPLY_CHARS = 420;
export const LONG_REPLY_WORDS = 75;
export const SUMMARY_MAX_CHARS = 460;
export const SUMMARY_MAX_SENTENCES = 4;
export const SUMMARY_MAX_WORDS = 75;
export const SPOKEN_TLDR_MAX_CHARS = 520;

const SUMMARY_LEAD_MAX_SENTENCES = 2;
const SUMMARY_LEAD_MAX_CHARS = 220;
const SUMMARY_POINT_MAX_CHARS = 84;
const SUMMARY_MAX_POINTS = 5;

const TLDR_LINE_RE =
  /^\s*(?:[-*+]\s+)?(?:#{1,6}\s*)?(?:\*\*|__)?\s*tl\s*[;:,]?\s*d[rz]?\s*(?:\*\*|__)?\s*[:：\-–—]?\s*(?:\*\*|__)?\s*(.*)$/i;

// Emoji sequences (ZWJ families, flags, keycaps, skin tones) plus variation selectors.
const EMOJI_SEQUENCE_RE =
  /(?:[\u{1F1E6}-\u{1F1FF}]{2}|[#*0-9]\uFE0F?\u20E3|\p{Extended_Pictographic}(?:\uFE0F|\u20E3)?(?:\u200D\p{Extended_Pictographic}(?:\uFE0F)?)*)[\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}]*/gu;
const EMOJI_LEFTOVER_RE = /[\uFE0E\uFE0F\u200D\u20E3\u{1F3FB}-\u{1F3FF}]/gu;

/** Remove pictographic emojis so TL;DR text stays clean when shown or spoken. */
export function stripEmojis(rawText: string): string {
  const withoutSequences = String(rawText || "").replace(EMOJI_SEQUENCE_RE, " ");
  return withoutSequences.replace(EMOJI_LEFTOVER_RE, "").replace(/[ \t]+/g, " ");
}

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
  text = stripEmojis(text)
    .split("\n")
    .map((line) =>
      line
        .replace(/[ \t]+/g, " ")
        .replace(/ +([.,!?;:])/g, "$1")
        .trim(),
    )
    .filter(Boolean)
    .join("\n")
    .trim();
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

const SUMMARY_LIST_ITEM_RE = /^(\s*)(?:[-*+]|\d+[.)])\s+(.*)$/;
const SUMMARY_HEADING_RE = /^\s{0,3}#{1,6}\s+(.*)$/;
const SUMMARY_HR_RE = /^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/;

type SummaryBlock = {
  kind: "heading" | "item" | "paragraph";
  text: string;
  indent: number;
};

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function splitSummarySentences(text: string): string[] {
  // Split only at punctuation followed by whitespace so decimals (2.6K) and
  // version numbers stay inside their sentence.
  return text
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function cleanSummaryLine(rawLine: string): string {
  return stripMarkdownForSpeech(rawLine).replace(/\s+/g, " ").trim();
}

function parseSummaryBlocks(rawText: string): SummaryBlock[] {
  const blocks: SummaryBlock[] = [];
  const lines = String(rawText || "").replace(/\r\n?/g, "\n").split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed) continue;
    if (SUMMARY_HR_RE.test(trimmed)) continue;
    if (/^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?$/.test(trimmed)) continue;
    // Skip markdown table header rows ("| Area | Test |" above the separator).
    if (
      trimmed.startsWith("|") &&
      /^\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?$/.test((lines[i + 1] || "").trim())
    ) {
      continue;
    }
    const heading = SUMMARY_HEADING_RE.exec(line);
    if (heading) {
      const text = cleanSummaryLine(heading[1]);
      if (text) blocks.push({ kind: "heading", text, indent: 0 });
      continue;
    }
    const item = SUMMARY_LIST_ITEM_RE.exec(line);
    if (item) {
      const text = cleanSummaryLine(item[2]);
      if (text) {
        blocks.push({
          kind: "item",
          text,
          indent: item[1].replace(/\t/g, "  ").length,
        });
      }
      continue;
    }
    const text = cleanSummaryLine(line);
    if (text) blocks.push({ kind: "paragraph", text, indent: 0 });
  }
  return blocks;
}

/** Condense a list item or paragraph into a short key-point phrase. */
function condenseSummaryPoint(rawText: string): string {
  const text = rawText.replace(/\s+/g, " ").trim().replace(/[:;]+$/, "");
  if (!text) return "";
  const labelMatch = /^(.{2,64}?)(?:\s+[—–-]\s+|:\s+)/.exec(text);
  let point = text;
  if (labelMatch) {
    const label = labelMatch[1].trim();
    const labelWords = countWords(label);
    if (labelWords >= 2 && labelWords <= 9) point = label;
  }
  point = splitSummarySentences(point)[0] || point;
  if (point.length > SUMMARY_POINT_MAX_CHARS) {
    const withoutParens = point.replace(/\s*\([^)]*\)/g, "").trim();
    if (withoutParens && withoutParens.length <= SUMMARY_POINT_MAX_CHARS) {
      point = withoutParens;
    }
  }
  if (point.length > SUMMARY_POINT_MAX_CHARS) {
    point = truncateAtWord(point, SUMMARY_POINT_MAX_CHARS);
  }
  return point.replace(/[.;,:]+$/, "").trim();
}

function pickEvenly<T>(items: T[], max: number): T[] {
  if (items.length <= max) return items.slice();
  if (max <= 1) return items.length ? [items[0]] : [];
  const picked: T[] = [];
  let lastIndex = -1;
  for (let i = 0; i < max; i += 1) {
    let idx = Math.round((i * (items.length - 1)) / (max - 1));
    if (idx <= lastIndex) idx = lastIndex + 1;
    if (idx >= items.length) break;
    picked.push(items[idx]);
    lastIndex = idx;
  }
  return picked;
}

function composeSummary(lead: string, points: string[]): string {
  const leadText = lead.trim();
  if (!points.length) return leadText;
  const joined = points.join("; ");
  const suffix = /[.!?]$/.test(joined) ? "" : ".";
  if (!leadText) return `${joined}${suffix}`;
  const sep = /[:：]$/.test(leadText) || /[.!?]$/.test(leadText) ? " " : ". ";
  return `${leadText}${sep}${joined}${suffix}`;
}

/**
 * Best-effort spoken summary when a long reply has no explicit TL;DR.
 * Pulls the opening takeaway from the first paragraph(s), then samples key
 * points (list item labels / first sentences) from across the whole reply so
 * the TL;DR covers every section instead of repeating just the first paragraph.
 */
export function summarizeReplyText(rawText: string): string {
  const clean = stripMarkdownForSpeech(rawText).replace(/[ \t]+/g, " ").trim();
  if (!clean) return "";
  if (clean.length <= SUMMARY_MAX_CHARS && countWords(clean) <= SUMMARY_MAX_WORDS) {
    return clean;
  }

  const blocks = parseSummaryBlocks(rawText);
  if (!blocks.length) return truncateAtWord(clean, SUMMARY_MAX_CHARS);

  // 1) Lead: the opening sentence(s) that state the bottom line.
  const leadSentences: string[] = [];
  let leadChars = 0;
  let leadBlockIndex = 0;
  for (let i = 0; i < blocks.length; i += 1) {
    const sentences = splitSummarySentences(blocks[i].text);
    for (const sentence of sentences) {
      if (leadSentences.length >= SUMMARY_LEAD_MAX_SENTENCES) break;
      if (leadSentences.length && leadChars + sentence.length + 1 > SUMMARY_LEAD_MAX_CHARS) {
        break;
      }
      leadSentences.push(sentence);
      leadChars += sentence.length + 1;
    }
    leadBlockIndex = i;
    if (leadSentences.length >= SUMMARY_LEAD_MAX_SENTENCES) break;
  }
  let lead = leadSentences.join(" ").trim();
  if (lead.length > SUMMARY_LEAD_MAX_CHARS) {
    lead = truncateAtWord(lead, SUMMARY_LEAD_MAX_CHARS);
  }

  // 2) Key points from the blocks after the lead (skip nested list items so
  // sub-bullets do not crowd out top-level points).
  const minItemIndent = blocks
    .filter((block) => block.kind === "item")
    .reduce((min, block) => Math.min(min, block.indent), Number.POSITIVE_INFINITY);
  const leadSentenceSet = new Set(
    leadSentences.map((sentence) => sentence.toLowerCase().replace(/\s+/g, " ")),
  );
  const seen = new Set<string>();
  const candidates: string[] = [];
  for (let i = leadBlockIndex + 1; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block.kind === "heading") continue;
    if (block.kind === "item" && block.indent > minItemIndent) continue;
    if (block.kind === "paragraph") {
      const first = splitSummarySentences(block.text)[0] || "";
      if (leadSentenceSet.has(first.toLowerCase().replace(/\s+/g, " "))) continue;
    }
    const point = condenseSummaryPoint(block.text);
    if (!point || /[?]$/.test(point)) continue;
    const key = point.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || key.length < 4 || seen.has(key)) continue;
    seen.add(key);
    candidates.push(point);
  }

  // 3) Spread the pick across the whole reply and stay within the TL;DR budget.
  const spread = pickEvenly(candidates, SUMMARY_MAX_POINTS);
  const points: string[] = [];
  for (const point of spread) {
    const trial = composeSummary(lead, [...points, point]);
    if (trial.length > SUMMARY_MAX_CHARS || countWords(trial) > SUMMARY_MAX_WORDS) continue;
    points.push(point);
  }

  const summary = composeSummary(lead, points) || truncateAtWord(clean, SUMMARY_MAX_CHARS);
  return summary.length > SUMMARY_MAX_CHARS ? truncateAtWord(summary, SUMMARY_MAX_CHARS) : summary;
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
