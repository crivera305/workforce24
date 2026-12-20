import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  listMarketplaceAssets,
  listMarketplaceMembers,
  listMarketplaceWorkflows,
  marketplaceServiceIndex,
  packMarketplaceApp,
  packMarketplaceMember,
  packMarketplaceWorkflow,
} from "../bot/lib/marketplace-store.js";
import {
  marketplaceAppsRoot,
  marketplaceMembersRoot,
  marketplaceRoot,
  marketplaceWorkflowsRoot,
  projectRoot,
} from "../bot/lib/paths.js";
import { readZip } from "../bot/lib/zip-archive.js";

describe("marketplace store", () => {
  it("keeps installable templates in the marketplace directory", () => {
    assert.equal(existsSync(marketplaceRoot), true);
    assert.equal(existsSync(join(marketplaceAppsRoot, "hubspot", "app.yaml")), true);
    assert.equal(existsSync(join(marketplaceAppsRoot, "github", "plugin.ts")), true);
  });

  it("lists installable apps from marketplace/apps", () => {
    const apps = listMarketplaceAssets();
    const ids = apps.map((app) => app.id).sort();
    for (const id of ["elevenlabs", "ftp", "github", "hubspot", "slack", "twilio"]) {
      assert.equal(ids.includes(id), true);
    }
    const hubspot = apps.find((app) => app.id === "hubspot");
    assert.equal(hubspot?.version, "1.0.0");
    assert.equal(hubspot?.package, "hubspot.zip");
  });

  it("packs a marketplace app as an installable zip", () => {
    const zip = packMarketplaceApp("hubspot");
    const entries = readZip(zip);
    assert.equal(Boolean(entries["hubspot/app.yaml"]), true);
    assert.equal(Boolean(entries["hubspot/plugin.ts"]), true);
    assert.equal(entries["hubspot/app.yaml"]?.toString("utf8").includes("version: 1.0.0"), true);
  });

  it("exposes a marketplace webservice route for installable apps", () => {
    const server = readFileSync(join(projectRoot, "ui/server.ts"), "utf8");
    const routes = readFileSync(join(projectRoot, "ui/routes/marketplace.ts"), "utf8");
    assert.equal(server.includes("/marketplace/v1"), true);
    assert.equal(routes.includes('pathname === "/marketplace/v1/apps"'), true);
    assert.equal(routes.includes("/marketplace/v1/apps/"), true);
  });

  it("keeps installable member and workflow templates in the marketplace directory", () => {
    assert.equal(existsSync(join(marketplaceMembersRoot, "software-engineer", "member.yaml")), true);
    assert.equal(existsSync(join(marketplaceWorkflowsRoot, "ticket-autopilot", "workflow.yaml")), true);
  });

  it("lists installable members and workflows from the marketplace", () => {
    const members = listMarketplaceMembers();
    const workflows = listMarketplaceWorkflows();
    assert.equal(members.some((member) => member.id === "software-engineer"), true);
    assert.equal(workflows.some((workflow) => workflow.id === "ticket-autopilot"), true);
    assert.equal(members.find((member) => member.id === "software-engineer")?.kind, "member");
    assert.equal(workflows.find((workflow) => workflow.id === "ticket-autopilot")?.kind, "workflow");
  });

  it("packs marketplace members and workflows as installable zips", () => {
    const memberZip = readZip(packMarketplaceMember("software-engineer"));
    const workflowZip = readZip(packMarketplaceWorkflow("ticket-autopilot"));
    assert.equal(Boolean(memberZip["software-engineer/member.yaml"]), true);
    assert.equal(Boolean(workflowZip["ticket-autopilot/workflow.yaml"]), true);
  });

  it("exposes marketplace webservice routes for members and workflows", () => {
    const routes = readFileSync(join(projectRoot, "ui/routes/marketplace.ts"), "utf8");
    const index = marketplaceServiceIndex();
    assert.deepEqual(index.assets, ["apps", "members", "workflows"]);
    assert.equal(routes.includes('pathname === "/marketplace/v1/members"'), true);
    assert.equal(routes.includes('pathname === "/marketplace/v1/workflows"'), true);
    assert.equal(routes.includes("/marketplace/v1/members/"), true);
    assert.equal(routes.includes("/marketplace/v1/workflows/"), true);
  });
});
