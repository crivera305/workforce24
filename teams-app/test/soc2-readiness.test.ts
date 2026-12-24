import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import type { PortalUserSummary } from "../bot/lib/portal-users.js";
import { buildSoc2Readiness, readSoc2PolicyDocument } from "../bot/lib/soc2-readiness.js";
import { authorizePortalRequest } from "../ui/rbac.js";
import { readClientAsset } from "../ui/client-source.js";
import { loginUi, startUiServer, waitForHealthy } from "./ui-server-support.js";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const publicHtml = () =>
  readFileSync(join(projectRoot, "ui", "public", "index.html"), "utf8");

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

describe("SOC 2 readiness summary", () => {
  it("summarizes the live compliance artifacts and outstanding actions", () => {
    const readiness = buildSoc2Readiness({
      env: {},
      complianceDir: resolve(projectRoot, "..", "compliance"),
      users: [adminUser()],
      now: new Date("2026-12-24T12:00:00.000Z"),
    });

    assert.equal(readiness.status, "not_certified");
    assert.equal(readiness.generated_at, "2026-12-24T12:00:00.000Z");
    assert.ok(readiness.sections.length >= 5);
    assert.ok(readiness.progress.total >= 15);
    assert.equal(
      readiness.progress.done + readiness.progress.in_progress + readiness.progress.todo,
      readiness.progress.total,
    );
    assert.ok(readiness.artifacts.controls && readiness.artifacts.controls > 0);
    assert.ok(readiness.artifacts.criteria && readiness.artifacts.criteria >= 20);
    assert.ok(readiness.artifacts.policies && readiness.artifacts.policies >= 12);
    assert.equal(readiness.artifacts.policies_pending, 13);
    assert.equal(readiness.artifacts.policies_approved, 0);
    assert.ok((readiness.artifacts.roles_unassigned ?? 0) >= 6);

    const checks = new Map(readiness.live_checks.map((check) => [check.id, check]));
    assert.equal(checks.get("team-isolation")?.ok, true);
    assert.equal(checks.get("admin-mfa")?.ok, false);
    assert.match(checks.get("admin-mfa")?.detail ?? "", /Admin MFA enforcement/);
    assert.equal(checks.get("alert-routing")?.ok, false);
    assert.equal(checks.get("audit-trail")?.ok, true);

    const approvalsStep = readiness.sections
      .flatMap((section) => section.steps)
      .find((step) => step.id === "governance-approvals");
    assert.equal(approvalsStep?.status, "todo");
    assert.match(approvalsStep?.description ?? "", /0 of 13 policies/);

    const mfaStep = readiness.sections
      .flatMap((section) => section.steps)
      .find((step) => step.id === "access-mfa");
    assert.equal(mfaStep?.status, "todo");
  });

  it("marks live checks and governance actions done when configured", () => {
    const complianceDir = mkdtempSync(join(tmpdir(), "teams-soc2-compliance-"));
    const backupDir = mkdtempSync(join(tmpdir(), "teams-soc2-backups-"));
    try {
      mkdirSync(join(complianceDir, "policies"), { recursive: true });
      writeFileSync(
        join(complianceDir, "controls.json"),
        JSON.stringify({ criteria_scope: ["CC1", "CC2"], controls: [{ id: "GOV-01" }] }),
      );
      writeFileSync(
        join(complianceDir, "policies", "information-security-policy.md"),
        "# Policy\n",
      );
      writeFileSync(
        join(complianceDir, "approvals.md"),
        [
          "# Approvals",
          "",
          "## Policy approvals",
          "",
          "| Document | Version | Effective date | Owner | Approved by | Approval date | Signature / record link |",
          "| --- | --- | --- | --- | --- | --- | --- |",
          "| Information Security Policy | 1.0 | 2026-12-24 | Security Owner | Management | 2026-12-24 | signed-record-1 |",
          "",
          "## Next section",
        ].join("\n"),
      );
      writeFileSync(
        join(complianceDir, "roles-and-responsibilities.md"),
        "| Management | Approves policies | Jordan Doe |\n",
      );
      writeFileSync(
        join(complianceDir, "subprocessor-register.md"),
        "| Vendor | DPA |\n| --- | --- |\n| Example | Complete |\n",
      );
      writeFileSync(
        join(complianceDir, "privacy-notice.md"),
        "# Privacy Notice\n\nNo remaining checklist items.\n",
      );
      writeFileSync(join(backupDir, "teams-backup-20261224-120000.tmbak"), "backup");

      const readiness = buildSoc2Readiness({
        complianceDir,
        env: {
          TEAMS_REQUIRE_MFA_FOR_ADMINS: "1",
          TEAMS_SECURITY_ALERT_WEBHOOK: "https://alerts.example/hook",
          TEAMS_BACKUP_DIR: backupDir,
        },
        users: [
          adminUser({ mfa_enabled: true }),
          adminUser({
            id: "u-admin-2",
            username: "admin2",
            passkey_count: 1,
          }),
        ],
      });

      const checks = new Map(readiness.live_checks.map((check) => [check.id, check]));
      assert.equal(checks.get("admin-mfa")?.ok, true);
      assert.equal(checks.get("alert-routing")?.ok, true);
      assert.equal(checks.get("encrypted-backups")?.ok, true);

      const steps = new Map(
        readiness.sections.flatMap((section) => section.steps).map((step) => [step.id, step]),
      );
      assert.equal(steps.get("governance-approvals")?.status, "done");
      assert.equal(steps.get("governance-roles")?.status, "done");
      assert.equal(steps.get("access-mfa")?.status, "done");
      assert.equal(steps.get("ops-alerts")?.status, "done");
      assert.equal(steps.get("ops-backup")?.status, "done");
      assert.equal(steps.get("privacy-subprocessors")?.status, "done");
    } finally {
      rmSync(complianceDir, { recursive: true, force: true });
      rmSync(backupDir, { recursive: true, force: true });
    }
  });

  it("wires the Super Admin SOC 2 page into navigation, client UI, and API RBAC", () => {
    const html = publicHtml();
    assert.match(html, /href="\/admin\/compliance\/soc2"/);
    assert.match(html, /data-super-admin-page="soc2"/);
    assert.match(html, /id="hs-nav-compliance"/);
    assert.match(html, /id="hs-compliance-subnav"/);
    assert.match(html, /data-super-admin-group="compliance"/);
    assert.match(html, /id="admin-soc2-panel"/);
    assert.match(html, /id="soc2-content"/);

    const app = readClientAsset("app.js").text;
    assert.match(app, /adminSection === "soc2"/);
    assert.match(app, /\/admin\/compliance\/soc2/);
    assert.match(app, /setComplianceNavExpanded/);
    assert.match(app, /loadSoc2Readiness/);
    assert.match(app, /api\("\/api\/soc2"\)/);
    assert.match(app, /soc2-refresh-btn/);
    assert.match(app, /\/api\/soc2\/settings/);
    assert.match(app, /\/api\/soc2\/records/);
    assert.match(app, /\/api\/soc2\/backups\/run/);
    assert.match(app, /\/api\/soc2\/backups\/drill/);
    assert.match(app, /\/api\/soc2\/policies\//);
    assert.match(app, /id="soc2-settings-form"/);
    assert.match(app, /soc2-record-form/);
    assert.match(app, /soc2-policy-link/);
    assert.match(app, /soc2-policy-modal/);
    assert.match(app, /soc2-wizard-card/);
    assert.match(app, /data-soc2-wizard-overview/);
    assert.match(app, /data-soc2-wizard-next/);
    assert.match(app, /data-soc2-wizard-jump/);
    assert.match(app, /data-soc2-step-details/);
    assert.match(app, /data-soc2-check-detail/);
    assert.match(app, /openSoc2CheckDetails/);
    assert.match(app, /soc2-step-modal/);
    assert.match(app, /openSoc2StepDetailsModal/);

    const styles = readClientAsset("styles.css").text;
    assert.match(styles, /\.soc2-hero\s*\{/);
    assert.match(styles, /\.soc2-task\s*\{/);
    assert.match(styles, /\.soc2-settings-form\s*\{/);
    assert.match(styles, /\.soc2-record-panel\s*\{/);
    assert.match(styles, /\.soc2-policy-modal\s*\{/);
    assert.match(styles, /\.soc2-wizard\s*\{/);
    assert.match(styles, /\.soc2-wizard-card\s*\{/);
    assert.match(styles, /\.soc2-wizard-modal\s*\{/);
    assert.match(styles, /\.soc2-step-modal\s*\{/);
    assert.match(styles, /\.soc2-check-button\s*\{/);

    const superAllowed = authorizePortalRequest("team_admin", "GET", "/api/soc2", {
      superAdmin: true,
    });
    assert.equal(superAllowed.allowed, true);
    const teamAdminDenied = authorizePortalRequest("team_admin", "GET", "/api/soc2");
    assert.equal(teamAdminDenied.allowed, false);
    if (!teamAdminDenied.allowed) assert.equal(teamAdminDenied.status, 403);
    const teamAdminPatchDenied = authorizePortalRequest(
      "team_admin",
      "PATCH",
      "/api/soc2/settings",
    );
    assert.equal(teamAdminPatchDenied.allowed, false);
    const teamAdminRecordsDenied = authorizePortalRequest(
      "team_admin",
      "PATCH",
      "/api/soc2/records",
    );
    assert.equal(teamAdminRecordsDenied.allowed, false);
    const teamAdminDrillDenied = authorizePortalRequest(
      "team_admin",
      "POST",
      "/api/soc2/backups/drill",
    );
    assert.equal(teamAdminDrillDenied.allowed, false);
    const teamAdminPolicyDenied = authorizePortalRequest(
      "team_admin",
      "GET",
      "/api/soc2/policies/incident-response-policy",
    );
    assert.equal(teamAdminPolicyDenied.allowed, false);
  });
});

describe("SOC 2 policy documents", () => {
  it("reads policy content and rejects unknown or unsafe ids", () => {
    const dir = resolve(projectRoot, "..", "compliance");
    const policy = readSoc2PolicyDocument("incident-response-policy", dir);
    assert.ok(policy);
    assert.equal(policy.title, "Incident Response Policy");
    assert.equal(policy.owner, "Security Owner");
    assert.equal(policy.version, "1.0");
    assert.equal(policy.effective_date, "2026-12-24");
    assert.equal(policy.source, "compliance/policies/incident-response-policy.md");
    assert.match(policy.markdown, /^# Incident Response Policy/);
    assert.match(policy.markdown, /## 6\. Breach Notification/);
    assert.doesNotMatch(policy.markdown, /^---/);
    assert.equal(readSoc2PolicyDocument("not-a-policy", dir), null);
    assert.equal(readSoc2PolicyDocument("../approvals", dir), null);
    assert.equal(readSoc2PolicyDocument("incident-response-policy/../../approvals", dir), null);
  });
});

describe("SOC 2 readiness API", () => {
  it("serves the readiness payload to the platform super admin", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-soc2-api-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      const res = await fetch(`http://127.0.0.1:${server.port}/api/soc2`, {
        headers: { cookie },
      });
      assert.equal(res.status, 200);
      const payload = (await res.json()) as {
        status: string;
        sections: Array<{ id: string; steps: Array<{ id: string; status: string }> }>;
        live_checks: Array<{ id: string; ok: boolean }>;
        progress: { total: number; percent: number };
      };
      assert.equal(payload.status, "not_certified");
      assert.ok(payload.sections.length >= 5);
      assert.ok(payload.live_checks.some((check) => check.id === "admin-mfa"));
      assert.ok(payload.progress.total >= 15);
      assert.ok(payload.progress.percent >= 0 && payload.progress.percent <= 100);

      const base = `http://127.0.0.1:${server.port}`;
      const policyRes = await fetch(`${base}/api/soc2/policies/incident-response-policy`, {
        headers: { cookie },
      });
      assert.equal(policyRes.status, 200);
      const policyPayload = (await policyRes.json()) as {
        policy: { id: string; title: string; markdown: string; source: string };
      };
      assert.equal(policyPayload.policy.id, "incident-response-policy");
      assert.equal(policyPayload.policy.title, "Incident Response Policy");
      assert.equal(
        policyPayload.policy.source,
        "compliance/policies/incident-response-policy.md",
      );
      assert.match(policyPayload.policy.markdown, /Severity Levels/);

      const missingPolicyRes = await fetch(`${base}/api/soc2/policies/does-not-exist`, {
        headers: { cookie },
      });
      assert.equal(missingPolicyRes.status, 404);
      const invalidPolicyRes = await fetch(`${base}/api/soc2/policies/%2E%2E%2Fapprovals`, {
        headers: { cookie },
      });
      assert.equal(invalidPolicyRes.status, 400);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});
