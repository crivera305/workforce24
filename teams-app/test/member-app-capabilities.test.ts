import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { projectRoot, withTeam } from "../bot/lib/paths.js";
import { readApp } from "../bot/lib/team/catalog.js";
import { readAssignedApp } from "../bot/lib/team/assignments.js";
import { createMember, getMemberDetail } from "../bot/lib/team.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("member creation app capabilities", () => {
  const TEAM = createMaterializedTempTeam("member-app-capabilities");
  after(() => removeTempTeam(TEAM));

  it("enables every declared tool and procedure for apps selected at creation", async () => {
    await withTeam(TEAM, async () => {
      await createMember({
        id: "capabilities-all",
        name: "Capabilities All",
        description: "Member created with app capabilities.",
        model: "auto",
        apps: ["hubspot", "slack"],
      });

      for (const appId of ["hubspot", "slack"]) {
        const app = readApp(appId);
        assert.ok(app);
        const assignment = readAssignedApp("capabilities-all", appId);
        assert.ok(assignment, `${appId} assignment should be written`);
        assert.deepEqual(assignment.permissions.tools, app.tools);
        assert.deepEqual(assignment.permissions.procedures, app.procedures);
      }

      const detail = getMemberDetail("capabilities-all");
      const slack = detail.apps.find((app) => app.id === "slack");
      assert.ok(slack);
      assert.ok(slack.assignment.permissions.tools.includes("slack.message"));
      assert.ok(slack.assignment.permissions.procedures.includes("slack.message.send-channel"));
    });
  });

  it("honors explicit app permissions and still defaults omitted apps", async () => {
    await withTeam(TEAM, async () => {
      await createMember({
        id: "capabilities-custom",
        name: "Capabilities Custom",
        description: "Member created with custom app permissions.",
        model: "auto",
        apps: ["hubspot", "ftp"],
        app_permissions: {
          hubspot: { tools: ["hubspot.ticket"], procedures: ["hubspot.ticket.open"] },
        },
      });

      const hubspot = readAssignedApp("capabilities-custom", "hubspot");
      assert.ok(hubspot);
      assert.deepEqual(hubspot.permissions.tools, ["hubspot.ticket"]);
      assert.deepEqual(hubspot.permissions.procedures, ["hubspot.ticket.open"]);

      const ftp = readApp("ftp");
      assert.ok(ftp);
      const ftpAssignment = readAssignedApp("capabilities-custom", "ftp");
      assert.ok(ftpAssignment);
      assert.deepEqual(ftpAssignment.permissions.tools, ftp.tools);
      assert.deepEqual(ftpAssignment.permissions.procedures, ftp.procedures);
    });
  });

  it("writes app capability assignments for template-based members too", async () => {
    await withTeam(TEAM, async () => {
      await createMember({
        id: "capabilities-template",
        name: "Capabilities Template",
        description: "Template member with apps.",
        model: "auto",
        template: "software-engineer",
        apps: ["github"],
      });

      const github = readApp("github");
      assert.ok(github);
      const assignment = readAssignedApp("capabilities-template", "github");
      assert.ok(assignment);
      assert.deepEqual(assignment.permissions.tools, github.tools);
      assert.deepEqual(assignment.permissions.procedures, github.procedures);
    });
  });

  it("exposes tools and procedures configuration in the member creation flow", () => {
    const wizard = read("ui/client/app/12-navigation-and-member-wizard.js");
    const bindings = read("ui/client/app/15-refresh-and-admin-bindings.js");
    const route = read("ui/routes/members.ts");

    assert.match(wizard, /appPermissions: \{\}/);
    assert.match(wizard, /function mwAppDefaultPermissions\(/);
    assert.match(wizard, /data-mw-app-tool=/);
    assert.match(wizard, /data-mw-app-procedure=/);
    assert.match(wizard, /app_permissions: appPermissions/);
    assert.match(bindings, /data-mw-app-tool/);
    assert.match(bindings, /data-mw-app-procedure/);
    assert.match(route, /app_permissions\?:/);
    assert.match(route, /app_permissions: body\.app_permissions/);
  });
});
