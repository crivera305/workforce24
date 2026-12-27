import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { ComplianceRecordsStore } from "../bot/lib/compliance-records.js";
import type { PortalUserSummary } from "../bot/lib/portal-users.js";
import {
  HIPAA_FRAMEWORK,
  buildHipaaReadiness,
  readHipaaPolicyDocument,
} from "../bot/lib/hipaa-readiness.js";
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
    created_at: "2026-12-26T00:00:00.000Z",
    updated_at: "2026-12-26T00:00:00.000Z",
    last_login_at: null,
    ...overrides,
  };
}

describe("HIPAA readiness summary", () => {
  it("reuses the shared safeguards and reports outstanding HIPAA actions", () => {
    const readiness = buildHipaaReadiness({
      env: {},
      complianceDir,
      users: [adminUser()],
      now: new Date("2026-12-26T12:00:00.000Z"),
    });

    assert.equal(readiness.framework, "hipaa");
    assert.equal(readiness.label, "HIPAA");
    assert.equal(readiness.api_base, "/api/hipaa");
    assert.equal(readiness.status, "not_attested");
    assert.equal(readiness.generated_at, "2026-12-26T12:00:00.000Z");
    assert.ok(readiness.sections.length >= 6);
    assert.ok(readiness.progress.total >= 20);
    assert.equal(
      readiness.progress.done + readiness.progress.in_progress + readiness.progress.todo,
      readiness.progress.total,
    );
    assert.equal(readiness.artifacts.controls, 21);
    assert.equal(readiness.artifacts.criteria, 7);
    assert.equal(readiness.artifacts.policies, 5);
    assert.equal(readiness.artifacts.policies_pending, 5);
    assert.equal(readiness.artifacts.policies_approved, 0);
    assert.equal(readiness.artifacts.roles_unassigned, 8);
    assert.equal(readiness.artifacts.baas_pending, 16);

    const checks = new Map(readiness.live_checks.map((check) => [check.id, check]));
    assert.equal(checks.get("team-isolation")?.ok, true);
    assert.equal(checks.get("encryption-at-rest")?.ok, true);
    assert.equal(checks.get("audit-trail")?.ok, true);
    assert.equal(checks.get("admin-mfa")?.ok, false);
    assert.equal(checks.get("security-event-retention")?.ok, false);
    assert.match(checks.get("security-event-retention")?.detail ?? "", /six years/i);

    assert.equal(readiness.records.policies.length, 5);
    assert.equal(readiness.records.roles.length, 8);
    assert.equal(readiness.records.baas.length, 16);
    assert.equal(readiness.records.baas.filter((row) => row.baseline_pending).length, 16);
    assert.equal(readiness.records.privacy_notice.checklist.length, 5);

    const steps = new Map(
      readiness.sections.flatMap((section) => section.steps).map((step) => [step.id, step]),
    );
    assert.equal(steps.get("hipaa-controls")?.status, "done");
    assert.equal(steps.get("hipaa-approvals")?.status, "todo");
    assert.equal(steps.get("hipaa-approvals")?.action, "policies");
    assert.equal(steps.get("hipaa-roles")?.status, "todo");
    assert.equal(steps.get("hipaa-roles")?.action, "roles");
    assert.equal(steps.get("hipaa-baas")?.status, "todo");
    assert.equal(steps.get("hipaa-baas")?.action, "baas");
    assert.equal(steps.get("hipaa-retention")?.status, "todo");
    assert.equal(steps.get("hipaa-breach-procedure")?.status, "done");
    assert.equal(steps.get("hipaa-npp")?.action, "privacy-notice");
    assert.equal(steps.get("hipaa-mfa")?.action, "settings-mfa");
    assert.equal(steps.get("hipaa-backups")?.action, "settings-backups");
    assert.equal(steps.get("hipaa-monitoring")?.action, "settings-alerts");
    assert.equal(steps.get("hipaa-drill")?.action, "restore-drill");
  });

  it("marks HIPAA steps done when records, settings, retention, and BAAs are complete", () => {
    const root = mkdtempSync(join(tmpdir(), "teams-hipaa-records-readiness-"));
    const backupDir = mkdtempSync(join(tmpdir(), "teams-hipaa-backups-"));
    try {
      const store = new ComplianceRecordsStore({ stateRootDir: root });
      const baseline = buildHipaaReadiness({ complianceDir, env: {}, users: [adminUser()] });

      const updated = store.update({
        policy_approvals: Object.fromEntries(
          baseline.records.policies.map((policy) => [
            policy.id,
            {
              approved: true,
              approved_by: "Management",
              approval_date: "2026-12-26",
              record_link: `https://evidence.example/hipaa/${policy.id}`,
            },
          ]),
        ),
        role_assignments: Object.fromEntries(
          baseline.records.roles.map((role, index) => [
            role.id,
            {
              assigned_to: `HIPAA Owner ${index + 1}`,
              alternate: `Alternate ${index + 1}`,
              approved_by: "Management",
            },
          ]),
        ),
        baas: Object.fromEntries(
          baseline.records.baas.map((baa) => [
            baa.id,
            {
              executed: true,
              signatory: "Legal Counsel",
              executed_date: "2026-12-26",
              evidence_link: `https://evidence.example/baas/${baa.id}`,
            },
          ]),
        ),
        hipaa_privacy_notice: {
          checklist: Object.fromEntries(
            baseline.records.privacy_notice.checklist.map((item) => [item.id, true]),
          ),
          published: true,
          published_at: "2026-12-26",
          published_url: "https://example.com/hipaa-notice",
          reviewed_by: "Privacy Officer",
        },
        tasks: {
          "hipaa-risk-analysis": {
            status: "done",
            completed_by: "Security Officer",
            completed_at: "2026-12-26",
            evidence_link: "https://evidence.example/hipaa-risk-analysis",
          },
          "hipaa-drill": {
            status: "done",
            completed_by: "Operations Lead",
            completed_at: "2026-12-26",
            evidence_link: "https://evidence.example/hipaa-drill",
          },
          "hipaa-breach-tabletop": {
            status: "done",
            completed_by: "Privacy Officer",
            completed_at: "2026-12-26",
            evidence_link: "https://evidence.example/breach-tabletop",
          },
          "hipaa-evaluation": {
            status: "done",
            completed_by: "Security Officer",
            completed_at: "2026-12-26",
            evidence_link: "https://evidence.example/hipaa-evaluation",
          },
        },
      });

      assert.equal(existsSync(join(root, "compliance-records.json")), true);
      assert.equal(statSync(join(root, "compliance-records.json")).mode & 0o777, 0o600);
      const raw = readFileSync(join(root, "compliance-records.json"), "utf8");
      assert.equal(raw.includes("Legal Counsel"), false);
      assert.match(raw, /"format":\s*"teams-app-secrets"/);

      writeFileSync(join(backupDir, "teams-backup-20261226-120000.tmbak"), "backup");
      const readiness = buildHipaaReadiness({
        complianceDir,
        env: {
          TEAMS_REQUIRE_MFA_FOR_ADMINS: "1",
          TEAMS_SECURITY_ALERT_WEBHOOK: "https://alerts.example/hook",
          TEAMS_BACKUP_DIR: backupDir,
          TEAMS_SECURITY_EVENT_RETENTION_DAYS: "2190",
        },
        users: [adminUser({ mfa_enabled: true })],
        records: updated.records,
        recordsStored: updated.stored,
        recordsUpdatedAt: updated.updated_at,
      });

      assert.equal(readiness.records.stored, true);
      assert.equal(readiness.artifacts.policies_approved, 5);
      assert.equal(readiness.artifacts.policies_pending, 0);
      assert.equal(readiness.artifacts.roles_unassigned, 0);
      assert.equal(readiness.artifacts.baas_pending, 0);

      const checks = new Map(readiness.live_checks.map((check) => [check.id, check]));
      assert.equal(checks.get("admin-mfa")?.ok, true);
      assert.equal(checks.get("alert-routing")?.ok, true);
      assert.equal(checks.get("encrypted-backups")?.ok, true);
      assert.equal(checks.get("security-event-retention")?.ok, true);

      const steps = new Map(
        readiness.sections.flatMap((section) => section.steps).map((step) => [step.id, step]),
      );
      assert.equal(steps.get("hipaa-approvals")?.status, "done");
      assert.equal(steps.get("hipaa-roles")?.status, "done");
      assert.equal(steps.get("hipaa-baas")?.status, "done");
      assert.equal(steps.get("hipaa-npp")?.status, "done");
      assert.equal(steps.get("hipaa-risk-analysis")?.status, "done");
      assert.equal(steps.get("hipaa-mfa")?.status, "done");
      assert.equal(steps.get("hipaa-retention")?.status, "done");
      assert.equal(steps.get("hipaa-backups")?.status, "done");
      assert.equal(steps.get("hipaa-monitoring")?.status, "done");
      assert.equal(steps.get("hipaa-drill")?.status, "done");
      assert.equal(steps.get("hipaa-breach-tabletop")?.status, "done");
      assert.equal(steps.get("hipaa-evaluation")?.status, "done");
    } finally {
      rmSync(root, { recursive: true, force: true });
      rmSync(backupDir, { recursive: true, force: true });
    }
  });

  it("validates BAA review records", () => {
    const root = mkdtempSync(join(tmpdir(), "teams-hipaa-baa-validation-"));
    try {
      const store = new ComplianceRecordsStore({ stateRootDir: root });
      assert.throws(
        () =>
          store.update({
            baas: { cursor: { executed: true, evidence_link: "https://example.com/baa" } },
          }),
        /signatory is required/,
      );
      assert.throws(
        () =>
          store.update({
            baas: {
              cursor: {
                executed: true,
                signatory: "Legal",
                executed_date: "26/12/2026",
              },
            },
          }),
        /YYYY-MM-DD/,
      );
      assert.throws(
        () =>
          store.update({
            baas: {
              cursor: {
                executed: true,
                signatory: "Legal",
                executed_date: "2026-12-26",
                evidence_link: "javascript:alert(1)",
              },
            },
          }),
        /http\(s\) URL/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("HIPAA policy documents", () => {
  it("reads policy content from the HIPAA policy directory and rejects unsafe ids", () => {
    const policy = readHipaaPolicyDocument("hipaa-security-rule-policy", complianceDir);
    assert.ok(policy);
    assert.equal(policy.title, "HIPAA Security Rule Policy");
    assert.equal(policy.owner, "Security Owner");
    assert.equal(policy.version, "1.0");
    assert.equal(policy.effective_date, "2026-12-26");
    assert.equal(policy.source, "compliance/hipaa/policies/hipaa-security-rule-policy.md");
    assert.match(policy.markdown, /^# HIPAA Security Rule Policy/);
    assert.doesNotMatch(policy.markdown, /^---/);
    assert.equal(HIPAA_FRAMEWORK.privacyNoticeRecordKey, "hipaa_privacy_notice");
    assert.equal(HIPAA_FRAMEWORK.drillTaskId, "hipaa-drill");
    assert.equal(readHipaaPolicyDocument("not-a-policy", complianceDir), null);
    assert.equal(readHipaaPolicyDocument("../approvals", complianceDir), null);
    assert.equal(readHipaaPolicyDocument("hipaa-security-rule-policy/../../approvals", complianceDir), null);
  });
});

describe("HIPAA readiness API", () => {
  it("serves HIPAA readiness and policies, persists BAA/privacy records separately from SOC 2", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-hipaa-api-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
      env: {
        TEAMS_SECURITY_EVENT_RETENTION_DAYS: "2190",
        TEAMS_REQUIRE_MFA_FOR_ADMINS: "",
        TEAMS_SECURITY_ALERT_WEBHOOK: "",
        TEAMS_BACKUP_DIR: "",
      },
    });
    try {
      await waitForHealthy(server);
      const base = `http://127.0.0.1:${server.port}`;
      const cookie = await loginUi(server.port);

      const headers = { cookie };
      const res = await fetch(`${base}/api/hipaa`, { headers });
      assert.equal(res.status, 200);
      const payload = (await res.json()) as {
        framework: string;
        label: string;
        status: string;
        sections: Array<{ id: string; steps: Array<{ id: string; status: string }> }>;
        live_checks: Array<{ id: string; ok: boolean }>;
        records: {
          policies: Array<{ id: string }>;
          roles: Array<{ id: string }>;
          baas: Array<{ id: string; executed: boolean }>;
          privacy_notice: { checklist: Array<{ id: string }>; published: boolean };
        };
        progress: { total: number; percent: number };
      };
      assert.equal(payload.framework, "hipaa");
      assert.equal(payload.label, "HIPAA");
      assert.equal(payload.status, "not_attested");
      assert.equal(payload.sections.length >= 6, true);
      assert.equal(payload.progress.total >= 20, true);
      assert.equal(payload.records.policies.length, 5);
      assert.equal(payload.records.roles.length, 8);
      assert.equal(payload.records.baas.length, 16);
      assert.equal(payload.records.privacy_notice.checklist.length, 5);
      const retention = payload.live_checks.find((check) => check.id === "security-event-retention");
      assert.equal(retention?.ok, true);

      const policyRes = await fetch(
        `${base}/api/hipaa/policies/hipaa-breach-notification-policy`,
        { headers },
      );
      assert.equal(policyRes.status, 200);
      const policyPayload = (await policyRes.json()) as {
        policy: { id: string; title: string; source: string; markdown: string };
      };
      assert.equal(policyPayload.policy.id, "hipaa-breach-notification-policy");
      assert.equal(policyPayload.policy.title, "HIPAA Breach Notification Policy");
      assert.equal(
        policyPayload.policy.source,
        "compliance/hipaa/policies/hipaa-breach-notification-policy.md",
      );
      assert.match(policyPayload.policy.markdown, /60 days/i);

      const missingPolicyRes = await fetch(`${base}/api/hipaa/policies/does-not-exist`, { headers });
      assert.equal(missingPolicyRes.status, 404);
      const invalidPolicyRes = await fetch(`${base}/api/hipaa/policies/%2E%2E%2Fapprovals`, {
        headers,
      });
      assert.equal(invalidPolicyRes.status, 400);

      const invalidRecordsRes = await fetch(`${base}/api/hipaa/records`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ baas: { cursor: { executed: true } } }),
      });
      assert.equal(invalidRecordsRes.status, 400);
      const invalidBody = (await invalidRecordsRes.json()) as { error: string };
      assert.match(invalidBody.error, /signatory is required/);

      const firstBaa = payload.records.baas[0];
      const recordsRes = await fetch(`${base}/api/hipaa/records`, {
        method: "PATCH",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          baas: {
            [firstBaa.id]: {
              executed: true,
              signatory: "General Counsel",
              executed_date: "2026-12-26",
              evidence_link: "https://evidence.example/baa/cursor",
            },
          },
          privacy_notice: {
            checklist: Object.fromEntries(
              payload.records.privacy_notice.checklist.map((item) => [item.id, true]),
            ),
            published: true,
            published_at: "2026-12-26",
            published_url: "https://example.com/hipaa-notice",
            reviewed_by: "Privacy Officer",
          },
          tasks: {
            "hipaa-risk-analysis": {
              status: "done",
              completed_by: "Security Officer",
              completed_at: "2026-12-26",
              evidence_link: "https://evidence.example/risk-analysis",
            },
          },
        }),
      });
      assert.equal(recordsRes.status, 200);
      const recordsBody = (await recordsRes.json()) as {
        ok: boolean;
        changed_sections: string[];
        framework: string;
        records: {
          stored: boolean;
          baas: Array<{ id: string; executed: boolean; signatory: string }>;
          privacy_notice: {
            published: boolean;
            published_url: string;
            checklist: Array<{ id: string; checked: boolean }>;
          };
          policies: Array<{ id: string }>;
        };
        sections: Array<{ steps: Array<{ id: string; status: string }> }>;
      };
      assert.equal(recordsBody.ok, true);
      assert.equal(recordsBody.framework, "hipaa");
      assert.equal(recordsBody.changed_sections.includes("baas"), true);
      assert.equal(recordsBody.changed_sections.includes("privacy_notice"), true);
      assert.equal(recordsBody.records.stored, true);
      assert.equal(
        recordsBody.records.baas.find((baa) => baa.id === firstBaa.id)?.executed,
        true,
      );
      assert.equal(recordsBody.records.privacy_notice.published, true);
      assert.equal(recordsBody.records.privacy_notice.published_url, "https://example.com/hipaa-notice");
      assert.equal(
        recordsBody.records.privacy_notice.checklist.every((item) => item.checked),
        true,
      );
      const steps = new Map(
        recordsBody.sections.flatMap((section) => section.steps).map((step) => [step.id, step]),
      );
      assert.equal(steps.get("hipaa-baas")?.status, "in_progress");
      assert.equal(steps.get("hipaa-npp")?.status, "done");
      assert.equal(steps.get("hipaa-risk-analysis")?.status, "done");

      // HIPAA records are stored under hipaa_privacy_notice and do not leak into SOC 2 records.
      const soc2Res = await fetch(`${base}/api/soc2`, { headers });
      assert.equal(soc2Res.status, 200);
      const soc2Payload = (await soc2Res.json()) as {
        framework: string;
        records: {
          stored: boolean;
          privacy_notice: { published: boolean };
          baas: Array<{ executed: boolean }>;
        };
        artifacts: { policies_approved: number };
      };
      assert.equal(soc2Payload.framework, "soc2");
      assert.equal(soc2Payload.records.stored, true);
      assert.equal(soc2Payload.records.privacy_notice.published, false);
      assert.equal(soc2Payload.artifacts.policies_approved, 0);

      const storedRaw = readFileSync(join(stateRoot, "compliance-records.json"), "utf8");
      assert.equal(storedRaw.includes("General Counsel"), false);
      assert.match(storedRaw, /"format":\s*"teams-app-secrets"/);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });

  it("rejects unauthenticated HIPAA API access", async () => {
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-hipaa-api-rbac-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    try {
      await waitForHealthy(server);
      const res = await fetch(`http://127.0.0.1:${server.port}/api/hipaa`);
      assert.equal(res.status, 401);
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});
