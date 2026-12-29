#!/usr/bin/env node
/**
 * Render Workforce24 marketing graphics to PNG using headless Chrome.
 *
 *   node marketing/graphics/render.mjs            # render everything
 *   node marketing/graphics/render.mjs --only og  # render assets whose id contains "og"
 *
 * Templates live in this file (shared components keep the kit DRY) and pull brand
 * tokens from src/base.css. Set the public domain once in marketing/config.json;
 * every {{DOMAIN}} placeholder in the HTML is replaced at render time.
 */

import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { mkdir, readFile, rm, cp } from "node:fs/promises";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const graphicsDir = path.dirname(fileURLToPath(import.meta.url));
const marketingDir = path.dirname(graphicsDir);
const outDir = path.join(graphicsDir, "out");
const landingDir = path.join(marketingDir, "..", "teams-app", "ui", "public", "landing");
const config = JSON.parse(await readFile(path.join(marketingDir, "config.json"), "utf8"));

const onlyArg = process.argv.find((arg) => arg.startsWith("--only"));
const only = onlyArg
  ? (onlyArg.includes("=") ? onlyArg.split("=")[1] : process.argv[process.argv.indexOf(onlyArg) + 1]) || ""
  : "";
const auditMode = process.argv.includes("--audit");

const DOMAIN = config.domain;
const INSTALL_CMD = `curl -fsSL https://${DOMAIN}/install.sh | sh`;

/* ------------------------------------------------------------------ helpers */

const brand = (size = 34) =>
  `<span class="brand" style="font-size:${size}px"><span class="word">${config.product}</span><span class="badge">Teams</span></span>`;

const eyebrow = (text) => `<span class="eyebrow"><span class="dot"></span>${text}</span>`;

const windowChrome = (title, pill, pillClass = "pill--success") =>
  `<div class="window-chrome"><span class="window-dots"><i></i><i></i><i></i></span><span class="window-title">${title}</span>${
    pill ? `<span class="pill ${pillClass}">${pill}</span>` : ""
  }</div>`;

const step = ({ app, title, kind, ai = false }) => `<div class="step${ai ? " step--ai" : ""}">
  <span class="step-mark">✓</span>
  <span class="step-copy"><strong>${app}</strong><span>${title}</span></span>
  <span class="step-kind">${kind}</span>
</div>`;

const logLine = (time, event, detail, tone = "") =>
  `<div class="log-line"><span class="log-time">${time}</span><span class="log-event${tone ? ` log-event--${tone}` : ""}">${event}</span><span class="log-detail">${detail}</span></div>`;

const icon = (name) => {
  const paths = {
    shield: `<path d="M12 3 5 6v6c0 4.2 2.8 7.5 7 9 4.2-1.5 7-4.8 7-9V6l-7-3Z"/><path d="m9 12 2 2 4-4"/>`,
    lock: `<rect x="5" y="11" width="14" height="9" rx="2"/><path d="M8 11V8a4 4 0 0 1 8 0v3"/><path d="M12 15v2"/>`,
    sandbox: `<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 8h18"/><path d="m7 12 3 2.5L7 17"/><path d="M12.5 17h4.5"/>`,
    key: `<circle cx="8" cy="16" r="3.5"/><path d="m10.5 13.5 8.5-8.5"/><path d="m16 8 2.5 2.5"/><path d="m13.5 10.5 2 2"/>`,
  };
  return `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name]}</svg>`;
};

const page = ({ width, height, theme = "light", css = "", body, extraBodyClass = "" }) => `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<link rel="stylesheet" href="/graphics/src/base.css" />
<style>
html, body { width: ${width}px; height: ${height}px; }
${css}
</style>
</head>
<body class="canvas ${extraBodyClass}" data-theme="${theme}">${body}
<script>
window.addEventListener("load", async () => {
  try {
    await document.fonts.ready;
    const W = ${width}, H = ${height};
    const issues = [];
    const de = document.documentElement;
    if (de.scrollWidth > W + 1 || de.scrollHeight > H + 1) {
      issues.push("document overflow " + de.scrollWidth + "x" + de.scrollHeight + " vs " + W + "x" + H);
    }
    const fonts = {
      inter: document.fonts.check('16px "Inter"'),
      serif: document.fonts.check('16px "Instrument Serif"'),
      sans: document.fonts.check('16px "JetBrains Mono"')
    };
    if (document.body.innerText.trim().length > 0 && (!fonts.inter || !fonts.serif || !fonts.sans)) {
      issues.push("font not loaded " + JSON.stringify(fonts));
    }

    // Anything protruding past the canvas edge.
    for (const el of document.querySelectorAll(".frame *")) {
      const r = el.getBoundingClientRect();
      if (r.width === 0 || r.height === 0) continue;
      if (r.left < -1 || r.top < -1 || r.right > W + 1 || r.bottom > H + 1) {
        issues.push("out of canvas: " + el.tagName.toLowerCase() + "." + (el.className || "") + " @" +
          Math.round(r.left) + "," + Math.round(r.top) + " " + Math.round(r.width) + "x" + Math.round(r.height));
      }
      // Key text must not be clipped horizontally.
      if (el.matches(".display, .lede, .snippet, .chip, .pill, .step-copy strong, .step-copy span, .step-kind, .stat span, .card p, .card h3, .route-node, .route-label, .detail-head h4, .perm, .member-row strong, .log-line, .foot, .eyebrow") &&
          el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflow !== "visible") {
        issues.push("clipped: " + el.tagName.toLowerCase() + "." + (el.className || "") + " (" + el.scrollWidth + " > " + el.clientWidth + ")");
      }
    }

    // Overlap between distinct layout blocks (ignoring ancestor/descendant pairs).
    const sel = ".display, .lede, .eyebrow, .snippet, .window, .route, .stat, .card, .foot, .brand, .pill, .chips, .perm-grid, .features, .tag-row, .cta-row, .stats, .cards, .mid, .copy, .side, .shot, .top, .bottom, .foot-note, .points, .roles, .strip, .ticks, .cta-line";
    const blocks = [...document.querySelectorAll(sel)].filter((el) => {
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== "hidden";
    });
    for (let i = 0; i < blocks.length; i++) {
      for (let j = i + 1; j < blocks.length; j++) {
        const a = blocks[i], b = blocks[j];
        if (a.contains(b) || b.contains(a)) continue;
        const ra = a.getBoundingClientRect(), rb = b.getBoundingClientRect();
        const ox = Math.min(ra.right, rb.right) - Math.max(ra.left, rb.left);
        const oy = Math.min(ra.bottom, rb.bottom) - Math.max(ra.top, rb.top);
        if (ox > 1.5 && oy > 1.5) {
          issues.push("overlap: " + a.className.split(" ")[0] + " & " + b.className.split(" ")[0] +
            " (" + Math.round(ox) + "x" + Math.round(oy) + "px)");
        }
      }
    }

    const frame = document.querySelector(".frame");
    const displayEl = document.querySelector(".display");
    let display = null;
    if (displayEl) {
      const r = displayEl.getBoundingClientRect();
      const cs = getComputedStyle(displayEl);
      const fs = parseFloat(cs.fontSize);
      const lh = parseFloat(cs.lineHeight) || fs * 1.1;
      display = { fontSize: Math.round(fs), lines: Math.max(1, Math.round(r.height / lh)), w: Math.round(r.width), h: Math.round(r.height) };
    }
    const boxes = {};
    for (const s of [".display", ".lede", ".shot", ".window", ".route", ".cards", ".stats", ".bottom", ".mid", ".foot"]) {
      const el = document.querySelector(s);
      if (el) {
        const r = el.getBoundingClientRect();
        boxes[s] = [Math.round(r.top), Math.round(r.bottom), Math.round(r.height)];
      }
    }
    const report = { id: ${JSON.stringify("__ID__")}, W, H, fonts, issues, display, boxes, frameH: frame ? Math.round(frame.getBoundingClientRect().height) : 0 };
    document.documentElement.setAttribute("data-audit", encodeURIComponent(JSON.stringify(report)));
  } catch (err) {
    document.documentElement.setAttribute("data-audit", encodeURIComponent(JSON.stringify({ issues: ["audit error: " + String(err)] })));
  }
});
</script>
</body>
</html>`;

