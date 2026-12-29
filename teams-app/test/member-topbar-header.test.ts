import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset, readClientAppSource } from "../ui/client-source.js";

describe("member header in canvas top bar", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const css = () => readClientAsset("styles.css").text;

  it("mounts the member summary inside the canvas top bar", () => {
    const page = html();
    const topbarStart = page.indexOf('class="mw-canvas-topbar"');
    const topbarEnd = page.indexOf('class="detail-pages mw-canvas-pages"');
    assert.ok(topbarStart > 0 && topbarEnd > topbarStart, "top bar should precede the page canvas");
    const topbar = page.slice(topbarStart, topbarEnd);

    for (const id of [
      "mw-sidebar-toggle",
      "detail-avatar",
      "detail-name",
      "detail-description",
      "detail-apps",
      "mw-topbar-history-btn",
      "mw-topbar-settings-btn",
    ]) {
      assert.equal(topbar.includes(`id="${id}"`), true, `${id} should be in the canvas top bar`);
    }

    const copyStart = topbar.indexOf('class="mw-topbar-member-copy"');
    const subrowStart = topbar.indexOf('class="mw-topbar-member-subrow"');
    assert.ok(subrowStart > copyStart, "member meta should sit in its own subrow under the description");
    assert.ok(topbar.indexOf('id="detail-apps"') > subrowStart, "apps should sit in the member meta subrow");
    assert.equal(topbar.includes("detail-id-model"), false, "id/model text should not appear in the top bar");
    assert.equal(topbar.includes("mw-breadcrumb"), false, "breadcrumb text should not appear above the topbar actions");
  });

  it("places the mobile page dropdown under the CEO header inside the canvas", () => {
    const page = html();
    const topbarStart = page.indexOf('class="mw-canvas-topbar"');
    const barStart = page.indexOf('class="mw-mobile-section-bar"');
    const pagesStart = page.indexOf('class="detail-pages mw-canvas-pages"');
    const shellStart = page.indexOf('id="mw-shell"');
    assert.ok(barStart > shellStart, "section bar should live inside the member shell");
    assert.ok(barStart > topbarStart, "section bar should come after the member top bar");
    assert.ok(pagesStart > barStart, "section bar should come before the content pages");

    const styles = css();
    const mobileRules = styles.slice(
      styles.indexOf("@media (max-width: 900px) {\n  .mw-mobile-section-bar"),
    );
    assert.ok(mobileRules.length > 0, "member mobile section bar breakpoint should exist");
    assert.match(mobileRules, /^@media \(max-width: 900px\) \{\s*\.mw-mobile-section-bar\s*\{[^}]*flex-shrink: 0;/);
    assert.match(mobileRules, /\.mw-mobile-section-bar \.hs-section-select-wrap\s*\{[^}]*display: block;/);
  });

  it("removes the separate member hero block above the shell", () => {
    const page = html();
    assert.equal(page.includes("hs-record-hero"), false);
    const memberStart = page.indexOf('id="member-view"');
    const shellStart = page.indexOf('id="mw-shell"');
    const memberView = page.slice(memberStart, shellStart);
    assert.equal(memberView.includes("detail-hero"), false);
    assert.equal(memberView.includes("detail-name"), false);
    assert.equal(memberView.includes("detail-description"), false);
  });

  it("styles a spacious, easy-to-read member summary with responsive breakpoints", () => {
    const styles = css();
    assert.match(styles, /\.mw-canvas-topbar\s*\{[^}]*min-height: 108px;/);
    assert.match(styles, /\.mw-canvas-topbar\s*\{[^}]*padding: 20px 28px;/);
    assert.match(styles, /\.mw-topbar-member\s*\{[^}]*gap: 16px;/);
    assert.match(styles, /\.mw-topbar-avatar\s*\{[^}]*width: 52px;[^}]*height: 52px;/);
    assert.match(styles, /\.mw-topbar-member-name\s*\{[^}]*font-size: 1\.37rem;[^}]*letter-spacing: -0\.022em;/);
    assert.match(styles, /\.mw-topbar-member-desc\s*\{[^}]*font-size: 13\.5px;[^}]*-webkit-line-clamp: 2;/);
    assert.match(styles, /\.mw-topbar-member-subrow\s*\{/);
    assert.match(styles, /\.mw-topbar-apps\s*\{/);
    assert.equal(styles.includes(".mw-topbar-right .mw-breadcrumb"), false);
    assert.match(styles, /@media \(max-width: 1240px\)\s*\{\s*\.mw-topbar-apps\s*\{\s*display: none;/);
    assert.match(styles, /@media \(max-width: 1100px\)\s*\{\s*\.mw-topbar-member-desc\s*\{\s*display: none;/);
    assert.match(
      styles,
      /\.mw-topbar-member-desc,\s*\.mw-topbar-apps\s*\{\s*display: none;/,
    );
    assert.equal(styles.includes(".mw-topbar-member-id"), false);
  });
});

describe("member actions placement", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const css = () => readClientAsset("styles.css").text;

  it("removes the active pill and moves Duplicate into member settings above Delete", () => {
    const page = html();
    assert.equal(page.includes("detail-status-badge"), false);
    const topbarStart = page.indexOf('class="mw-canvas-topbar"');
    const topbarEnd = page.indexOf('class="detail-pages mw-canvas-pages"');
    const topbar = page.slice(topbarStart, topbarEnd);
    assert.equal(topbar.includes("duplicate-member-btn"), false);

    const settingsStart = page.indexOf('data-section-page="settings"');
    const settingsEnd = page.indexOf('data-section-page="apps"');
    const settings = page.slice(settingsStart, settingsEnd);
    const dupIdx = settings.indexOf('id="duplicate-member-btn"');
    const deleteIdx = settings.indexOf('id="member-delete-btn"');
    const dangerIdx = settings.indexOf('class="danger-zone"');
    assert.ok(dupIdx > 0, "Duplicate should be in member settings");
    assert.ok(deleteIdx > dupIdx, "Duplicate should come before Delete member");
    assert.ok(dangerIdx > dupIdx, "Duplicate should sit above the Danger Zone with Delete");
  });

  it("styles the member settings actions row", () => {
    const styles = css();
    assert.match(styles, /\.member-settings-actions\s*\{/);
    assert.match(styles, /\.member-settings-actions \+ \.danger-zone\s*\{/);
    assert.equal(styles.includes(".mw-topbar-duplicate"), false);
  });
});

describe("member header app shortcuts", () => {
  const src = () => readClientAppSource();
  const styles = () => readClientAsset("styles.css").text;

  it("renders header app chips as buttons that open that app's config", () => {
    const app = src();
    assert.equal(app.includes('data-open-member-app="${escapeHtml(s.id)}"'), true);
    assert.equal(app.includes("function openMemberAppSettingsFromHeader"), true);
    assert.match(app, /openAppSettingsIds\.add\(id\);/);
    assert.match(app, /teamHash\(`\/members\/\$\{encodeURIComponent\(activeMemberId\)\}\/settings\/apps`\)/);
    assert.match(app, /document\.getElementById\("detail-apps"\)\?\.addEventListener\("click"/);
    assert.match(app, /openMemberAppSettingsFromHeader\(btn\.dataset\.openMemberApp\)/);
    assert.match(app, /pendingMemberAppFocusId = id;/);
    assert.match(app, /card\?\.scrollIntoView\(\{ block: "center", behavior: "smooth" \}\);/);
  });

  it("styles header app chips as interactive buttons", () => {
    const css = styles();
    assert.match(css, /\.mw-topbar-apps \.wf-chip\s*\{[^}]*font-family: inherit;[^}]*cursor: pointer;/);
    assert.match(css, /\.mw-topbar-apps \.mw-topbar-app-chip:hover\s*\{/);
    assert.match(css, /\.mw-topbar-apps \.mw-topbar-app-chip:focus-visible\s*\{/);
  });
});

describe("member header switcher dropdown", () => {
  const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");
  const src = () => readClientAppSource();
  const styles = () => readClientAsset("styles.css").text;

  it("turns the member header name into a dropdown button with a menu", () => {
    const page = html();
    assert.equal(page.includes('id="member-switcher"'), true);
    assert.equal(page.includes('id="member-switcher-btn"'), true);
    assert.equal(page.includes('aria-haspopup="listbox"'), true);
    assert.equal(page.includes('id="member-switcher-menu"'), true);
    assert.equal(page.includes('id="detail-name"'), true);
    assert.equal(page.includes("mw-member-switcher-chevron"), true);

    const js = src();
    assert.equal(js.includes("function openMemberSwitcherMenu()"), true);
    assert.equal(js.includes("function closeMemberSwitcherMenu(options)"), true);
    assert.equal(js.includes('data-member-switcher-id="${escapeHtml(id)}"'), true);
    assert.equal(js.includes("memberSwitcherTargetPath(memberId)"), true);
    assert.match(js, /navigate\(memberSwitcherTargetPath\(memberId\)\)/);
  });

  it("preserves the current section when switching members and falls back to Home for chat", () => {
    const js = src();
    assert.equal(js.includes("function memberSwitcherTargetPath(memberId)"), true);
    assert.match(js, /section === "settings"[\s\S]*?memberSettingsTabPath\(activeMemberSettingsTab\)/);
    assert.match(js, /target = "instructions"/);
    assert.match(js, /section !== "chat" && section !== "chats"/);
    assert.match(js, /return teamHash\(`\$\{memberBasePath\(\)\}\/\$\{encodeURIComponent\(memberId\)\}\/\$\{target\}`\)/);
  });

  it("closes the switcher menu on outside click, Escape, and member navigation", () => {
    const js = src();
    assert.match(js, /document\.addEventListener\("click",[\s\S]*?event\.target\.closest\?\.\("#member-switcher"\)\) return;\s*closeMemberSwitcherMenu\(\);/);
    assert.match(js, /event\.key !== "Escape" \|\| !memberSwitcherOpen[\s\S]*?closeMemberSwitcherMenu\(\{ focusButton: true \}\)/);
    const shell = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(shell.includes("closeMemberSwitcherMenu()"), true);
  });

  it("styles the switcher button, chevron, and member menu", () => {
    const css = styles();
    assert.match(css, /\.mw-member-switcher\s*\{[^}]*position: relative;/s);
    assert.match(css, /\.mw-member-switcher-btn\s*\{/);
    assert.match(css, /\.mw-member-switcher-menu\s*\{/);
    assert.match(css, /\.mw-member-switcher-menu\.hidden\s*\{[^}]*display: none;/s);
    assert.match(css, /\.mw-member-switcher-item\.is-current\s*\{/);
    assert.match(css, /@media \(max-width:\s*900px\)\s*\{\s*\.mw-member-switcher-menu\s*\{[^}]*position: fixed;/s);
  });
});
