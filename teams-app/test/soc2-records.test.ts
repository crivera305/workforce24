import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ComplianceRecordsStore } from "../bot/lib/compliance-records.js";
import type { PortalUserSummary } from "../bot/lib/portal-users.js";
import { buildSoc2Readiness } from "../bot/lib/soc2-readiness.js";
import { loginUi, startUiServer, waitForHealthy } from "./ui-server-support.js";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const complianceDir = resolve(projectRoot, "..", "compliance");

function adminUser(overrides: Partial<PortalUserSummary> = {}): PortalUserSummary {
  return {
    id: "u-admin",
    username: "admin",
    name: "Admin",
    email: "admin@example.com",
    role: "team_admin",
    super_admin: true,
    teams: [],
    disabled: false,
    mfa_enabled: false,
    mfa_pending: false,
    passkey_count: 0,
    created_at: "2026-12-24T00:00:00.000Z",
    updated_at: "2026-12-24T00:00:00.000Z",
    last_login_at: null,
    ...overrides,
  };
}

describe("compliance records store", () => {
  it("persists UI-managed records encrypted at rest and validates input", () => {
    const root = mkdtempSync(join(tmpdir(), "teams-compliance-records-"));
    try {
      const store = new ComplianceRecordsStore({ stateRootDir: root });
      const initial = store.load();
      assert.equal(initial.stored, false);
      assert.equal(initial.updated_at, null);
      assert.deepEqual(initial.records.policy_approvals, {});

      assert.throws(
        () =>
          store.update({
            policy_approvals: { "information-security-policy": { approved: true } },
          }),
        /approved_by is required/,
      );
      assert.throws(
        () =>
          store.update({
            policy_approvals: {
              "information-security-policy": {
                approved: true,
                approved_by: "Management",
                approval_date: "24/12/2026",
              },
            },
          }),
        /YYYY-MM-DD/,
      );
      assert.throws(
        () =>
          store.update({
            policy_approvals: {
              "information-security-policy": {
                approved: true,
                approved_by: "Management",
                approval_date: "2026-12-24",
                record_link: "javascript:alert(1)",
              },
            },
          }),
        /http\(s\) URL/,
      );
      assert.throws(() => store.update({ unknown_section: {} }), /Unknown compliance records section/);
      assert.throws(
        () => store.update({ tasks: { "access-reviews": { status: "done" } } }),
        /completed_at is required/,
      );
      assert.throws(
        () => store.update({ tasks: { "access-reviews": { status: "finished" } } }),
        /todo, in_progress, done/,
      );
      assert.throws(
        () => store.update({ role_assignments: { "security-owner": { assigned_to: 42 } } }),
        /assigned_to must be a string/,
      );
      const file = join(root, "compliance-records.json");
      assert.equal(existsSync(file), false);

      const updated = store.update({
        policy_approvals: {
          "information-security-policy": {
            approved: true,
            approved_by: "Management",
            approval_date: "2026-12-24",
            record_link: "https://evidence.example/approvals",
          },
        },
        role_assignments: {
          "security-owner": {
            assigned_to: "Jordan Doe",
            alternate: "Alex Smith",
            approved_by: "Management",
          },
        },
        risk_acceptance: {
          accepted: true,
          approved_by: "Management",
          approval_date: "2026-12-24",
          notes: "Accepted with quarterly reviews.",
        },
        privacy_notice: {
          checklist: { "0": true, "1": true },
          published: true,
          published_at: "2026-12-24",
          published_url: "https://example.com/privacy",
          reviewed_by: "Legal",
        },
        subprocessors: {
          cursor: {
            reviewed: true,
            reviewed_by: "Security Owner",
            review_date: "2026-12-24",
            evidence_link: "vendor-review-2026",
          },
        },
        tasks: {
          "access-reviews": {
            status: "done",
            completed_by: "Security Owner",
            completed_at: "2026-12-24",
            evidence_link: "https://evidence.example/access-review",
          },
        },
      });
      assert.equal(updated.stored, true);
      assert.ok(updated.updated_at);
      assert.equal(updated.records.policy_approvals["information-security-policy"].approved, true);
      assert.equal(updated.records.role_assignments["security-owner"].assigned_to, "Jordan Doe");
      assert.equal(updated.records.risk_acceptance.accepted, true);
      assert.equal(updated.records.privacy_notice.published, true);
      assert.equal(updated.records.subprocessors.cursor.reviewed, true);
      assert.equal(updated.records.tasks["access-reviews"].status, "done");

      assert.equal(existsSync(file), true);
      assert.equal(statSync(file).mode & 0o777, 0o600);
      const raw = readFileSync(file, "utf8");
      assert.equal(raw.includes("Jordan Doe"), false);
      assert.equal(raw.includes("https://evidence.example"), false);
      assert.match(raw, /"format":\s*"teams-app-secrets"/);

      const reloaded = new ComplianceRecordsStore({ stateRootDir: root }).load();
      assert.equal(reloaded.stored, true);
      assert.equal(reloaded.records.policy_approvals["information-security-policy"].approved, true);
      assert.equal(reloaded.records.tasks["access-reviews"].completed_by, "Security Owner");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("SOC 2 readiness with UI-managed records", () => {
  it("lets Super Admins complete every governance action from the UI", () => {
    const root = mkdtempSync(join(tmpdir(), "teams-compliance-records-readiness-"));
    try {
      const store = new ComplianceRecordsStore({ stateRootDir: root });
      const baseline = buildSoc2Readiness({
        complianceDir,
        env: {},
        users: [adminUser()],
      });
      assert.equal(baseline.records.stored, false);
      assert.equal(baseline.records.policies.length, 13);
      assert.equal(baseline.artifacts.policies_pending, 13);
      assert.equal(baseline.records.roles.length >= 6, true);
      assert.equal(baseline.records.privacy_notice.checklist.length, 5);
      assert.equal(baseline.records.subprocessors.filter((row) => row.baseline_pending).length, 16);

      const pendingVendors = baseline.records.subprocessors.filter((row) => row.baseline_pending);
      assert.equal(pendingVendors.length >= 1, true);

      const updated = store.update({
        policy_approvals: Object.fromEntries(
          baseline.records.policies.map((policy) => [
            policy.id,
            {
              approved: true,
              approved_by: "Management",
              approval_date: "2026-12-24",
              record_link: `https://evidence.example/policies/${policy.id}`,
            },
          ]),
        ),
        role_assignments: Object.fromEntries(
          baseline.records.roles.map((role, index) => [
            role.id,
            {
              assigned_to: `Owner ${index + 1}`,
              alternate: `Alternate ${index + 1}`,
              approved_by: "Management",
            },
          ]),
        ),
        risk_acceptance: {
          accepted: true,
          approved_by: "Management",
          approval_date: "2026-12-24",
          record_link: "https://evidence.example/risk-acceptance",
          notes: "Quarterly review scheduled.",
        },
        privacy_notice: {
          checklist: Object.fromEntries(
            baseline.records.privacy_notice.checklist.map((item) => [item.id, true]),
          ),
          published: true,
          published_at: "2026-12-24",
          published_url: "https://example.com/privacy",
          reviewed_by: "Legal",
        },
        subprocessors: Object.fromEntries(
          pendingVendors.map((vendor) => [
            vendor.id,
            {
              reviewed: true,
              reviewed_by: "Security Owner",
              review_date: "2026-12-24",
              evidence_link: "https://evidence.example/vendor-review",
            },
          ]),
        ),
        tasks: {
          "access-reviews": {
            status: "done",
            completed_by: "Security Owner",
            completed_at: "2026-12-24",
            evidence_link: "https://evidence.example/access-reviews",
          },
          "ops-incident": {
            status: "in_progress",
            completed_by: "Security Owner",
            notes: "Scheduled for next week.",
          },
          "ops-drill": {
            status: "done",
            completed_by: "Operations Lead",
            completed_at: "2026-12-24",
            evidence_link: "https://evidence.example/restore-drill",
          },
        },
      });

      const readiness = buildSoc2Readiness({
        complianceDir,
        env: {},
        users: [adminUser({ mfa_enabled: true })],
        records: updated.records,
        recordsStored: updated.stored,
        recordsUpdatedAt: updated.updated_at,
      });

      assert.equal(readiness.records.stored, true);
      assert.equal(readiness.records.updated_at, updated.updated_at);
      assert.equal(readiness.artifacts.policies_approved, 13);
      assert.equal(readiness.artifacts.policies_pending, 0);
      assert.equal(readiness.artifacts.roles_unassigned, 0);
      assert.equal(readiness.artifacts.subprocessors_pending, 0);

      const steps = new Map(
        readiness.sections.flatMap((section) => section.steps).map((step) => [step.id, step]),
      );
      assert.equal(steps.get("governance-approvals")?.status, "done");
      assert.equal(steps.get("governance-roles")?.status, "done");
      assert.equal(steps.get("governance-risk")?.status, "done");
      assert.equal(steps.get("privacy-notice")?.status, "done");
      assert.equal(steps.get("privacy-subprocessors")?.status, "done");
      assert.equal(steps.get("access-reviews")?.status, "done");
      assert.equal(steps.get("access-reviews")?.record?.completed_by, "Security Owner");
      assert.equal(steps.get("ops-incident")?.status, "in_progress");
      assert.equal(steps.get("ops-drill")?.status, "done");
      assert.equal(steps.get("governance-approvals")?.action, "policies");
      assert.equal(steps.get("governance-roles")?.action, "roles");
      assert.equal(steps.get("privacy-subprocessors")?.action, "subprocessors");
      assert.equal(steps.get("access-mfa")?.action, "settings-mfa");
      assert.equal(steps.get("ops-alerts")?.action, "settings-alerts");
      assert.equal(steps.get("ops-backup")?.action, "settings-backups");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("SOC 2 records API", () => {
  it("saves records from the UI, persists them encrypted, and runs a restore drill", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-soc2-records-api-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: {
        TEAMS_REQUIRE_MFA_FOR_ADMINS: "",
        TEAMS_MFA_ENROLLMENT_BREAK_GLASS: "",
        TEAMS_SECURITY_ALERT_WEBHOOK: "",
        TEAMS_SECURITY_ALERT_MIN_SEVERITY: "",
        TEAMS_BACKUP_DIR: "",
        TEAMS_BACKUP_INTERVAL_MS: "",
        TEAMS_BACKUP_KEEP: "",
      },
    });
    try {
      await waitForHealthy(server);
      const base = `http://127.0.0.1:${server.port}`;
      const cookie = await loginUi(server.port);

      const initialRes = await fetch(`${base}/api/soc2`, { headers: { cookie } });
      assert.equal(initialRes.status, 200);
      const initial = (await initialRes.json()) as {
        records: {
          stored: boolean;
          policies: Array<{ id: string; approved: boolean }>;
          roles: Array<{ id: string }>;
          tasks: Record<string, unknown>;
        };
      };
      assert.equal(initial.records.stored, false);
      assert.equal(initial.records.policies.length, 13);
      assert.equal(initial.records.roles.length >= 6, true);
      assert.deepEqual(initial.records.tasks, {});

      const invalidRes = await fetch(`${base}/api/soc2/records`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          policy_approvals: { "information-security-policy": { approved: true } },
        }),
      });
      assert.equal(invalidRes.status, 400);
      const invalidBody = (await invalidRes.json()) as { error: string };
      assert.match(invalidBody.error, /approved_by is required/);

      const recordsRes = await fetch(`${base}/api/soc2/records`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          policy_approvals: {
            "information-security-policy": {
              approved: true,
              approved_by: "Management",
              approval_date: "2026-12-24",
              record_link: "https://evidence.example/approvals",
            },
          },
          role_assignments: {
            "security-owner": { assigned_to: "Jordan Doe", approved_by: "Management" },
          },
          tasks: {
            "access-reviews": {
              status: "done",
              completed_by: "Security Owner",
              completed_at: "2026-12-24",
              evidence_link: "https://evidence.example/access-review",
            },
          },
        }),
      });
      assert.equal(recordsRes.status, 200);
      const recordsBody = (await recordsRes.json()) as {
        ok: boolean;
        changed_sections: string[];
        records: {
          stored: boolean;
          updated_at: string | null;
          policies: Array<{ id: string; approved: boolean }>;
          roles: Array<{ id: string; assigned_to: string }>;
          tasks: Record<string, { status: string; completed_by: string }>;
        };
        artifacts: { policies_approved: number };
        sections: Array<{ steps: Array<{ id: string; status: string }> }>;
      };
      assert.equal(recordsBody.ok, true);
      assert.deepEqual(recordsBody.changed_sections, [
        "policy_approvals",
        "role_assignments",
        "tasks",
      ]);
      assert.equal(recordsBody.records.stored, true);
      assert.ok(recordsBody.records.updated_at);
      assert.equal(recordsBody.records.policies.find((p) => p.id === "information-security-policy")?.approved, true);
      assert.equal(
        recordsBody.records.roles.find((role) => role.id === "security-owner")?.assigned_to,
        "Jordan Doe",
      );
      assert.equal(recordsBody.records.tasks["access-reviews"]?.status, "done");
      assert.equal(recordsBody.artifacts.policies_approved, 1);
      const steps = new Map(
        recordsBody.sections.flatMap((section) => section.steps).map((step) => [step.id, step]),
      );
      assert.equal(steps.get("governance-approvals")?.status, "in_progress");
      assert.equal(steps.get("access-reviews")?.status, "done");

      const file = join(stateRoot, "compliance-records.json");
      assert.equal(existsSync(file), true);
      assert.equal(statSync(file).mode & 0o777, 0o600);
      const raw = readFileSync(file, "utf8");
      assert.equal(raw.includes("Jordan Doe"), false);
      assert.match(raw, /"format":\s*"teams-app-secrets"/);

      const backupDir = join(stateRoot, "backups");
      const settingsRes = await fetch(`${base}/api/soc2/settings`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          backup_enabled: true,
          backup_directory: backupDir,
          backup_interval_hours: 24,
          backup_keep: 2,
        }),
      });
      assert.equal(settingsRes.status, 200);

      const drillWithoutBackup = await fetch(`${base}/api/soc2/backups/drill`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(drillWithoutBackup.status, 400);
      const drillError = (await drillWithoutBackup.json()) as { error: string };
      assert.match(drillError.error, /No encrypted backup archive/i);

      let backupRes = await fetch(`${base}/api/soc2/backups/run`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      if (backupRes.status === 409) {
        await new Promise((resolveDelay) => setTimeout(resolveDelay, 600));
        backupRes = await fetch(`${base}/api/soc2/backups/run`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: "{}",
        });
      }
      assert.equal(backupRes.status, 200);

      const drillRes = await fetch(`${base}/api/soc2/backups/drill`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(drillRes.status, 200);
      const drillBody = (await drillRes.json()) as {
        ok: boolean;
        drill: { ok: boolean; file_count: number; archive_path: string; restored_sqlite: unknown[] };
        records: { tasks: Record<string, { status: string; evidence_link: string; completed_by: string }> };
        sections: Array<{ steps: Array<{ id: string; status: string; record?: { status: string } }> }>;
      };
      assert.equal(drillBody.ok, true);
      assert.equal(drillBody.drill.ok, true);
      assert.ok(drillBody.drill.file_count >= 1);
      assert.equal(drillBody.records.tasks["ops-drill"]?.status, "done");
      assert.equal(drillBody.records.tasks["ops-drill"]?.evidence_link, drillBody.drill.archive_path);
      assert.equal(drillBody.records.tasks["ops-drill"]?.completed_by, "test-user");
      const drillStep = drillBody.sections
        .flatMap((section) => section.steps)
        .find((step) => step.id === "ops-drill");
      assert.equal(drillStep?.status, "done");
      assert.equal(drillStep?.record?.status, "done");
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});