const membersWindow = () => `<div class="window member-window">
  ${windowChrome("team/1/members", "4 active")}
  <div class="member-body">
    <div class="roster">
      <span class="roster-label">Roster</span>
      <div class="member-row"><span class="av av--blue">CE</span><span><strong>CEO</strong><em>Operations</em></span></div>
      <div class="member-row is-active"><span class="av av--green">SE</span><span><strong>Software Engineer</strong><em>Engineering</em></span></div>
      <div class="member-row"><span class="av av--coral">PM</span><span><strong>Product Manager</strong><em>Operations</em></span></div>
      <div class="member-row"><span class="av av--violet">QA</span><span><strong>QA Engineer</strong><em>Engineering</em></span></div>
    </div>
    <div class="detail">
      <div class="detail-head">
        <div><h4>Software Engineer</h4><p>Engineering · Catalog member</p></div>
        <span class="pill pill--success">Ready</span>
      </div>
      <div class="detail-row">
        <span class="detail-label">Provider</span>
        <div class="chips"><span class="chip chip--success">cursor</span><span class="chip chip--muted">auto</span></div>
      </div>
      <div class="detail-row">
        <span class="detail-label">Assigned workflows</span>
        <div class="chips"><span class="chip chip--accent">pr-review-risk-brief</span><span class="chip">bug-ticket-triage</span><span class="chip">ticket-autopilot</span><span class="chip">local-ops-digest</span></div>
      </div>
      <div class="detail-row">
        <span class="detail-label">Connected apps</span>
        <div class="chips"><span class="chip">GitHub</span><span class="chip">HubSpot</span><span class="chip">Slack</span><span class="chip">FTP</span><span class="chip">Browser</span></div>
      </div>
      <div class="detail-row">
        <span class="detail-label">App tools</span>
        <div class="perm-grid">
          <span class="perm">github.file.search</span>
          <span class="perm">github.pull-request.inspect</span>
          <span class="perm">hubspot.ticket</span>
          <span class="perm">slack.message</span>
        </div>
      </div>
    </div>
  </div>
</div>`;

const trailWindow = () => `<div class="window trail-window">
  ${windowChrome("executions/EX-00128", "Completed")}
  <div class="trail-meta">
    <div><span>Trigger</span><strong>Manual</strong></div>
    <div><span>Duration</span><strong>11s</strong></div>
    <div><span>Steps</span><strong>3 / 3</strong></div>
    <div><span>Model route</span><strong>cursor · auto</strong></div>
  </div>
  <div class="log">
    ${logLine("07:30:00", "execution-started", "trigger=<b>manual</b>", "green")}
    ${logLine("07:30:02", "step-succeeded", "step=<b>github.list_prs</b> · 2.1s")}
    ${logLine("07:30:10", "step-succeeded", "step=<b>ai.run</b> · 7.8s · cursor/auto", "accent")}
    ${logLine("07:30:11", "step-succeeded", "step=<b>slack.send_channel</b> · #development")}
  </div>
  <div class="result">
    <span class="step-mark">✓</span>
    <span><strong>PR risk brief delivered</strong> — review order and risk flags posted to #development, 3 / 3 steps succeeded.</span>
  </div>
</div>`;

/* ------------------------------------------------------------ shared styles */

const memberWindowCss = `
.member-window .member-body { display: grid; grid-template-columns: 300px 1fr; }
.roster { border-right: 1px solid var(--line); background: var(--surface-2); padding: 16px 12px; display: flex; flex-direction: column; gap: 5px; }
.roster-label { font-family: "JetBrains Mono", monospace; font-size: 11px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); padding: 4px 10px 8px; }
.member-row { display: flex; align-items: center; gap: 11px; padding: 10px 10px; border-radius: 12px; border: 1px solid transparent; }
.member-row.is-active { background: var(--surface); border-color: var(--line); box-shadow: var(--shadow-soft); }
.member-row strong { display: block; font-size: 15px; font-weight: 600; line-height: 1.2; color: var(--ink); }
.member-row em { display: block; font-style: normal; font-size: 12.5px; color: var(--muted); margin-top: 2px; }
.av { width: 36px; height: 36px; border-radius: 10px; display: grid; place-items: center; font-family: "JetBrains Mono", monospace; font-size: 12px; font-weight: 600; flex: none; }
[data-theme="light"] .av--blue { background: #e6edf5; color: #33557a; }
[data-theme="light"] .av--green { background: #e2f1e8; color: #2a6a4a; }
[data-theme="light"] .av--coral { background: #f8ebe4; color: #a8532c; }
[data-theme="light"] .av--violet { background: #efeaf7; color: #6b5395; }
[data-theme="dark"] .av--blue { background: #1f2d3d; color: #9bc0e8; }
[data-theme="dark"] .av--green { background: #1f3428; color: #8ed3a6; }
[data-theme="dark"] .av--coral { background: #3a271f; color: #e39a78; }
[data-theme="dark"] .av--violet { background: #2c2438; color: #bda6e8; }
.detail { padding: 20px 24px; display: flex; flex-direction: column; gap: 14px; min-width: 0; }
.detail-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; }
.detail-head h4 { margin: 0; font-family: "Instrument Serif", serif; font-weight: 400; font-size: 32px; line-height: 1.02; color: var(--ink-strong); }
.detail-head p { margin: 5px 0 0; font-size: 13px; color: var(--muted); }
.detail-row { display: flex; flex-direction: column; gap: 7px; }
.detail-label { font-family: "JetBrains Mono", monospace; font-size: 10.5px; letter-spacing: 0.11em; text-transform: uppercase; color: var(--muted); }
.chips { display: flex; flex-wrap: wrap; gap: 7px; }
.perm-grid { display: grid; grid-template-columns: 1fr 1fr; gap: 7px; }
.perm { font-family: "JetBrains Mono", monospace; font-size: 12px; padding: 8px 10px; border: 1px solid var(--line); border-radius: 9px; background: var(--surface-2); color: var(--ink); white-space: nowrap; }
`;

