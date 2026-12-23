import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  capabilityAllows,
  hasCapability,
  hasScope,
  permissionAllows,
} from "../bot/lib/app-plugin.js";
import { projectRoot, withTeam } from "../bot/lib/paths.js";
import { assignMemberApp, readAssignedApp } from "../bot/lib/team/assignments.js";
import { createMember } from "../bot/lib/team/members.js";
import { updateTeam } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

function perms(tools: string[] = [], procedures: string[] = []) {
  return { tools: new Set(tools), procedures: new Set(procedures) };
}

type PermissionsPayload = { tools?: string[]; procedures?: string[] } | null;

function loadClientCapabilityCatalog(): {
  memberCapabilityAllowed: (permissions: PermissionsPayload | undefined, id: string) => boolean;
  memberAppsToolsToolIdForProcedure: (procedureId: string) => string;
  memberAppsToolsToolForProcedure: (procedureId: string, toolIds?: string[]) => string;
} {
  const source = readFileSync(
    join(projectRoot, "ui/client/app/00-member-apps-tools-catalog.js"),
    "utf8",
  );
  return new Function(
    `${source}; return { memberCapabilityAllowed, memberAppsToolsToolIdForProcedure, memberAppsToolsToolForProcedure };`,
  )() as {
    memberCapabilityAllowed: (permissions: PermissionsPayload | undefined, id: string) => boolean;
    memberAppsToolsToolIdForProcedure: (procedureId: string) => string;
    memberAppsToolsToolForProcedure: (procedureId: string, toolIds?: string[]) => string;
  };
}

describe("resource-scoped capability permissions", () => {
  it("lets a two-segment resource scope grant capabilities beneath it", () => {
    const granted = new Set(["hubspot.deal"]);
    assert.equal(capabilityAllows(granted, "hubspot.deal"), true);
    assert.equal(capabilityAllows(granted, "hubspot.deal.update-stage"), true);
    assert.equal(capabilityAllows(granted, "hubspot.deal.list-pipelines"), true);
    assert.equal(capabilityAllows(granted, "hubspot.ticket.open"), false);
    assert.equal(capabilityAllows(granted, "hubspot.deals"), false);
  });

  it("does not let a concrete action id widen to sibling actions or its tool", () => {
    assert.equal(hasCapability(perms([], ["hubspot.deal.update-stage"]), "hubspot.deal.update-stage"), true);
    assert.equal(hasCapability(perms([], ["hubspot.deal.update-stage"]), "hubspot.deal.list-pipelines"), false);
    assert.equal(hasCapability(perms([], ["hubspot.deal.update-stage"]), "hubspot.deal"), false);
  });

  it("treats a granted tool resource as its action scope", () => {
    assert.equal(hasCapability(perms(["hubspot.deal"]), "hubspot.deal.update-stage"), true);
    assert.equal(hasCapability(perms(["hubspot.ticket"]), ["hubspot.deal", "hubspot.ticket"]), true);
    assert.equal(hasCapability(perms(["hubspot.ticket"]), "hubspot.deal"), false);
  });

  it("evaluates array permission payloads with permissionAllows", () => {
    const assigned = { tools: ["slack.channel"], procedures: ["slack.message.send-channel"] };
    assert.equal(permissionAllows(assigned, ["slack.channel"]), true);
    assert.equal(permissionAllows(assigned, ["slack.channel.list"]), true);
    assert.equal(permissionAllows(assigned, ["slack.message.send-channel"]), true);
    assert.equal(permissionAllows(assigned, ["slack.message.send-direct"]), false);
    assert.equal(permissionAllows(assigned, ["slack.user"]), false);
    assert.equal(permissionAllows(null, ["slack.channel"]), false);
  });

  it("hasScope matches an exact resource scope or any descendant action", () => {
    assert.equal(hasScope(perms(["hubspot.deal"]), "hubspot.deal"), true);
    assert.equal(hasScope(perms([], ["hubspot.deal.update-stage"]), "hubspot.deal"), true);
    assert.equal(hasScope(perms(["hubspot.ticket"]), ["hubspot.deal", "hubspot.ticket"]), true);
    assert.equal(hasScope(perms(["hubspot.ticket"]), "hubspot.deal"), false);
    assert.equal(hasScope(perms(["hubspot.deals"]), "hubspot.deal"), false);
    assert.equal(hasScope(null, "hubspot.deal"), false);
  });

  it("hasCapability authorizes actions through their resource scope but never widens actions", () => {
    assert.equal(hasCapability(perms(["browser.page"]), "browser.page.open"), true);
    assert.equal(hasCapability(perms(["browser.page"]), ["browser.web.search", "browser.page.read"]), true);
    assert.equal(hasCapability(perms([], ["browser.page.open"]), "browser.page.open"), true);
    assert.equal(hasCapability(perms([], ["browser.page.open"]), "browser.page.read"), false);
    assert.equal(hasCapability(perms([], ["browser.page.open"]), "browser.page"), false);
    assert.equal(hasCapability(perms(["slack.channel"]), "slack.channel"), true);
    assert.equal(hasCapability(perms(["slack.channel"]), "slack.channel.list"), true);
    assert.equal(hasCapability(perms([], ["slack.channel.list"]), "slack.channel"), false);
    assert.equal(hasCapability(null, "browser.page"), false);
  });
});

