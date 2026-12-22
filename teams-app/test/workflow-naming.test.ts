import assert from "node:assert/strict";
import { existsSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { after, describe, it } from "node:test";
import {
  createCatalogWorkflow,
  updateCatalogWorkflow,
} from "../bot/lib/catalog.js";
import {
  catalogAppsRoot,
  catalogWorkflowsRoot,
  marketplaceAppsRoot,
  marketplaceWorkflowsRoot,
  projectRoot,
  teamRoot,
  withTeam,
} from "../bot/lib/paths.js";
import {
  createWorkflow,
  duplicateWorkflow,
  readWorkflow,
  updateWorkflow,
} from "../bot/lib/team.js";
import {
  assertWorkflowName,
  listWorkflowAppNames,
  validateWorkflowName,
} from "../bot/lib/workflow-naming.js";
import { readYamlFile } from "../bot/lib/yaml.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const TEAM_ID = createMaterializedTempTeam("workflow-naming");

after(() => removeTempTeam(TEAM_ID));

const APPS = ["GitHub", "HubSpot"];

describe("workflow naming convention", () => {
  it("accepts '<App>: <Action>' with a known app display name", () => {
    assert.deepEqual(validateWorkflowName("HubSpot: Create Ticket", APPS), {
      ok: true,
      app: "HubSpot",
      action: "Create Ticket",
    });
    assert.deepEqual(validateWorkflowName("  GitHub: Vulnerability Check  ", APPS), {
      ok: true,
      app: "GitHub",
      action: "Vulnerability Check",
    });
  });

  it("accepts 'Team: <Action>' for app-less workflows via the default app list", () => {
    const allowed = listWorkflowAppNames();
    assert.equal(allowed.includes("Team"), true);
    assert.deepEqual(validateWorkflowName("Team: Daily Activity Review", allowed), {
      ok: true,
      app: "Team",
      action: "Daily Activity Review",
    });
  });

  it("rejects names that do not start with a known app and colon", () => {
    for (const bad of [
      "",
      "Create Ticket",
      "Hubspot: Create Ticket",
      "Magento: Create Ticket",
      "HubSpot:",
      "HubSpot: ",
      "HubSpot:Create Ticket",
      "HubSpot:   Create Ticket",
    ]) {
      const result = validateWorkflowName(bad, APPS);
      assert.equal(result.ok, false, `expected rejection for ${JSON.stringify(bad)}`);
    }
  });

  it("keeps every shipped workflow name compliant", () => {
    const violations: string[] = [];
    const allowedApps = listWorkflowAppNames();

    const check = (file: string, allowed: string[]) => {
      const yaml = readYamlFile<{ name?: string }>(file);
      const name = String(yaml.name ?? "");
      const result = validateWorkflowName(name, allowed);
      if (!result.ok) {
        violations.push(`${relative(projectRoot, file)} → ${result.error}`);
      }
    };

    const listWorkflowFiles = (dir: string): string[] => {
      if (!existsSync(dir)) return [];
      const out: string[] = [];
      const walk = (current: string) => {
        for (const entry of readdirSync(current, { withFileTypes: true })) {
          const full = join(current, entry.name);
          if (entry.isDirectory()) walk(full);
          else if (entry.name === "workflow.yaml") out.push(full);
        }
      };
      walk(dir);
      return out;
    };

    for (const root of [marketplaceWorkflowsRoot, catalogWorkflowsRoot]) {
      for (const file of listWorkflowFiles(root)) check(file, allowedApps);
    }

    for (const appsRoot of [marketplaceAppsRoot, catalogAppsRoot]) {
      if (!existsSync(appsRoot)) continue;
      for (const entry of readdirSync(appsRoot, { withFileTypes: true })) {
        if (!entry.isDirectory() || entry.name.endsWith("-fixture")) continue;
        const appYaml = join(appsRoot, entry.name, "app.yaml");
        if (!existsSync(appYaml)) continue;
        const app = readYamlFile<{ name?: string }>(appYaml);
        const appName = String(app.name ?? "").trim();
        if (!appName) continue;
        for (const file of listWorkflowFiles(join(appsRoot, entry.name, "workflows"))) {
          check(file, [appName]);
        }
      }
    }

    if (existsSync(teamRoot)) {
      for (const entry of readdirSync(teamRoot, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue;
        // Skip transient test teams created by parallel test files.
        if (entry.name.startsWith("test-") || /-\d{13}-[0-9a-f]+$/.test(entry.name)) continue;
        for (const file of listWorkflowFiles(join(teamRoot, entry.name, "workflows"))) {
          check(file, allowedApps);
        }
      }
    }

    assert.deepEqual(violations, []);
  });

  it("enforces the convention when creating, updating, and duplicating team workflows", () => {
    withTeam(TEAM_ID, () => {
      assert.throws(
        () => createWorkflow({ name: "Create Ticket", steps: [] }),
        /must follow "<App>: <Action>"/,
      );

      const created = createWorkflow({ name: "HubSpot: Create Ticket", steps: [] });
      assert.equal(created.name, "HubSpot: Create Ticket");

      assert.throws(
        () => updateWorkflow(created.id, { name: "Create Ticket" }),
        /must follow "<App>: <Action>"/,
      );
      const updated = updateWorkflow(created.id, { name: "GitHub: Vulnerability Check" });
      assert.equal(updated.name, "GitHub: Vulnerability Check");

      const copy = duplicateWorkflow(created.id);
      assert.match(copy.name, /^GitHub: Vulnerability Check \(copy\)$/);
      assert.equal(readWorkflow(copy.id).name, copy.name);
    });
  });

  it("enforces the convention for catalog workflow templates", () => {
    const badId = "workflow-naming-fixture-bad";
    assert.throws(
      () => createCatalogWorkflow({ id: badId, name: "Create Ticket" }),
      /must follow "<App>: <Action>"/,
    );
    assert.equal(existsSync(join(catalogWorkflowsRoot, badId)), false);

    assert.throws(
      () => updateCatalogWorkflow("hubspot-create-ticket", { name: "Create Ticket" }),
      /must follow "<App>: <Action>"/,
    );
    assert.equal(
      readYamlFile<{ name?: string }>(
        join(catalogAppsRoot, "hubspot", "workflows", "hubspot-create-ticket", "workflow.yaml"),
      ).name,
      "HubSpot: Create Ticket",
    );
  });

  it("throws a readable error from assertWorkflowName", () => {
    assert.equal(assertWorkflowName("  HubSpot: Create Ticket ", APPS), "HubSpot: Create Ticket");
    assert.throws(() => assertWorkflowName("Create Ticket", APPS), /HubSpot: Create Ticket/);
  });
});