const trailCss = `
.trail-meta { display: grid; grid-template-columns: repeat(4, 1fr); border-bottom: 1px solid var(--line); }
.trail-meta > div { padding: 16px 20px; border-right: 1px solid var(--line); display: flex; flex-direction: column; gap: 5px; }
.trail-meta > div:last-child { border-right: 0; }
.trail-meta span { font-family: "JetBrains Mono", monospace; font-size: 10.5px; letter-spacing: 0.11em; text-transform: uppercase; color: var(--muted); }
.trail-meta strong { font-size: 16px; font-weight: 600; color: var(--ink); }
.log { padding: 16px 20px; display: flex; flex-direction: column; gap: 9px; border-bottom: 1px solid var(--line); background: var(--code-bg); }
.log-line { display: flex; align-items: center; gap: 12px; white-space: nowrap; }
.log-time { font-family: "JetBrains Mono", monospace; font-size: 12px; color: var(--muted); flex: none; }
.log-event { font-family: "JetBrains Mono", monospace; font-size: 11.5px; padding: 4px 8px; border-radius: 6px; background: var(--pill-bg); color: var(--muted); flex: none; }
.log-event--green { background: var(--success-bg); color: var(--success); }
.log-event--accent { background: var(--accent-soft); color: var(--accent); }
.log-detail { font-family: "JetBrains Mono", monospace; font-size: 13px; color: var(--ink); overflow: hidden; text-overflow: ellipsis; }
.log-detail b { font-weight: 600; color: var(--ink-strong); }
`;

const workflowCss = `
.wf-meta { display: flex; flex-wrap: wrap; gap: 8px; padding: 18px 18px 0; }
`;

/* ---------------------------------------------------------------- assets */

