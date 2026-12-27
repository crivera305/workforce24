// 19v3-member-voice-summary.js — Long-reply summarization and TL;DR extraction/display helpers.
// Long replies are spoken as a short TL;DR so voice stays quick; the full
// detailed write-up stays in the chat bubble for reading.
const MEMBER_VOICE_LONG_REPLY_CHARS = 420;
const MEMBER_VOICE_SUMMARY_MAX_CHARS = 460;
const MEMBER_VOICE_SUMMARY_MAX_SENTENCES = 4;
const MEMBER_VOICE_SUMMARY_MAX_WORDS = 75;
const MEMBER_VOICE_SUMMARY_LEAD_MAX_SENTENCES = 2;
const MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS = 220;
const MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS = 84;
const MEMBER_VOICE_SUMMARY_MAX_POINTS = 5;
const MEMBER_VOICE_TLDR_MAX_CHARS = 520;

const MEMBER_VOICE_TLDR_LINE_RE =
  /^\s*(?:[-*+]\s+)?(?:#{1,6}\s*)?(?:\*\*|__)?\s*tl\s*[;:,]?\s*d[rz]?\s*(?:\*\*|__)?\s*[:：\-–—]?\s*(?:\*\*|__)?\s*(.*)$/i;

/** Pull an explicit `TL;DR` block / line out of a reply, if the member wrote one. */
function memberVoiceExtractTldr(rawText) {
  const text = String(rawText || "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = MEMBER_VOICE_TLDR_LINE_RE.exec(lines[i]);
    if (!match) continue;
    const collected = [];
    const first = String(match[1] || "").trim();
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
      if (MEMBER_VOICE_TLDR_LINE_RE.test(line)) break;
      collected.push(line);
    }
    const summary = collected.join("\n").trim();
    if (summary) return summary;
  }
  return "";
}

function memberVoiceIsLongReply(rawText, cleanText) {
  const clean =
    typeof cleanText === "string" ? cleanText : memberVoiceMarkdownToSpeech(rawText);
  if (clean.length >= MEMBER_VOICE_LONG_REPLY_CHARS) return true;
  return clean.split(/\s+/).filter(Boolean).length >= 75;
}

function memberVoiceCountWords(text) {
  const trimmed = String(text || "").trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

function memberVoiceSplitSentences(text) {
  // Split only at punctuation followed by whitespace so decimals (2.6K) and
  // version numbers stay inside their sentence.
  return String(text || "")
    .split(/(?<=[.!?])\s+/)
    .map((sentence) => sentence.trim())
    .filter(Boolean);
}

function memberVoiceTruncateAtWord(text, maxChars) {
  const value = String(text || "");
  if (value.length <= maxChars) return value;
  const slice = value.slice(0, maxChars);
  const lastSpace = slice.lastIndexOf(" ");
  const cut = slice.slice(0, lastSpace > 80 ? lastSpace : maxChars).trim();
  return `${cut.replace(/[.,;:]+$/, "")}…`;
}

function memberVoiceCondensePoint(rawText) {
  const text = String(rawText || "").replace(/\s+/g, " ").trim().replace(/[:;]+$/, "");
  if (!text) return "";
  const labelMatch = /^(.{2,64}?)(?:\s+[—–-]\s+|:\s+)/.exec(text);
  let point = text;
  if (labelMatch) {
    const label = labelMatch[1].trim();
    const labelWords = memberVoiceCountWords(label);
    if (labelWords >= 2 && labelWords <= 9) point = label;
  }
  point = memberVoiceSplitSentences(point)[0] || point;
  if (point.length > MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS) {
    const withoutParens = point.replace(/\s*\([^)]*\)/g, "").trim();
    if (withoutParens && withoutParens.length <= MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS) {
      point = withoutParens;
    }
  }
  if (point.length > MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS) {
    point = memberVoiceTruncateAtWord(point, MEMBER_VOICE_SUMMARY_POINT_MAX_CHARS);
  }
  return point.replace(/[.;,:]+$/, "").trim();
}

