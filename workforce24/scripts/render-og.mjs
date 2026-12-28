/**
 * Render the 1200x630 Open Graph image for the Workforce24 main site.
 *
 * Requires Google Chrome (or CHROME_PATH). No npm dependencies.
 * Usage: node scripts/render-og.mjs
 */

import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const SITE_DIR = resolve(fileURLToPath(new URL("..", import.meta.url)));
const OUT = join(SITE_DIR, "og-image.png");

function fontData(file) {
  return `data:font/woff2;base64,${readFileSync(join(SITE_DIR, "fonts", file)).toString("base64")}`;
}

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<style>
  @font-face { font-family: "Inter"; src: url("${fontData("Inter-var.woff2")}") format("woff2"); font-weight: 100 900; }
  @font-face { font-family: "Instrument Serif"; src: url("${fontData("InstrumentSerif-400.woff2")}") format("woff2"); font-weight: 400; }
  @font-face { font-family: "Instrument Serif"; src: url("${fontData("InstrumentSerif-400-italic.woff2")}") format("woff2"); font-weight: 400; font-style: italic; }
  @font-face { font-family: "JetBrains Mono"; src: url("${fontData("JetBrainsMono-var.woff2")}") format("woff2"); font-weight: 100 800; }
  * { box-sizing: border-box; }
  html, body { margin: 0; width: 1200px; height: 630px; overflow: hidden; }
  body {
    font-family: "Inter", sans-serif;
    color: #101010;
    background:
      radial-gradient(560px 400px at 92% -10%, rgba(63, 97, 72, 0.15), transparent 70%),
      radial-gradient(460px 380px at 0% 108%, rgba(187, 99, 59, 0.09), transparent 72%),
      #fcfcfc;
    position: relative;
  }
  .dots {
    position: absolute; inset: 0;
    background-image: radial-gradient(#dfe4dc 1.2px, transparent 1.2px);
    background-size: 28px 28px;
    opacity: 0.6;
    mask-image: radial-gradient(75% 75% at 50% 45%, transparent 25%, #000 100%);
  }
  .frame { position: relative; z-index: 1; height: 100%; padding: 48px 58px 44px; display: flex; flex-direction: column; }
  .top { display: flex; align-items: center; justify-content: space-between; }
  .brand { display: inline-flex; align-items: center; gap: 10px; }
  .brand-name { font-family: "Instrument Serif", serif; font-size: 34px; line-height: 1; color: #050505; }
  .pill {
    font-family: "JetBrains Mono", monospace; font-size: 11px; font-weight: 600;
    letter-spacing: 0.1em; text-transform: uppercase; color: #3f6148;
    background: #e8f1e9; border-radius: 999px; padding: 8px 12px; line-height: 1;
  }
  .main { flex: 1; display: flex; align-items: center; gap: 46px; padding-top: 8px; }
  .copy { flex: 1.08; min-width: 0; }
  .eyebrow { font-family: "JetBrains Mono", monospace; font-size: 12px; font-weight: 600; letter-spacing: 0.12em; text-transform: uppercase; color: #6e7770; display: flex; align-items: center; gap: 9px; margin-bottom: 16px; }
  .eyebrow i { width: 7px; height: 7px; border-radius: 50%; background: #3f6148; box-shadow: 0 0 0 3px #e8f1e9; }
  h1 { margin: 0; font-family: "Instrument Serif", serif; font-weight: 400; font-size: 68px; line-height: 0.95; letter-spacing: -0.02em; color: #050505; }
  h1 em { font-style: italic; color: #3f6148; }
  p { margin: 20px 0 0; font-size: 18px; line-height: 1.5; color: #6e7770; max-width: 530px; }
  p strong { color: #101010; font-weight: 600; }
  .panel { width: 430px; flex: none; background: #fff; border: 1px solid #e9ebe6; border-radius: 22px; padding: 22px; box-shadow: 0 2px 4px rgba(16,24,16,0.04), 0 26px 60px rgba(16,24,16,0.12); transform: rotate(-1.4deg); }
  .panel-title { font-family: "Instrument Serif", serif; font-size: 28px; line-height: 1; color: #050505; margin: 0 0 15px; }
  .opt { display: flex; align-items: center; gap: 12px; padding: 14px; border: 1px solid #e9ebe6; border-radius: 14px; background: #fff; }
  .opt + .opt { margin-top: 10px; }
  .opt--teams { border-color: rgba(63, 97, 72, 0.35); background: linear-gradient(150deg, #e8f1e9, #ffffff 72%); }
  .mark { width: 40px; height: 40px; border-radius: 11px; background: #f4f6f2; border: 1px solid #e9ebe6; display: grid; place-items: center; font-family: "JetBrains Mono", monospace; font-size: 13px; font-weight: 700; color: #101010; flex: none; }
  .opt--teams .mark { background: #3f6148; border-color: transparent; color: #fff; }
  .opt strong { display: block; font-size: 17px; color: #050505; }
  .opt span { display: block; font-size: 12px; color: #6e7770; line-height: 1.35; margin-top: 2px; }
  .tag { margin-left: auto; font-family: "JetBrains Mono", monospace; font-size: 9px; font-weight: 600; letter-spacing: 0.06em; text-transform: uppercase; padding: 5px 7px; border-radius: 6px; background: #f4f6f2; border: 1px solid #e9ebe6; color: #6e7770; white-space: nowrap; }
  .opt--teams .tag { background: #e8f1e9; border-color: transparent; color: #3f6148; }
  .panel-foot { display: flex; align-items: center; justify-content: space-between; margin-top: 16px; padding-top: 14px; border-top: 1px solid #e9ebe6; font-family: "JetBrains Mono", monospace; font-size: 10px; color: #6e7770; }
  .panel-foot b { color: #3f6148; font-weight: 600; }
  .foot { display: flex; align-items: center; justify-content: space-between; font-family: "JetBrains Mono", monospace; font-size: 11px; letter-spacing: 0.04em; color: #6e7770; }
  .foot strong { color: #101010; }
</style>
</head>
<body>
  <div class="dots"></div>
  <div class="frame">
    <div class="top">
      <span class="brand">
        <svg width="34" height="34" viewBox="0 0 28 28" aria-hidden="true">
          <rect x="1" y="1" width="26" height="26" rx="8" fill="#f6f6f8" stroke="#e4e8e1" />
          <path d="M9.2 19.6 14 8.2l4.8 11.4M11 16.1h6" fill="none" stroke="#090a0c" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" />
          <circle cx="21.4" cy="7.2" r="2" fill="#1bc65c" />
        </svg>
        <span class="brand-name">Workforce24</span>
      </span>
      <span class="pill">Agents &amp; Teams</span>
    </div>
    <div class="main">
      <div class="copy">
        <div class="eyebrow"><i></i>One platform · Two ways to work</div>
        <h1>The operating system that <em>agents and teams</em> run on.</h1>
        <p><strong>Agents</strong> for separate AI agents. <strong>Teams</strong> for agents working together with workflows, guardrails, and proof.</p>
      </div>
      <div class="panel">
        <div class="panel-title">One platform.<br />Two ways to work.</div>
        <div class="opt">
          <span class="mark">A</span>
          <span><strong>Workforce24 Agents</strong><span>Cloud-hosted separate AI agents</span></span>
          <span class="tag">Start here</span>
        </div>
        <div class="opt opt--teams">
          <span class="mark">T</span>
          <span><strong>Workforce24 Teams</strong><span>Team Chat, workflows &amp; execution trails</span></span>
          <span class="tag">Cloud or local</span>
        </div>
        <div class="panel-foot"><span>Same platform · same agents</span><b>Agents → Teams</b></div>
      </div>
    </div>
    <div class="foot"><span><strong>workforce24.dev</strong> · The operating system that agents and teams run on</span><span>AI optional · Git-native</span></div>
  </div>
</body>
</html>`;

const chrome = process.env.CHROME_PATH || "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const dir = mkdtempSync(join(tmpdir(), "workforce24-og-"));
const page = join(dir, "og.html");
writeFileSync(page, html);

try {
  execFileSync(
    chrome,
    [
      "--headless=new",
      "--disable-gpu",
      "--hide-scrollbars",
      "--force-device-scale-factor=1",
      "--window-size=1200,630",
      `--screenshot=${OUT}`,
      `file://${page}`,
    ],
    { stdio: "pipe" },
  );
  console.log(`Wrote ${OUT}`);
} finally {
  rmSync(dir, { recursive: true, force: true });
}