const assets = [
  /* 1. Open Graph / link preview, 1200x630 */
  {
    id: "og-image",
    width: 1200,
    height: 630,
    theme: "light",
    landingCopy: true,
    css: `
      .frame { padding: 44px 52px 36px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .main { display: flex; align-items: center; gap: 44px; flex: 1; padding: 20px 0 14px; }
      .copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 16px; }
      .display { font-size: 67px; line-height: 0.98; }
      .display em { display: inline; }
      .lede { font-size: 19px; max-width: 620px; }
      .side { width: 420px; flex: none; }
      .side .window { border-radius: 16px; }
      .side .window-chrome { height: 40px; padding: 0 14px; font-size: 11.5px; }
      .side .steps { padding: 13px; gap: 8px; }
      .side .step { padding: 10px 11px; gap: 10px; border-radius: 10px; }
      .side .step-copy strong { font-size: 13px; }
      .side .step-copy span { font-size: 11.5px; }
      .side .step-kind { font-size: 10px; }
      .side .step-mark { width: 20px; height: 20px; font-size: 10px; }
      .side .result { margin: 0 13px 13px; padding: 10px 12px; font-size: 12.5px; gap: 9px; }
      .foot { align-items: center; gap: 16px; }
      .snippet { --snippet-size: 15px; padding: 11px 14px; }
      .foot-note { font-family: "JetBrains Mono", monospace; font-size: 12px; color: var(--muted); white-space: nowrap; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(32)}
        <span class="pill pill--accent">Local-first · Self-hosted · AI optional</span>
      </div>
      <div class="main">
        <div class="copy">
          <span class="eyebrow"><span class="dot"></span>Workforce24 Teams</span>
          <h1 class="display"><em>Multiplayer</em> AI Teams Framework</h1>
          <p class="lede">People and AI members in one shared team. Give each AI member scoped apps, skills, and permissions. Run AI or app-only workflows — and review every step together.</p>
        </div>
        <div class="side">
          <div class="window">
            ${windowChrome("workflows/bug-ticket-triage", "Succeeded")}
            <div class="steps">
              ${step({ app: "HubSpot", title: "Fetch ticket &amp; recent comments", kind: "hubspot.get_ticket" })}
              ${step({ app: "GitHub", title: "Search repo for matching code", kind: "github.search_code" })}
              ${step({ app: "AI · Software Engineer", title: "Triage root cause &amp; repro plan", kind: "ai.run", ai: true })}
              ${step({ app: "Slack", title: "Post brief to #development", kind: "slack.send_channel" })}
            </div>
            <div class="result"><span class="step-mark">✓</span><span><strong>Run succeeded</strong> — 4 / 4 steps, 1 AI step.</span></div>
          </div>
        </div>
      </div>
      <div class="foot">
        <span class="snippet"><span class="prompt">$</span> ${INSTALL_CMD}</span>
        <span class="foot-note">One line · Docker Desktop · Encrypted state</span>
      </div>
    </div>`,
  },

  /* 2. X / Twitter launch card, 1600x900 */
  {
    id: "x-card-1600x900",
    width: 1600,
    height: 900,
    theme: "dark",
    css: `
      .frame { padding: 60px 72px 52px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .main { display: grid; grid-template-columns: 1.04fr 0.96fr; align-items: center; gap: 64px; flex: 1; padding: 20px 0 12px; }
      .copy { display: flex; flex-direction: column; gap: 24px; min-width: 0; }
      .display { font-size: 92px; line-height: 0.97; }
      .lede { font-size: 22px; max-width: 640px; line-height: 1.42; }
      .tag-row { display: flex; flex-wrap: wrap; gap: 10px; }
      .tag-row .chip { font-size: 14px; padding: 9px 13px; border-radius: 999px; }
      .side { display: flex; flex-direction: column; gap: 16px; min-width: 0; }
      .side .window-chrome { height: 48px; padding: 0 18px; font-size: 13px; }
      .side .steps { padding: 16px; gap: 9px; }
      .side .step { padding: 12px 13px; }
      .side .step-copy strong { font-size: 15.5px; }
      .side .step-copy span { font-size: 13px; }
      .side .step-kind { font-size: 11px; }
      .side .result { margin: 0 16px 16px; }
      .route { display: flex; align-items: center; gap: 12px; padding: 14px 18px; border: 1px solid var(--line); border-radius: 14px; background: var(--surface); box-shadow: var(--shadow-soft); }
      .route-label { font-family: "JetBrains Mono", monospace; font-size: 11px; letter-spacing: 0.1em; text-transform: uppercase; color: var(--muted); flex: none; }
      .route-chain { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
      .route-node { font-family: "JetBrains Mono", monospace; font-size: 12.5px; padding: 6px 10px; border-radius: 8px; border: 1px solid var(--line); background: var(--surface-2); color: var(--ink); }
      .route-node--active { border-color: transparent; background: var(--accent-soft); color: var(--accent); font-weight: 600; }
      .route-arrow { color: var(--muted); font-size: 13px; }
      .foot { padding-top: 6px; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(38)}
        ${eyebrow("Workforce24 Teams · Multiplayer AI Teams Framework")}
      </div>
      <div class="main">
        <div class="copy">
          <h1 class="display"><em>Multiplayer</em> AI Teams Framework</h1>
          <p class="lede">People and AI members in one shared team. Give each AI member a provider, instructions, apps, skills, and permissions. Run AI or app-only workflows — and review every step together.</p>
          <div class="tag-row">
            <span class="chip chip--success">✓ Local-first</span>
            <span class="chip chip--success">✓ AI optional</span>
            <span class="chip chip--success">✓ Every step recorded</span>
          </div>
        </div>
        <div class="side">
          <div class="window">
            ${windowChrome("executions/EX-00128", "Completed")}
            <div class="steps">
              ${step({ app: "HubSpot", title: "Fetch ticket &amp; recent comments", kind: "hubspot.get_ticket" })}
              ${step({ app: "GitHub", title: "Search repo for matching code", kind: "github.search_code" })}
              ${step({ app: "AI · Software Engineer", title: "Summary, severity, repro checklist", kind: "ai.run", ai: true })}
              ${step({ app: "Slack", title: "Post triage brief to #development", kind: "slack.send_channel" })}
            </div>
            <div class="result"><span class="step-mark">✓</span><span><strong>Run succeeded</strong> — triage brief posted to #development.</span></div>
          </div>
          <div class="route">
            <span class="route-label">Model route</span>
            <span class="route-chain">
              <span class="route-node route-node--active">Cursor</span><span class="route-arrow">→</span>
              <span class="route-node">DeepSeek</span><span class="route-arrow">→</span>
              <span class="route-node">Local fallback</span>
            </span>
          </div>
        </div>
      </div>
      <div class="foot">
        <span class="snippet" style="--snippet-size:15px; padding:11px 15px;"><span class="prompt">$</span> ${INSTALL_CMD}</span>
        <span>${DOMAIN}</span>
      </div>
    </div>`,
  },

  /* 3. LinkedIn / Instagram square, 1080x1080 */
  {
    id: "linkedin-square-1080x1080",
    width: 1080,
    height: 1080,
    theme: "light",
    css: `
      .frame { padding: 72px 80px 58px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .headline { font-size: 112px; line-height: 0.97; margin-top: 52px; }
      .lede { font-size: 27px; max-width: 860px; margin-top: 24px; }
      .roles { margin-top: 34px; display: flex; flex-direction: column; gap: 12px; }
      .roles-label { font-family: "JetBrains Mono", monospace; font-size: 11.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
      .roles .chips { gap: 8px; }
      .roles .chip { font-size: 13.5px; padding: 9px 12px; border-radius: 999px; }
      .bottom { margin-top: auto; display: flex; flex-direction: column; gap: 24px; }
      .stats { display: grid; grid-template-columns: repeat(3, 1fr); gap: 14px; }
      .stat { border: 1px solid var(--line); border-radius: 16px; background: var(--surface); padding: 20px 22px; display: flex; flex-direction: column; gap: 4px; box-shadow: var(--shadow-soft); }
      .stat b { font-family: "Instrument Serif", serif; font-weight: 400; font-size: 50px; line-height: 1; color: var(--accent); }
      .stat span { font-size: 16px; color: var(--muted); line-height: 1.35; }
      .snippet { --snippet-size: 18px; align-self: flex-start; }
      .foot { margin-top: 0; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(36)}
        <span class="pill pill--accent">Self-hosted · AI optional</span>
      </div>
      <h1 class="display headline"><em>Multiplayer</em> AI Teams Framework</h1>
      <p class="lede">People and AI members in one shared team. Give each AI member a provider, instructions, apps, skills, and permissions — then run workflows that mix AI steps with app actions. Review every step together.</p>
      <div class="roles">
        <span class="roles-label">Ready-made roles in the catalog</span>
        <div class="chips">
          <span class="chip">Software Engineer</span>
          <span class="chip">Support Specialist</span>
          <span class="chip">Product Manager</span>
          <span class="chip">QA Engineer</span>
          <span class="chip">CEO</span>
          <span class="chip">COO</span>
          <span class="chip">CTO</span>
          <span class="chip">Sales</span>
          <span class="chip">HR</span>
          <span class="chip">Finance</span>
          <span class="chip chip--muted">+15 more</span>
        </div>
      </div>
      <div class="bottom">
        <div class="stats">
          <div class="stat"><b>9</b><span>real app integrations</span></div>
          <div class="stat"><b>35</b><span>ready-made workflow starters</span></div>
          <div class="stat"><b>0</b><span>model calls for app-only workflows</span></div>
        </div>
        <span class="snippet"><span class="prompt">$</span> ${INSTALL_CMD}</span>
        <div class="foot"><span>Multiplayer AI teams framework</span><span>${DOMAIN}</span></div>
      </div>
    </div>`,
  },

  /* 4. Story / Reel cover, 1080x1920 */
  {
    id: "story-1080x1920",
    width: 1080,
    height: 1920,
    theme: "dark",
    css: `
      .frame { padding: 240px 80px 260px; }
      .top { display: flex; align-items: center; justify-content: space-between; margin-bottom: 44px; }
      .display { font-size: 124px; line-height: 0.96; }
      .lede { font-size: 29px; max-width: 830px; margin-top: 24px; }
      .shot { margin-top: 44px; }
      .shot .window { border-radius: 26px; }
      .shot .window-chrome { height: 64px; padding: 0 24px; font-size: 16px; gap: 14px; }
      .shot .window-dots i { width: 12px; height: 12px; }
      .shot .pill { --pill-size: 15px; padding: 9px 14px; }
      .shot .steps { padding: 24px; gap: 14px; }
      .shot .step { padding: 19px 20px; gap: 15px; border-radius: 16px; }
      .shot .step-mark { width: 34px; height: 34px; font-size: 16px; }
      .shot .step-copy strong { font-size: 22px; }
      .shot .step-copy span { font-size: 18px; }
      .shot .step-kind { font-size: 14.5px; }
      .shot .result { margin: 0 24px 24px; padding: 18px 20px; font-size: 20px; gap: 14px; border-radius: 16px; }
      .shot .result .step-mark { width: 30px; height: 30px; font-size: 14px; }
      .ticks { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 28px; }
      .ticks .chip { font-size: 14px; padding: 10px 14px; border-radius: 999px; }
      .bottom { margin-top: auto; display: flex; flex-direction: column; gap: 22px; }
      .snippet { --snippet-size: 21px; padding: 18px 22px; border-radius: 16px; align-self: flex-start; }
      .cta-row { display: flex; align-items: center; gap: 16px; font-family: "JetBrains Mono", monospace; font-size: 17px; color: var(--muted); }
      .cta-row .arrow { width: 46px; height: 46px; border-radius: 50%; background: var(--accent); color: var(--accent-ink); display: grid; place-items: center; font-size: 22px; font-style: normal; }
      .cta-row strong { color: var(--ink); font-weight: 600; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(42)}
        <span class="pill pill--success">Local-first · AI optional</span>
      </div>
      <h1 class="display">One line to a running <em>team</em>.</h1>
      <p class="lede">AI team members with real apps, real permissions, and a recorded trail behind every run.</p>
      <div class="shot">
        <div class="window">
          ${windowChrome("workflows/bug-ticket-triage", "Succeeded")}
          <div class="steps">
            ${step({ app: "HubSpot", title: "Fetch ticket &amp; recent comments", kind: "hubspot.get_ticket" })}
            ${step({ app: "GitHub", title: "Search repo for matching code", kind: "github.search_code" })}
            ${step({ app: "AI · Software Engineer", title: "Triage root cause &amp; repro plan", kind: "ai.run", ai: true })}
            ${step({ app: "Slack", title: "Post triage brief to #development", kind: "slack.send_channel" })}
          </div>
          <div class="result"><span class="step-mark">✓</span><span><strong>Run succeeded</strong> — 4 / 4 steps, 1 AI step.</span></div>
        </div>
      </div>
      <div class="ticks">
        <span class="chip chip--success">✓ Self-hosted</span>
        <span class="chip chip--success">✓ AI optional</span>
        <span class="chip chip--success">✓ Every step recorded</span>
      </div>
      <div class="bottom">
        <span class="snippet"><span class="prompt">$</span> ${INSTALL_CMD}</span>
        <div class="cta-row"><span class="arrow">→</span><span><strong>Install locally</strong> · ${DOMAIN}</span></div>
      </div>
    </div>`,
  },

  /* 5. Profile header banner, 1500x500 */
  {
    id: "banner-1500x500",
    width: 1500,
    height: 500,
    theme: "light",
    css: `
      .frame { padding: 34px 56px 30px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .main { display: flex; align-items: center; gap: 48px; flex: 1; padding-left: 150px; padding-top: 6px; }
      .copy { flex: 1; min-width: 0; display: flex; flex-direction: column; gap: 12px; }
      .display { font-size: 58px; line-height: 0.98; }
      .lede { font-size: 17px; max-width: 540px; }
      .side { width: 480px; flex: none; }
      .side .window-chrome { height: 38px; padding: 0 14px; font-size: 11.5px; }
      .side .steps { padding: 12px; gap: 7px; }
      .side .step { padding: 9px 11px; gap: 10px; border-radius: 10px; }
      .side .step-copy strong { font-size: 13px; }
      .side .step-copy span { font-size: 11.5px; }
      .side .step-kind { font-size: 10px; }
      .side .step-mark { width: 20px; height: 20px; font-size: 10px; }
      .foot { padding-left: 150px; }
      .foot span:last-child { font-family: "JetBrains Mono", monospace; font-size: 12px; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(30)}
        <span class="pill pill--accent">Local-first · Self-hosted · AI optional</span>
      </div>
      <div class="main">
        <div class="copy">
          <h1 class="display"><em>Multiplayer</em> AI Teams Framework</h1>
          <p class="lede">People and AI members in one shared team — real apps, scoped permissions, and AI or app-only workflows with every step on record.</p>
        </div>
        <div class="side">
          <div class="window">
            ${windowChrome("workflows/pr-review-risk-brief", "Succeeded")}
            <div class="steps">
              ${step({ app: "GitHub", title: "Fetch open pull requests", kind: "github.list_prs" })}
              ${step({ app: "AI · Software Engineer", title: "Rank review order · flag risk", kind: "ai.run", ai: true })}
              ${step({ app: "Slack", title: "Post brief to #development", kind: "slack.send_channel" })}
            </div>
          </div>
        </div>
      </div>
      <div class="foot"><span>One line to a running team — AI optional, every step recorded.</span><span>${DOMAIN}</span></div>
    </div>`,
  },

  /* 6. Carousel slide 1 — Members, 1080x1080 */
  {
    id: "carousel-1-members",
    width: 1080,
    height: 1080,
    theme: "light",
    css: `
      ${memberWindowCss}
      .frame { padding: 60px 64px 54px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .display { font-size: 104px; margin-top: 36px; }
      .lede { font-size: 25px; max-width: 870px; margin-top: 18px; }
      .shot { margin-top: 32px; }
      .shot .window-chrome { height: 52px; font-size: 13.5px; padding: 0 20px; }
      .shot .member-body { grid-template-columns: 322px 1fr; }
      .shot .roster { padding: 18px 14px; gap: 6px; }
      .shot .roster-label { font-size: 11.5px; padding: 4px 12px 8px; }
      .shot .member-row { padding: 12px; gap: 12px; }
      .shot .member-row strong { font-size: 16px; }
      .shot .member-row em { font-size: 13px; }
      .shot .av { width: 40px; height: 40px; border-radius: 11px; font-size: 13px; }
      .shot .detail { padding: 21px 26px; gap: 13px; }
      .shot .detail-head h4 { font-size: 35px; }
      .shot .detail-head p { font-size: 14px; }
      .shot .detail-label { font-size: 11px; }
      .shot .chips { gap: 8px; }
      .shot .chip { font-size: 13.5px; padding: 8px 11px; }
      .shot .perm-grid { gap: 8px; }
      .shot .perm { font-size: 13px; padding: 9px 11px; }
      .foot { margin-top: auto; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(36)}
        ${eyebrow("01 / 05 · Members")}
      </div>
      <h1 class="display">Roles, not <em>chatbots</em>.</h1>
      <p class="lede">Define each member with a provider and model, instructions, apps, skills, and explicit tool permissions.</p>
      <div class="shot">${membersWindow()}</div>
      <div class="foot"><span>32 role templates in the catalog · Least privilege by default</span><span>${DOMAIN}</span></div>
    </div>`,
  },

  /* 7. Carousel slide 2 — Workflows, 1080x1080 */
  {
    id: "carousel-2-workflows",
    width: 1080,
    height: 1080,
    theme: "dark",
    css: `
      ${workflowCss}
      .frame { padding: 60px 64px 54px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .display { font-size: 92px; margin-top: 40px; }
      .lede { font-size: 23.5px; max-width: 840px; margin-top: 16px; }
      .shot { margin-top: 28px; }
      .shot .window-chrome { height: 48px; font-size: 13px; padding: 0 18px; }
      .shot .wf-meta { padding: 18px 20px 0; }
      .shot .wf-meta .chip { font-size: 13px; padding: 8px 11px; }
      .shot .steps { padding: 16px 20px; gap: 11px; }
      .shot .step { padding: 14px 15px; }
      .shot .step-copy strong { font-size: 17px; }
      .shot .step-copy span { font-size: 14.5px; }
      .shot .step-kind { font-size: 12px; }
      .shot .result { margin: 0 20px 20px; font-size: 15.5px; }
      .foot { margin-top: auto; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(36)}
        ${eyebrow("02 / 05 · Workflows")}
      </div>
      <h1 class="display">Workflows that <em>finish</em> the job.</h1>
      <p class="lede">Chain app actions and AI steps into repeatable processes. Run them from the UI, API, schedule, or webhook.</p>
      <div class="shot">
        <div class="window">
          ${windowChrome("workflows/bug-ticket-triage", "Succeeded")}
          <div class="wf-meta">
            <span class="chip chip--muted">Catalog workflow</span>
            <span class="chip chip--muted">Software Engineer</span>
            <span class="chip chip--accent">1 AI step</span>
          </div>
          <div class="steps">
            ${step({ app: "HubSpot", title: "Fetch ticket &amp; recent comments", kind: "hubspot.get_ticket" })}
            ${step({ app: "GitHub", title: "Search repo for matching code", kind: "github.search_code" })}
            ${step({ app: "AI · Software Engineer", title: "Summary, severity, repro checklist", kind: "ai.run", ai: true })}
            ${step({ app: "Slack", title: "Post triage brief to #development", kind: "slack.send_channel" })}
          </div>
          <div class="result"><span class="step-mark">✓</span><span><strong>Triage brief delivered</strong> — likely files and reproduction steps posted to Slack.</span></div>
        </div>
      </div>
      <div class="foot"><span>UI · API · Webhooks · Schedules</span><span>4 / 4 steps succeeded</span></div>
    </div>`,
  },

  /* 8. Carousel slide 3 — Execution trail, 1080x1080 */
  {
    id: "carousel-3-trail",
    width: 1080,
    height: 1080,
    theme: "light",
    css: `
      ${trailCss}
      .frame { padding: 60px 64px 54px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .display { font-size: 92px; margin-top: 42px; }
      .lede { font-size: 23.5px; max-width: 850px; margin-top: 16px; }
      .shot { margin-top: 30px; }
      .shot .window-chrome { height: 52px; font-size: 13.5px; padding: 0 20px; }
      .shot .trail-meta > div { padding: 22px 22px; gap: 7px; }
      .shot .trail-meta span { font-size: 11px; }
      .shot .trail-meta strong { font-size: 20px; }
      .shot .log { padding: 22px; gap: 14px; }
      .shot .log-line { gap: 13px; }
      .shot .log-time { font-size: 14px; }
      .shot .log-event { font-size: 13px; padding: 6px 10px; }
      .shot .log-detail { font-size: 16px; }
      .shot .result { margin: 20px 22px 22px; padding: 17px 17px; font-size: 17px; }
      .points { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 18px; }
      .points .chip { font-size: 13px; padding: 9px 12px; border-radius: 999px; background: var(--surface-2); color: var(--muted); }
      .foot { margin-top: auto; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(36)}
        ${eyebrow("03 / 05 · Execution trail")}
      </div>
      <h1 class="display">Every run leaves a <em>trail</em>.</h1>
      <p class="lede">Trigger, steps, model route, tool calls, outputs, failures — recorded for every execution and easy to inspect.</p>
      <div class="shot">${trailWindow()}</div>
      <div class="points">
        <span class="chip">Trigger logged</span>
        <span class="chip">Model route &amp; token usage</span>
        <span class="chip">Step inputs, outputs &amp; failures</span>
      </div>
      <div class="foot"><span>Debug what broke · Improve the workflow</span><span>${DOMAIN}</span></div>
    </div>`,
  },

  /* 9. Carousel slide 4 — AI optional, 1080x1080 */
  {
    id: "carousel-4-ai-optional",
    width: 1080,
    height: 1080,
    theme: "dark",
    css: `
      ${workflowCss}
      .frame { padding: 60px 64px 54px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .display { font-size: 92px; margin-top: 40px; }
      .lede { font-size: 23.5px; max-width: 870px; margin-top: 16px; }
      .shot { margin-top: 28px; }
      .shot .window-chrome { height: 48px; font-size: 13px; padding: 0 18px; }
      .shot .wf-meta { padding: 18px 20px 0; }
      .shot .wf-meta .chip { font-size: 13px; padding: 8px 11px; }
      .shot .steps { padding: 16px 20px; gap: 11px; }
      .shot .step { padding: 14px 15px; }
      .shot .step-copy strong { font-size: 17px; }
      .shot .step-copy span { font-size: 14.5px; }
      .shot .result { margin: 0 20px 20px; font-size: 15.5px; }
      .route { margin-top: 18px; padding: 18px 20px; border: 1px solid var(--line); border-radius: 16px; background: var(--surface); box-shadow: var(--shadow-soft); display: flex; flex-direction: column; gap: 11px; }
      .route-label { font-family: "JetBrains Mono", monospace; font-size: 10.5px; letter-spacing: 0.12em; text-transform: uppercase; color: var(--muted); }
      .route-chain { display: flex; align-items: center; gap: 9px; flex-wrap: wrap; }
      .route-node { font-family: "JetBrains Mono", monospace; font-size: 13px; padding: 8px 11px; border-radius: 9px; border: 1px solid var(--line); background: var(--surface-2); color: var(--ink); }
      .route-node--active { border-color: transparent; background: var(--accent-soft); color: var(--accent); font-weight: 600; }
      .route-arrow { color: var(--muted); font-size: 13px; }
      .foot { margin-top: auto; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(36)}
        ${eyebrow("04 / 05 · AI optional")}
      </div>
      <h1 class="display">Deterministic first. <em>AI</em> where it helps.</h1>
      <p class="lede">App-only workflows run with zero model calls. Add an AI step only where judgment matters — then route it across your providers.</p>
      <div class="shot">
        <div class="window">
          ${windowChrome("workflows/hubspot-update-ticket", "Succeeded")}
          <div class="wf-meta">
            <span class="chip chip--muted">HubSpot app pack</span>
            <span class="chip chip--muted">App-only</span>
            <span class="chip chip--success">0 AI steps</span>
          </div>
          <div class="steps">
            ${step({ app: "HubSpot", title: "Fetch ticket by ID", kind: "hubspot.get_ticket" })}
            ${step({ app: "HubSpot", title: "Set stage &amp; optional priority", kind: "hubspot.update_ticket" })}
          </div>
          <div class="result"><span class="step-mark">✓</span><span><strong>Moves a ticket to the next pipeline stage</strong> — zero model calls.</span></div>
        </div>
        <div class="route">
          <span class="route-label">When an AI step does run · provider priority</span>
          <div class="route-chain">
            <span class="route-node route-node--active">Cursor</span><span class="route-arrow">→</span>
            <span class="route-node">OpenAI</span><span class="route-arrow">→</span>
            <span class="route-node">Anthropic</span><span class="route-arrow">→</span>
            <span class="route-node">DeepSeek</span><span class="route-arrow">→</span>
            <span class="route-node">Local fallback</span>
          </div>
        </div>
      </div>
      <div class="foot"><span>Models are a step, not the product</span><span>${DOMAIN}</span></div>
    </div>`,
  },

  /* 10. Carousel slide 5 — Local-first & guardrails, 1080x1080 */
  {
    id: "carousel-5-local-first",
    width: 1080,
    height: 1080,
    theme: "light",
    css: `
      .frame { padding: 60px 64px 54px; }
      .top { display: flex; align-items: center; justify-content: space-between; }
      .display { font-size: 88px; margin-top: 40px; }
      .lede { font-size: 23.5px; max-width: 850px; margin-top: 16px; }
      .cards { margin-top: 30px; display: grid; grid-template-columns: 1fr 1fr; gap: 16px; }
      .card { border: 1px solid var(--line); border-radius: 18px; background: var(--surface); padding: 26px 28px; display: flex; flex-direction: column; gap: 12px; box-shadow: var(--shadow-soft); min-height: 206px; }
      .card-top { display: flex; align-items: center; gap: 12px; }
      .icon-box { width: 46px; height: 46px; border-radius: 12px; background: var(--accent-soft); color: var(--accent); display: grid; place-items: center; flex: none; }
      .card h3 { margin: 0; font-size: 22px; font-weight: 600; letter-spacing: -0.01em; color: var(--ink-strong); }
      .card p { margin: 0; font-size: 16.5px; line-height: 1.45; color: var(--muted); }
      .card code { font-family: "JetBrains Mono", monospace; font-size: 0.88em; background: var(--code-bg); border-radius: 5px; padding: 1px 4px; color: var(--code-ink); }
      .strip { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 20px; }
      .strip .chip { font-size: 12.5px; padding: 9px 12px; border-radius: 999px; background: var(--surface-2); color: var(--muted); }
      .strip .chip--accent { background: var(--accent-soft); color: var(--accent); }
      .cta-line { display: flex; align-items: center; gap: 16px; margin-top: 22px; }
      .cta-line .snippet { --snippet-size: 14px; padding: 11px 15px; border-radius: 11px; }
      .cta-note { font-size: 13.5px; color: var(--muted); }
      .foot { margin-top: auto; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(36)}
        ${eyebrow("05 / 05 · Local-first")}
      </div>
      <h1 class="display">Your stack. Your data. <em>Your files.</em></h1>
      <p class="lede">One self-hosted service: Node, SQLite, and plain YAML you can read, review, and version in Git.</p>
      <div class="cards">
        <div class="card">
          <div class="card-top"><span class="icon-box">${icon("shield")}</span><h3>Encrypted at rest</h3></div>
          <p>Every credential is stored as an AES-256-GCM envelope. Reads fail closed when the key is missing or wrong.</p>
        </div>
        <div class="card">
          <div class="card-top"><span class="icon-box">${icon("sandbox")}</span><h3>Sandboxed workspaces</h3></div>
          <p>Member file tools stay in each member's workspace. Shell commands run in an OS sandbox, state out of reach.</p>
        </div>
        <div class="card">
          <div class="card-top"><span class="icon-box">${icon("lock")}</span><h3>Plain YAML in Git</h3></div>
          <p>Members, skills, and workflows live as files under <code>team/</code> and <code>catalog/</code> — no vendor lock-in.</p>
        </div>
        <div class="card">
          <div class="card-top"><span class="icon-box">${icon("key")}</span><h3>Loopback and login</h3></div>
          <p>The portal binds to 127.0.0.1 behind signed sessions, 2FA, passkeys, SSO, and RBAC. Webhooks have their own auth.</p>
        </div>
      </div>
      <div class="strip">
        <span class="chip chip--accent">Built-in guardrails</span>
        <span class="chip">AES-256-GCM</span>
        <span class="chip">OS sandbox</span>
        <span class="chip">TOTP 2FA</span>
        <span class="chip">WebAuthn passkeys</span>
        <span class="chip">OIDC SSO</span>
        <span class="chip">RBAC</span>
      </div>
      <div class="cta-line">
        <span class="snippet"><span class="prompt">$</span> ${INSTALL_CMD}</span>
        <span class="cta-note">One line · needs Docker Desktop</span>
      </div>
      <div class="foot"><span>No external database or queue · Docker Compose included</span><span>${DOMAIN}</span></div>
    </div>`,
  },

  /* 11. Carousel slide 6 — CTA, 1080x1080 */
  {
    id: "carousel-6-cta",
    width: 1080,
    height: 1080,
    theme: "dark",
    css: `
      .frame { padding: 64px 72px 58px; align-items: flex-start; }
      .top { display: flex; align-items: center; justify-content: space-between; width: 100%; }
      .mid { margin: auto 0; display: flex; flex-direction: column; gap: 24px; width: 100%; }
      .display { font-size: 112px; line-height: 0.96; }
      .lede { font-size: 25px; max-width: 820px; }
      .snippet { --snippet-size: 21px; padding: 17px 21px; border-radius: 15px; margin-top: 6px; align-self: flex-start; }
      .features { display: flex; flex-wrap: wrap; gap: 9px; margin-top: 6px; }
      .features .chip { font-size: 13px; padding: 9px 12px; border-radius: 999px; }
      .foot { margin-top: auto; width: 100%; }
      .foot a { color: var(--ink); text-decoration: none; }
    `,
    body: () => `<div class="frame">
      <div class="top">
        ${brand(38)}
        <span class="pill pill--success">One line install</span>
      </div>
      <div class="mid">
        <span class="eyebrow"><span class="dot"></span>Workforce24 Teams</span>
        <h1 class="display">One line to a running <em>team</em>.</h1>
        <p class="lede">AI team members with real apps, real permissions, and a recorded trail behind every run. Install locally — AI optional.</p>
        <span class="snippet"><span class="prompt">$</span> ${INSTALL_CMD}</span>
        <div class="features">
          <span class="chip chip--success">✓ Self-hosted</span>
          <span class="chip chip--success">✓ AI optional</span>
          <span class="chip chip--success">✓ Open files</span>
          <span class="chip chip--success">✓ Every step recorded</span>
        </div>
      </div>
      <div class="foot"><span>Needs Docker Desktop · macOS or Linux</span><span>${DOMAIN}</span></div>
    </div>`,
  },

  /* 12. App / avatar logo tile, 512x512 with transparent corners */
  {
    id: "logo-tile-512",
    width: 512,
    height: 512,
    theme: "light",
    transparent: true,
    extraBodyClass: "tile-page",
    css: `
      body.tile-page { background: transparent !important; }
      body.tile-page::before, body.tile-page::after { display: none; }
      .tile { position: relative; z-index: 1; width: 512px; height: 512px; border-radius: 118px;
        background: linear-gradient(155deg, #ffffff 0%, #f2f5ef 100%);
        border: 2px solid #e6e9e3;
        box-shadow: inset 0 3px 0 rgba(255, 255, 255, 0.9), inset 0 -10px 24px rgba(63, 97, 72, 0.06);
        display: grid; place-items: center; }
      .tile svg { display: block; }
    `,
    body: () => `<div class="tile">
      <svg viewBox="0 0 28 28" width="330" height="330" aria-hidden="true">
        <rect x="1" y="1" width="26" height="26" rx="8" fill="#f0f3ee" stroke="#e2e6df" stroke-width="0.6"/>
        <path d="M9.2 19.6 14 8.2l4.8 11.4M11 16.1h6" fill="none" stroke="#101010" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"/>
        <circle cx="21.4" cy="7.2" r="2" fill="#3f6148"/>
      </svg>
    </div>`,
  },
];