function memberVoicePickEvenly(items, max) {
  if (items.length <= max) return items.slice();
  if (max <= 1) return items.length ? [items[0]] : [];
  const picked = [];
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

function memberVoiceComposeSummary(lead, points) {
  const leadText = String(lead || "").trim();
  if (!points.length) return leadText;
  const joined = points.join("; ");
  const suffix = /[.!?]$/.test(joined) ? "" : ".";
  if (!leadText) return `${joined}${suffix}`;
  const sep = /[:：]$/.test(leadText) || /[.!?]$/.test(leadText) ? " " : ". ";
  return `${leadText}${sep}${joined}${suffix}`;
}

/**
 * Best-effort spoken summary when a long reply has no explicit TL;DR.
 * Takes the opening takeaway, then samples key points from across the whole
 * reply so the TL;DR covers every section instead of just the first paragraph.
 */
function memberVoiceSummarizeSpokenText(cleanText) {
  const text = String(cleanText || "").replace(/[ \t]+/g, " ").trim();
  if (!text) return "";
  if (text.length <= MEMBER_VOICE_SUMMARY_MAX_CHARS && memberVoiceCountWords(text) <= MEMBER_VOICE_SUMMARY_MAX_WORDS) {
    return text;
  }
  const lines = text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return memberVoiceTruncateAtWord(text, MEMBER_VOICE_SUMMARY_MAX_CHARS);

  const leadSentences = [];
  let leadChars = 0;
  let leadBlockIndex = 0;
  for (let i = 0; i < lines.length; i += 1) {
    const sentences = memberVoiceSplitSentences(lines[i]);
    for (const sentence of sentences) {
      if (leadSentences.length >= MEMBER_VOICE_SUMMARY_LEAD_MAX_SENTENCES) break;
      if (leadSentences.length && leadChars + sentence.length + 1 > MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS) {
        break;
      }
      leadSentences.push(sentence);
      leadChars += sentence.length + 1;
    }
    leadBlockIndex = i;
    if (leadSentences.length >= MEMBER_VOICE_SUMMARY_LEAD_MAX_SENTENCES) break;
  }
  let lead = leadSentences.join(" ").trim();
  if (lead.length > MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS) {
    lead = memberVoiceTruncateAtWord(lead, MEMBER_VOICE_SUMMARY_LEAD_MAX_CHARS);
  }

  const leadSentenceSet = new Set(
    leadSentences.map((sentence) => sentence.toLowerCase().replace(/\s+/g, " ")),
  );
  const seen = new Set();
  const candidates = [];
  for (let i = leadBlockIndex + 1; i < lines.length; i += 1) {
    const line = lines[i];
    const first = memberVoiceSplitSentences(line)[0] || "";
    if (leadSentenceSet.has(first.toLowerCase().replace(/\s+/g, " "))) continue;
    // Skip section headings (short lines ending with a colon) as standalone points.
    if (line.length <= 48 && /:$/.test(line)) continue;
    const point = memberVoiceCondensePoint(line);
    if (!point || /[?]$/.test(point)) continue;
    const key = point.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
    if (!key || key.length < 4 || seen.has(key)) continue;
    seen.add(key);
    candidates.push(point);
  }

  const spread = memberVoicePickEvenly(candidates, MEMBER_VOICE_SUMMARY_MAX_POINTS);
  const points = [];
  for (const point of spread) {
    const trial = memberVoiceComposeSummary(lead, [...points, point]);
    if (
      trial.length > MEMBER_VOICE_SUMMARY_MAX_CHARS ||
      memberVoiceCountWords(trial) > MEMBER_VOICE_SUMMARY_MAX_WORDS
    ) {
      continue;
    }
    points.push(point);
  }

  const summary =
    memberVoiceComposeSummary(lead, points) ||
    memberVoiceTruncateAtWord(text, MEMBER_VOICE_SUMMARY_MAX_CHARS);
  return summary.length > MEMBER_VOICE_SUMMARY_MAX_CHARS
    ? memberVoiceTruncateAtWord(summary, MEMBER_VOICE_SUMMARY_MAX_CHARS)
    : summary;
}

/** Keep an explicit spoken TL;DR intact (only clean markdown), clipping only if huge. */
function memberVoiceCleanSpokenTldr(cleanText) {
  const clean = memberVoiceStripEmojis(String(cleanText || ""))
    .replace(/\s+/g, " ")
    .replace(/ +([.,!?;:])/g, "$1")
    .trim();
  if (!clean) return "";
  if (clean.length <= MEMBER_VOICE_TLDR_MAX_CHARS) return clean;
  const slice = clean.slice(0, MEMBER_VOICE_TLDR_MAX_CHARS);
  const lastSpace = slice.lastIndexOf(" ");
  return `${slice.slice(0, lastSpace > 80 ? lastSpace : MEMBER_VOICE_TLDR_MAX_CHARS).trim()}…`;
}

/** Speech text for a reply: explicit TL;DR, else a concise summary for long replies. */
function memberVoiceSpeechText(rawText, opts = {}) {
  const raw = String(rawText || "");
  const explicit = memberVoiceExtractTldr(raw);
  if (explicit) {
    return memberVoiceCleanSpokenTldr(memberVoiceMarkdownToSpeech(explicit));
  }
  if (opts.summarizeLong === false) return raw;
  const clean = memberVoiceMarkdownToSpeech(raw);
  if (!clean || !memberVoiceIsLongReply(raw, clean)) return raw;
  return memberVoiceSummarizeSpokenText(clean);
}

/** Remove an explicit TL;DR block so the body is not duplicated under the TL;DR card. */
function memberVoiceStripTldr(rawText) {
  const text = String(rawText || "").replace(/\r\n?/g, "\n");
  const lines = text.split("\n");
  for (let i = 0; i < lines.length; i += 1) {
    const match = MEMBER_VOICE_TLDR_LINE_RE.exec(lines[i]);
    if (!match) continue;
    const first = String(match[1] || "").trim();
    let end = i + 1;
    if (!first || /^[:：\-–—*_]+$/.test(first)) {
      while (end < lines.length && !lines[end].trim()) end += 1;
    }
    for (; end < lines.length; end += 1) {
      const line = lines[end].trim();
      if (!line) break;
      if (/^#{1,6}\s+/.test(line)) break;
      if (/^([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) break;
      if (MEMBER_VOICE_TLDR_LINE_RE.test(line)) break;
    }
    const stripped = [...lines.slice(0, i), ...lines.slice(end)].join("\n").trim();
    return stripped || text.trim();
  }
  return text;
}

/** The TL;DR shown/spoken for a chat message: explicit TL;DR, derived summary, or stored tldr. */
function memberVoiceMessageTldr(msg) {
  if (!msg || msg.role !== "assistant") return "";
  const raw = String(msg.content || "");
  const explicit = memberVoiceExtractTldr(raw);
  if (explicit) {
    return memberVoiceCleanSpokenTldr(memberVoiceMarkdownToSpeech(explicit));
  }
  // Re-derive long-reply summaries so older stored TL;DRs get the full-reply summary too.
  const clean = memberVoiceMarkdownToSpeech(raw);
  if (clean && memberVoiceIsLongReply(raw, clean)) {
    const derived = memberVoiceSummarizeSpokenText(clean);
    if (derived) return derived;
  }
  if (typeof msg.tldr === "string" && msg.tldr.trim()) {
    return memberVoiceCleanSpokenTldr(msg.tldr);
  }
  return "";
}

/** Message body for display: drops an explicit TL;DR already shown in the TL;DR card. */
function memberVoiceMessageBodyForDisplay(msg) {
  if (!msg || msg.role !== "assistant") return String(msg?.content || "");
  if (!memberVoiceMessageTldr(msg)) return String(msg.content || "");
  if (!memberVoiceExtractTldr(String(msg.content || ""))) return String(msg.content || "");
  return memberVoiceStripTldr(String(msg.content || ""));
}
