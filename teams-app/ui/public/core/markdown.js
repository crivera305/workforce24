// Shared Markdown renderer for chat bubbles, workflow inspectors, and the Teams Builder drawer.
// Input is untrusted model/user text; everything is HTML-escaped before inline formatting.
import { escapeHtml } from "./format.js";

export function formatInlineMarkdown(escaped) {
  return escaped
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(
      /!\[([^\]]*)\]\(((?:https?:\/\/|\/(?!\/))[^)\s]+)\)/g,
      (_whole, alt, src) => {
        if (/\.(?:mp4|webm|mov|m4v)(?:$|[?#&])/i.test(String(src || ""))) {
          return `<video src="${src}" class="md-video" controls playsinline preload="metadata" aria-label="${alt}"></video>`;
        }
        return `<img src="${src}" alt="${alt}" class="md-image" loading="lazy" />`;
      },
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>',
    );
}

function isMdTableRow(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed.includes("|")) return false;
  // GFM pipe tables: "| a | b |" or "a | b"
  if (/^\|(.+)\|$/.test(trimmed)) return true;
  return /[^|\s].*\|.*[^|\s]/.test(trimmed);
}

function isMdTableSeparator(line) {
  const cells = splitMdTableCells(line);
  if (!cells.length) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell.replace(/\s/g, "")));
}

function splitMdTableCells(line) {
  let inner = String(line || "").trim();
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|")) inner = inner.slice(0, -1);
  return inner.split("|").map((cell) => cell.trim());
}

function renderMdTable(rows) {
  if (!rows.length) return "";
  let header = null;
  let bodyStart = 0;
  if (rows.length >= 2 && isMdTableSeparator(rows[1])) {
    header = splitMdTableCells(rows[0]);
    bodyStart = 2;
  }
  const body = rows
    .slice(bodyStart)
    .filter((row) => !isMdTableSeparator(row))
    .map(splitMdTableCells);
  if (!header && !body.length) return "";

  const cellHtml = (cell, tag) =>
    `<${tag}>${formatInlineMarkdown(escapeHtml(cell))}</${tag}>`;

  let html = `<div class="md-table-wrap"><table class="md-table">`;
  if (header) {
    html += `<thead><tr>${header.map((c) => cellHtml(c, "th")).join("")}</tr></thead>`;
  }
  if (body.length) {
    html += "<tbody>";
    for (const row of body) {
      html += `<tr>${row.map((c) => cellHtml(c, "td")).join("")}</tr>`;
    }
    html += "</tbody>";
  }
  html += "</table></div>";
  return html;
}

export function renderMarkdown(raw) {
  const text = String(raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  const codeBlocks = [];
  const placeholder = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre class="wf-md-code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}><code>${escapeHtml(
        code.replace(/\n$/, ""),
      )}</code></pre>`,
    );
    return `\n@@CODEBLOCK_${idx}@@\n`;
  });

  const lines = placeholder.split("\n");
  const out = [];
  let listType = null; // "ul" | "ol"
  let para = [];

  const flushPara = () => {
    if (!para.length) return;
    out.push(`<p>${formatInlineMarkdown(escapeHtml(para.join(" ")))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (codeMatch) {
      flushPara();
      closeList();
      out.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }
    if (!trimmed) {
      flushPara();
      closeList();
      continue;
    }

    // GFM tables: keep pipe rows as a block instead of collapsing them into one paragraph.
    if (isMdTableRow(trimmed)) {
      const tableRows = [trimmed];
      let j = i + 1;
      while (j < lines.length && isMdTableRow(lines[j].trim())) {
        tableRows.push(lines[j].trim());
        j += 1;
      }
      const hasSep = tableRows.length >= 2 && isMdTableSeparator(tableRows[1]);
      if (hasSep || tableRows.length >= 2) {
        flushPara();
        closeList();
        out.push(renderMdTable(tableRows));
        i = j - 1;
        continue;
      }
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushPara();
      closeList();
      const level = Math.min(4, heading[1].length) + 1;
      out.push(`<h${level}>${formatInlineMarkdown(escapeHtml(heading[2]))}</h${level}>`);
      continue;
    }
    const ul = trimmed.match(/^[-*]\s+(.+)$/);
    if (ul) {
      flushPara();
      if (listType !== "ul") {
        closeList();
        out.push("<ul>");
        listType = "ul";
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ul[1]))}</li>`);
      continue;
    }
    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      flushPara();
      if (listType !== "ol") {
        closeList();
        out.push("<ol>");
        listType = "ol";
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ol[1]))}</li>`);
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushPara();
      closeList();
      out.push("<hr />");
      continue;
    }
    closeList();
    para.push(trimmed);
  }
  flushPara();
  closeList();
  return out.join("\n");
}