/* --------------------------------------------------------------- rendering */

const htmlById = new Map();
for (const asset of assets) {
  const html = page({
    width: asset.width,
    height: asset.height,
    theme: asset.theme,
    css: asset.css,
    extraBodyClass: asset.extraBodyClass || "",
    body: asset.body(),
  })
    .replaceAll("{{DOMAIN}}", DOMAIN)
    .replaceAll("{{INSTALL_CMD}}", INSTALL_CMD)
    .replace('"__ID__"', JSON.stringify(asset.id));
  htmlById.set(asset.id, html);
}

const baseCss = await readFile(path.join(graphicsDir, "src", "base.css"));

const server = createServer((req, res) => {
  const url = new URL(req.url, "http://127.0.0.1");
  if (url.pathname === "/health") {
    res.writeHead(200, { "content-type": "text/plain" });
    res.end("ok");
    return;
  }
  if (url.pathname === "/graphics/src/base.css") {
    res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
    res.end(baseCss);
    return;
  }
  if (url.pathname.startsWith("/fonts/")) {
    const file = path.join(marketingDir, "fonts", path.basename(url.pathname));
    if (!existsSync(file)) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "font/woff2" });
    createReadStreamInto(file, res);
    return;
  }
  if (url.pathname.startsWith("/render/")) {
    const id = url.pathname.slice("/render/".length);
    const html = htmlById.get(id);
    if (!html) {
      res.writeHead(404);
      res.end("not found");
      return;
    }
    res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
    res.end(html);
    return;
  }
  res.writeHead(404);
  res.end("not found");
});

