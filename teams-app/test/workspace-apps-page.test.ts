import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readClientAppSource } from "../ui/client-source.js";

describe("workspace apps page", () => {
  const src = () => readClientAppSource();

  it("shows Installed Apps and Apps for Install tabs", () => {
    const js = src();
    assert.equal(js.includes("Installed Apps"), true);
    assert.equal(js.includes("Apps for Install"), true);
    assert.equal(js.includes('data-ws-apps-tab="installed"'), true);
    assert.equal(js.includes('data-ws-apps-tab="install"'), true);
  });

  it("lists installed apps in a table", () => {
    const js = src();
    assert.equal(js.includes("ws-installed-apps-table"), true);
    assert.equal(js.includes("data-ws-installed-app"), true);
    assert.equal(js.includes("<th>Version</th>"), true);
  });

  it("shows a version on admin catalog apps", () => {
    const js = src();
    assert.equal(js.includes("skill.version"), true);
  });

  it("opens the marketplace on the Apps for Install tab", () => {
    const js = src();
    assert.equal(js.includes('workspaceHashFor("/apps/install")'), true);
    assert.equal(js.includes('rest === "/apps/install"'), true);
    assert.equal(
      /\[data-ws-apps-add\][\s\S]{0,180}workspaceHashFor\("\/apps\/install"\)/.test(js),
      true,
    );
  });

  it("hides installed apps from the Apps for Install list", () => {
    const js = src();
    assert.equal(js.includes("apps.filter((app) => !app.installed && marketplaceMatches(app, query))"), true);
  });

  it("opens credential fields and offers a Set up button for unconfigured apps", () => {
    const js = src();
    assert.equal(js.includes("const needsCredentials = teamAppNeedsCredentials(skill.id);"), true);
    assert.equal(js.includes("const needsSetup = on && needsCredentials && !configured;"), true);
    assert.equal(
      js.includes("const settingsOpen = on && (openTeamAppSettingsIds.has(skill.id) || needsSetup);"),
      true,
    );
    assert.equal(js.includes('const closedLabel = needsSetup ? "Set up" : "Configure";'), true);
    assert.equal(js.includes("${configBtn}"), true);
  });

  it("links an unconfigured workspace app directly to its team settings panel", () => {
    const js = src();
    assert.equal(js.includes('data-ws-apps-configure-app="${escapeHtml(requested.id)}"'), true);
    assert.match(
      js,
      /\[data-ws-apps-configure-app\][\s\S]{0,160}focusTeamAppSettings\(configureAppBtn\.dataset\.wsAppsConfigureApp\)/,
    );
  });

  it("lets a person disable or delete an installed app", () => {
    const js = src();
    const start = js.indexOf("function renderInstalledAppsTable");
    const end = js.indexOf("async function renderWorkspaceAppsOverview");
    const render = js.slice(start, end);
    assert.equal(start >= 0, true);
    assert.equal(end > start, true);
    assert.equal(render.includes("packageEnableToggleHtml"), true);
    assert.equal(js.includes('class="skill-toggle"'), true);
    assert.equal(js.includes("skill-toggle-track"), true);
    assert.equal(js.includes("data-toggle-ws-app"), true);
    assert.equal(render.includes("data-ws-disable-app"), false);
    assert.equal(render.includes("data-ws-enable-app"), false);
    assert.equal(render.includes("data-ws-delete-app"), true);
  });
});
