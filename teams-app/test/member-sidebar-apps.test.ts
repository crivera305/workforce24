import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member sidebar Apps & Tools group", () => {
  it("renders a collapsible Apps & Tools toggle with an apps panel", () => {
    const page = read("ui/public/index.html");
    const sidebarStart = page.indexOf('id="mw-sidebar"');
    const sidebarEnd = page.indexOf('class="mw-sidebar-backdrop"');
    const sidebar = page.slice(sidebarStart, sidebarEnd);

    assert.match(sidebar, /id="mw-nav-apps-group"/);
    assert.match(sidebar, /id="mw-nav-apps-toggle"/);
    assert.match(sidebar, /aria-expanded="false"/);
    assert.match(sidebar, /aria-controls="mw-side-apps-panel"/);
    assert.match(sidebar, /id="mw-side-apps-panel"[^>]*hidden/);
  });

  it("populates the sidebar panel with apps only (no tool chips)", () => {
    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.ok(chat.includes("renderMemberSidebarAppsNav(apps);"));
    assert.ok(chat.includes("syncMemberSidebarAppsActive();"));

    const dashboard = read("ui/client/app/23-member-apps-tools-dashboard.js");
    assert.match(dashboard, /function renderMemberSidebarAppsNav\(/);
    assert.match(dashboard, /function toggleMemberSidebarApps\(/);
    assert.match(dashboard, /function syncMemberSidebarAppsExpanded\(/);
    assert.match(dashboard, /function syncMemberSidebarAppsActive\(/);
    assert.match(dashboard, /function openMemberAppsToolsApp\(/);
    assert.match(dashboard, /data-mw-side-app=/);
    assert.match(dashboard, /class="mw-side-app-row\$\{active \? " active" : ""\}"/);
    assert.equal(dashboard.includes("mw-side-app-tools"), false);
    assert.equal(dashboard.includes("data-mw-side-tool"), false);
  });

  it("resolves each member app to its own /apps/:appId URL and marks it active in the sidebar", () => {
    const admin = read("ui/client/app/14-admin.js");
    assert.match(admin, /apps\(\?:\\\/\(\[a-z0-9\]\+/);
    assert.match(admin, /await showMember\(memberId, section, chatId, appId\)/);

    const settings = read("ui/client/app/13-providers-and-team-settings.js");
    assert.match(settings, /async function showMember\(id, section = "chat", chatId = null, appId = ""\)/);
    assert.match(settings, /memberAppsToolsState\.expandedAppId = targetAppId;/);

    const dashboard = read("ui/client/app/23-member-apps-tools-dashboard.js");
    assert.match(dashboard, /function memberAppsToolsRouteAppId\(/);
    assert.match(dashboard, /function memberAppsToolsAppPath\(/);
    assert.match(dashboard, /const target = teamHash\(memberAppsToolsAppPath\(activeMemberId, appId \|\| ""\)\);/);
    assert.match(dashboard, /function syncMemberAppsToolsPageChrome\(/);
    assert.match(dashboard, /section\.classList\.toggle\("is-app-view", Boolean\(appId\)\)/);

    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chat, /\(isAppsLink && routeAppId\)/);
  });

  it("replaces the generic page header with the app header and drops the app card outline", () => {
    const css = read("ui/client/styles/19-member-apps-tools-dashboard.css");
    assert.match(css, /\.is-app-view > \.panel-head\s*\{[^}]*display:\s*none/s);
    assert.match(css, /\.mta-app-view \.mta-accordion-item\s*\{[^}]*border:\s*0/s);
    assert.match(css, /\.mta-app-view \.mta-accordion-item\s*\{[^}]*box-shadow:\s*none/s);
    assert.match(css, /\.mta-app-view \.mta-accordion-trigger/);
  });

  it("renders app tools as real underline tabs consistent with Team Settings", () => {
    const dashboard = read("ui/client/app/23-member-apps-tools-dashboard.js");
    assert.match(dashboard, /function renderMemberAppsToolsAppTabs\(/);
    assert.match(dashboard, /class="team-settings-tabbar mta-app-tabs"[^>]*role="tablist"/);
    assert.match(dashboard, /class="team-settings-tab mta-app-tab/);
    assert.match(dashboard, /\{ tabs: true \}/);

    const css = read("ui/client/styles/19-member-apps-tools-dashboard.css");
    assert.match(css, /\.mta-app-tabs\s*\{[^}]*border-bottom:\s*1px solid/s);
    assert.match(css, /\.mta-app-tab\s*\{[^}]*border-bottom:\s*2px solid transparent/s);
    assert.match(css, /\.mta-app-tab\.is-active[\s\S]*?border-bottom-color:/);
  });

  it("styles the collapsible sidebar apps panel and active app row", () => {
    const css = read("ui/client/styles/13-chat-and-responsive.css");
    assert.match(css, /\.mw-nav-apps-group\.is-expanded \.mw-nav-chevron\s*\{/);
    assert.match(css, /\.mw-side-apps-panel\s*\{/);
    assert.match(css, /\.mw-side-apps-panel\[hidden\]\s*\{[^}]*display:\s*none/s);
    assert.match(css, /#member-view \.mw-side-app-row\.active/);
    assert.equal(css.includes(".mw-side-app-tools"), false);
  });

  it("keeps the sidebar inner content aligned inside the sidebar padding", () => {
    const base = read("ui/client/styles/13-chat-and-responsive.css");
    const theme = read("ui/client/styles/26-member-agents-theme.css");
    assert.match(base, /\.mw-sidebar-inner\s*\{[^}]*width:\s*100%;/s);
    assert.match(base, /\.mw-sidebar-inner\s*\{[^}]*min-width:\s*0;/s);
    assert.match(theme, /#member-view \.mw-sidebar\s*\{[^}]*padding:\s*0;/s);
  });
});