function createReadStreamInto(file, res) {
  import("node:fs").then(({ createReadStream }) => {
    createReadStream(file).pipe(res);
  });
}

const chromeCandidates = [
  process.env.CHROME_PATH,
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/Applications/Chromium.app/Contents/MacOS/Chromium",
  "/usr/bin/google-chrome",
  "/usr/bin/chromium",
  "/usr/bin/chromium-browser",
].filter(Boolean);

const chromePath = chromeCandidates.find((candidate) => existsSync(candidate));
if (!chromePath) {
  console.error("No Chrome/Chromium found. Set CHROME_PATH to render marketing graphics.");
  process.exit(1);
}

await mkdir(outDir, { recursive: true });

const selected = assets.filter((asset) => !only || asset.id.includes(only));
if (!selected.length) {
  console.error(`No assets matched --only ${only}`);
  process.exit(1);
}

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const userDataDir = path.join(tmpdir(), `workforce24-render-${process.pid}`);

function screenshot(asset) {
  const outPath = path.join(outDir, `${asset.id}.png`);
  const url = `http://127.0.0.1:${port}/render/${asset.id}`;
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--force-device-scale-factor=1",
    `--window-size=${asset.width},${asset.height}`,
    "--virtual-time-budget=5000",
    `--user-data-dir=${userDataDir}`,
    "--screenshot=" + outPath,
  ];
  if (asset.transparent) args.push("--default-background-color=00000000");
  args.push(url);

  return new Promise((resolve, reject) => {
    const child = spawn(chromePath, args, { stdio: ["ignore", "ignore", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0 || !existsSync(outPath)) {
        reject(new Error(`Chrome failed for ${asset.id} (exit ${code}):\n${stderr.slice(-800)}`));
        return;
      }
      resolve(outPath);
    });
  });
}

