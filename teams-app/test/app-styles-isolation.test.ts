import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { catalogAppsRoot, projectRoot } from "../bot/lib/paths.js";

/**
 * App UI stylesheets are optional: an app ships `ui/styles.css` only when it
 * owns real app-specific selectors. Core `ui/client/styles/*.css` must stay
 * app-agnostic so integrations remain self-contained and their CSS cannot
 * silently depend on or drift with the core shell.
 */

const CORE_STYLES_DIR = join(projectRoot, "ui", "client", "styles");
const CORE_UI_DIR = join(projectRoot, "ui");
const GENERIC_PREFIXES = [
  "member-app-", // shared member-app shell primitives in core styles
];
const STATE_CLASS_RE = /^(is|has|was|should|can|no)-/i;
const SHORT_NAMESPACES: Record<string, string[]> = {
  github: ["gh"],
  twilio: ["tw"],
  elevenlabs: ["el"],
};

function stripCssComments(css: string): string {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function classTokens(css: string): Set<string> {
  const tokens = new Set<string>();
  for (const match of stripCssComments(css).matchAll(/\.([a-zA-Z][a-zA-Z0-9_-]*)/g)) {
    tokens.add(match[1]);
  }
  return tokens;
}

function listCatalogAppIds(): string[] {
  if (!existsSync(catalogAppsRoot)) return [];
  return readdirSync(catalogAppsRoot, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && existsSync(join(catalogAppsRoot, entry.name, "app.yaml")))
    .map((entry) => entry.name)
    // Parallel suites install transient "*-fixture" apps into catalog/apps.
    .filter((id) => !id.endsWith("-fixture"));
}

function readAppUiText(appId: string): string {
  const uiDir = join(catalogAppsRoot, appId, "ui");
  if (!existsSync(uiDir)) return "";
  return readdirSync(uiDir, { withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(js|ts)$/.test(entry.name))
    .map((entry) => readFileSync(join(uiDir, entry.name), "utf8"))
    .join("\n");
}

function readCoreUiText(): string {
  const parts: string[] = [];
  const indexPath = join(CORE_UI_DIR, "public", "index.html");
  if (existsSync(indexPath)) parts.push(readFileSync(indexPath, "utf8"));
  const appDir = join(CORE_UI_DIR, "client", "app");
  if (existsSync(appDir)) {
    for (const file of readdirSync(appDir).filter((name) => name.endsWith(".js"))) {
      parts.push(readFileSync(join(appDir, file), "utf8"));
    }
  }
  const publicCoreDir = join(CORE_UI_DIR, "public", "core");
  if (existsSync(publicCoreDir)) {
    for (const file of readdirSync(publicCoreDir).filter((name) => name.endsWith(".js"))) {
      parts.push(readFileSync(join(publicCoreDir, file), "utf8"));
    }
  }
  return parts.join("\n");
}

function isAppNamespaced(token: string, appId: string): boolean {
  if (GENERIC_PREFIXES.some((prefix) => token.startsWith(prefix))) return false;
  if (STATE_CLASS_RE.test(token)) return false;
  if (token.startsWith("ws-")) return true;
  if (token.startsWith(`${appId}-`)) return true;
  return (SHORT_NAMESPACES[appId] || []).some((short) => token.startsWith(`${short}-`));
}

function detectCoreCssLeaks(
  file: string,
  css: string,
  tokenOwners: Map<string, Set<string>>,
  appIds: string[],
  appUi: Map<string, string>,
): string[] {
  const leaks: string[] = [];
  const stripped = stripCssComments(css);
  for (const appId of appIds) {
    if (stripped.includes(`data-team-app-config="${appId}"`)) {
      leaks.push(`${file} targets [data-team-app-config="${appId}"]`);
    }
  }
  for (const [token, owners] of tokenOwners) {
    // A token referenced by more than one app's UI is a shared primitive;
    // keep it in core instead of duplicating it across app stylesheets.
    const usedByApps = appIds.filter((id) => appUi.get(id)?.includes(token));
    if (usedByApps.length > 1) continue;
    const re = new RegExp(`\\.${token.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![A-Za-z0-9_-])`);
    if (re.test(stripped)) {
      leaks.push(`${file} defines app selector .${token} (owned by ${[...owners].join(", ")})`);
    }
  }
  return leaks;
}

function findLeakedAppTokens(): string[] {
  const appIds = listCatalogAppIds();
  const coreUi = readCoreUiText();
  const appUi = new Map(appIds.map((id) => [id, readAppUiText(id)]));
  const tokenOwners = new Map<string, Set<string>>();

  for (const appId of appIds) {
    const stylesPath = join(catalogAppsRoot, appId, "ui", "styles.css");
    if (!existsSync(stylesPath)) continue;
    for (const token of classTokens(readFileSync(stylesPath, "utf8"))) {
      if (token.length < 4 || !isAppNamespaced(token, appId)) continue;
      if (coreUi.includes(token)) continue; // core primitive that an app extends
      if (!tokenOwners.has(token)) tokenOwners.set(token, new Set());
      tokenOwners.get(token)!.add(appId);
    }
  }

  const leaks: string[] = [];
  for (const file of readdirSync(CORE_STYLES_DIR).filter((name) => name.endsWith(".css")).sort()) {
    const css = readFileSync(join(CORE_STYLES_DIR, file), "utf8");
    leaks.push(...detectCoreCssLeaks(file, css, tokenOwners, appIds, appUi));
  }
  return leaks;
}

describe("app stylesheet isolation", () => {
  it("does not define app-specific selectors in core CSS", () => {
    assert.deepEqual(
      findLeakedAppTokens(),
      [],
      "Move app-specific selectors into that app's ui/styles.css (or make the shared primitive app-neutral in core).",
    );
  });

  it("detects synthetic app selectors and app config attributes in core CSS", () => {
    const tokenOwners = new Map<string, Set<string>>([["ws-gh-context-bar", new Set(["github"])]]);
    const appUi = new Map<string, string>([["github", ""]]);
    const leaks = detectCoreCssLeaks(
      "99-synthetic.css",
      '.ws-gh-context-bar { color: red; }\n[data-team-app-config="github"] .mono { color: blue; }',
      tokenOwners,
      ["github"],
      appUi,
    );
    assert.deepEqual(leaks, [
      '99-synthetic.css targets [data-team-app-config="github"]',
      "99-synthetic.css defines app selector .ws-gh-context-bar (owned by github)",
    ]);
  });

  it("keeps each app's styles.css namespaced to that app", () => {
    const bad: string[] = [];
    for (const appId of listCatalogAppIds()) {
      const stylesPath = join(catalogAppsRoot, appId, "ui", "styles.css");
      if (!existsSync(stylesPath)) continue;
      const css = stripCssComments(readFileSync(stylesPath, "utf8"));
      for (const match of css.matchAll(/([^{}]+)\{/g)) {
        const selector = match[1].trim();
        if (!selector || selector.startsWith("@")) continue;
        const hasGlobal = selector
          .split(",")
          .map((part) => part.trim())
          .filter(Boolean)
          .some((part) => !/[.#\[]/.test(part));
        if (hasGlobal) bad.push(`${appId}/ui/styles.css has unscoped selector "${selector.replace(/\s+/g, " ")}"`);
      }
    }
    assert.deepEqual(bad, []);
  });
});