describe("server/client capability parity", () => {
  const client = loadClientCapabilityCatalog();
  const cases: Array<{ permissions: PermissionsPayload; id: string; expected: boolean }> = [
    { permissions: { tools: ["hubspot.deal"] }, id: "hubspot.deal", expected: true },
    { permissions: { tools: ["hubspot.deal"] }, id: "hubspot.deal.update-stage", expected: true },
    { permissions: { tools: ["hubspot.deal"] }, id: "hubspot.ticket.open", expected: false },
    { permissions: { tools: ["hubspot.deal"] }, id: "hubspot.deals", expected: false },
    { permissions: { procedures: ["hubspot.deal.update-stage"] }, id: "hubspot.deal.update-stage", expected: true },
    { permissions: { procedures: ["hubspot.deal.update-stage"] }, id: "hubspot.deal.list-pipelines", expected: false },
    { permissions: { procedures: ["hubspot.deal.update-stage"] }, id: "hubspot.deal", expected: false },
    { permissions: { tools: ["slack.channel"] }, id: "slack.channel", expected: true },
    { permissions: { tools: ["slack.channel"] }, id: "slack.channel.list", expected: true },
    { permissions: { procedures: ["slack.channel.list"] }, id: "slack.channel", expected: false },
    {
      permissions: { tools: ["slack.channel"], procedures: ["slack.message.send-channel"] },
      id: "slack.message.send-channel",
      expected: true,
    },
    {
      permissions: { tools: ["slack.channel"], procedures: ["slack.message.send-channel"] },
      id: "slack.message.send-direct",
      expected: false,
    },
    { permissions: {}, id: "hubspot.deal", expected: false },
    { permissions: null, id: "hubspot.deal", expected: false },
  ];

  it("resolves every scope grant identically on the server and in the client bundle", () => {
    for (const { permissions, id, expected } of cases) {
      const server = permissionAllows(permissions, [id]);
      const browser = client.memberCapabilityAllowed(permissions, id);
      assert.equal(server, expected, `server expected ${expected} for ${id}`);
      assert.equal(browser, server, `client diverged from server for ${id}`);
    }
  });

  it("derives a procedure's parent tool from its capability ID prefix", () => {
    assert.equal(client.memberAppsToolsToolIdForProcedure("hubspot.ticket.open"), "hubspot.ticket");
    assert.equal(client.memberAppsToolsToolIdForProcedure("slack.message.send-channel"), "slack.message");
    assert.equal(client.memberAppsToolsToolIdForProcedure("browser.page.screenshot"), "browser.page");
    assert.equal(client.memberAppsToolsToolForProcedure("github.file.search", ["github.file"]), "github.file");
    assert.equal(client.memberAppsToolsToolIdForProcedure("hubspot.ticket"), "");
    assert.equal(client.memberAppsToolsToolIdForProcedure("legacy.send-message"), "");
  });
});

describe("member app permission normalization", () => {
  const TEAM = createMaterializedTempTeam("capability-scopes");
  after(() => removeTempTeam(TEAM));

  it("keeps resource scopes and concrete catalog ids while dropping unknown entries", async () => {
    await withTeam(TEAM, async () => {
      updateTeam({ settings: { enabled_apps: ["hubspot"] } });
      await createMember({
        id: "scope-test",
        name: "Scope Tester",
        description: "Tests resource-scoped permissions.",
        provider: "cursor",
        model: "auto",
      });
      assignMemberApp("scope-test", "hubspot", {
        tools: ["hubspot.deal", "hubspot.ticket", "hubspot.deals"],
        procedures: ["hubspot.ticket", "hubspot.ticket.open", "hubspot.open-support-ticket"],
      });
      const assigned = readAssignedApp("scope-test", "hubspot");
      assert.deepEqual(assigned?.permissions.tools, ["hubspot.deal", "hubspot.ticket"]);
      assert.deepEqual(assigned?.permissions.procedures, ["hubspot.ticket", "hubspot.ticket.open"]);
    });
  });
});
