import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource } from "../ui/client-source.js";

describe("workspace marketplace page", () => {
  const src = () => readClientAppSource();
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");

  it("opens Marketplace as a browse page for installable sets", () => {
    const js = src();
    assert.equal(html().includes('id="workspace-marketplace-view"'), true);
    assert.equal(js.includes('rest === "/marketplace"'), true);
    assert.equal(js.includes("showWorkspaceMarketplacePage"), true);
    assert.equal(js.includes('workspaceHashFor("/marketplace")'), true);
  });

  it("lets a person browse Apps, Members, and Workflows", () => {
    const js = src();
    assert.equal(js.includes('data-ws-marketplace-tab="apps"'), true);
    assert.equal(js.includes('data-ws-marketplace-tab="members"'), true);
    assert.equal(js.includes('data-ws-marketplace-tab="workflows"'), true);
    assert.equal(js.includes(">Apps</button>"), true);
    assert.equal(js.includes(">Members</button>"), true);
    assert.equal(js.includes(">Workflows</button>"), true);
  });

  it("lets a person install member packages without offering a download", () => {
    const js = src();
    const start = js.indexOf("function renderMarketplaceBrowseList()");
    const end = js.indexOf("async function renderWorkspaceMarketplace");
    const render = js.slice(start, end);
    assert.equal(start >= 0, true);
    assert.equal(end > start, true);
    assert.equal(render.includes("/marketplace/v1/members/"), false);
    assert.equal(render.includes("data-marketplace-browse-install"), true);
    assert.equal(render.includes("packageEnableToggleHtml"), true);
    assert.equal(render.includes("data-marketplace-browse-delete"), true);
    assert.equal(render.includes("Download zip"), true);
    assert.equal(js.includes('kind === "member" ? "members"'), true);
  });

  it("splits each marketplace category into Installed and Available for Install", () => {
    const js = src();
    assert.equal(js.includes('data-ws-marketplace-state="installed"'), true);
    assert.equal(js.includes('data-ws-marketplace-state="install"'), true);
    assert.equal(js.includes(">Installed</button>"), true);
    assert.equal(js.includes(">Available for Install</button>"), true);
    assert.equal(js.includes("marketplaceBrowseState"), true);
    assert.equal(js.includes('item.installed'), true);
    assert.equal(js.includes('rest === "/marketplace/install"') || js.includes('rest === "/marketplace/apps/install"'), true);
    assert.equal(js.includes('rest === "/marketplace/members/install"'), true);
    assert.equal(js.includes('rest === "/marketplace/workflows/install"'), true);
  });

  it("lets a person install, disable, and delete marketplace packages", () => {
    const js = src();
    const start = js.indexOf("function renderMarketplaceBrowseList()");
    const end = js.indexOf("async function renderWorkspaceMarketplace");
    const render = js.slice(start, end);
    assert.equal(render.includes("data-marketplace-browse-install"), true);
    assert.equal(render.includes(">Install</button>"), true);
    assert.equal(render.includes("packageEnableToggleHtml"), true);
    assert.equal(js.includes('class="skill-toggle"'), true);
    assert.equal(js.includes("skill-toggle-track"), true);
    assert.equal(js.includes("data-toggle-marketplace-package"), true);
    assert.equal(render.includes(">Disable</button>"), false);
    assert.equal(render.includes(">Enable</button>"), false);
    assert.equal(render.includes("data-marketplace-browse-delete"), true);
    assert.equal(render.includes(">Delete</button>"), true);
    assert.equal(js.includes("/disable"), true);
    assert.equal(js.includes("/enable"), true);
    assert.equal(js.includes("/delete"), true);
  });
});