function audit(asset) {
  const url = `http://127.0.0.1:${port}/render/${asset.id}`;
  const args = [
    "--headless=new",
    "--disable-gpu",
    "--hide-scrollbars",
    "--mute-audio",
    "--no-first-run",
    "--no-default-browser-check",
    "--disable-extensions",
    "--disable-background-networking",
    "--force-device-scale-factor=1",
    `--window-size=${asset.width},${asset.height}`,
    "--virtual-time-budget=5000",
    `--user-data-dir=${userDataDir}`,
    "--dump-dom",
    url,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(chromePath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => (stdout += chunk));
    child.stderr.on("data", (chunk) => (stderr += chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code !== 0) {
        reject(new Error(`Chrome audit failed for ${asset.id} (exit ${code}):\n${stderr.slice(-800)}`));
        return;
      }
      const match = stdout.match(/data-audit="([^"]+)"/);
      if (!match) {
        reject(new Error(`No audit report produced for ${asset.id}`));
        return;
      }
      resolve(JSON.parse(decodeURIComponent(match[1])));
    });
  });
}

try {
  if (auditMode) {
    let failed = 0;
    for (const asset of selected) {
      const report = await audit(asset);
      if (process.env.DEBUG_AUDIT) console.log(JSON.stringify(report));
      const status = report.issues.length ? "ISSUES" : "ok";
      const headline = report.display ? ` · headline ${report.display.fontSize}px / ${report.display.lines} lines` : "";
      console.log(`${asset.id} (${asset.width}×${asset.height}): ${status}${headline}`);
      if (report.issues.length) {
        failed++;
        for (const issue of report.issues) console.log(`  - ${issue}`);
      }
    }
    if (failed) process.exitCode = 1;
  } else {
    for (const asset of selected) {
      const outPath = await screenshot(asset);
      console.log(`rendered ${asset.id}.png (${asset.width}×${asset.height})`);
      if (asset.landingCopy) {
        await cp(outPath, path.join(landingDir, "og-image.png"));
        console.log("  copied → teams-app/ui/public/landing/og-image.png");
      }
    }
  }
} finally {
  server.close();
  await rm(userDataDir, { recursive: true, force: true }).catch(() => {});
}
