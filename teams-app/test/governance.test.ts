import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import type { WorkflowStep } from "../bot/lib/types.js";

const STATE_ROOT = mkdtempSync(join(tmpdir(), "teams-governance-test-"));
const TEST_KEY = randomBytes(32).toString("base64");
process.env.TEAMS_STATE_ROOT = STATE_ROOT;
process.env.TEAMS_SECRETS_KEY = TEST_KEY;
process.env.TEAMS_SECRETS_KEY_FILE = "";

const { createFileKv } = await import("../bot/lib/file-kv.js");
const crypto = await import("../bot/lib/data-crypto.js");
const { teamPaths, withTeam } = await import("../bot/lib/paths.js");
const { readYamlFile } = await import("../bot/lib/yaml.js");
const { createMaterializedTempTeam, removeTempTeam } = await import("./temp-team.js");
const govPolicy = await import("../bot/lib/governance-policy.js");
const govWorkflow = await import("../bot/lib/workflow-governance.js");
const configAudit = await import("../bot/lib/config-audit.js");
const govReport = await import("../bot/lib/governance-report.js");
const teamMod = await import("../bot/lib/team.js");
const teamSettingsMod = await import("../bot/lib/team-settings.js");
const steps = await import("../bot/lib/workflow-steps.js");
const runtime = await import("../bot/lib/runtime.js");
const runtimeDb = await import("../bot/lib/runtime-db.js");
const approvals = await import("../bot/lib/workflow-approvals.js");
const audit = await import("../bot/lib/data-protection-audit.js");
const rbac = await import("../ui/rbac.js");
const uiSupport = await import("./ui-server-support.js");

const createdTeams: string[] = [];

function newTeam(prefix: string): string {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  teamSettingsMod.createTeam({ id, name: `Governance ${prefix}` });
  createdTeams.push(id);
  return id;
}

function step(
  id: string,
  type: string,
  config: Record<string, string> = {},
): WorkflowStep {
  return { id, name: id, type, config };
}

after(() => {
  for (const teamId of createdTeams) {
    try {
      runtimeDb.closeTeamRuntimeDb(teamId);
      teamSettingsMod.deleteTeam(teamId);
    } catch {
      // Best-effort cleanup.
    }
  }
  rmSync(STATE_ROOT, { recursive: true, force: true });
});

describe("governance policy-as-code storage", () => {
  it("defaults to disabled, validates updates, and stores policy-as-code in team config", () => {
    const teamId = newTeam("gov-policy");
    withTeam(teamId, () => {
      const initial = govPolicy.loadGovernancePolicy();
      assert.equal(initial.require_approval_for_app_writes, false);
      assert.deepEqual(initial.approval_apps, []);

      assert.throws(() => govPolicy.normalizeGovernancePolicyPatch({ nope: true }), /Unknown governance/);
      assert.throws(
        () => govPolicy.normalizeGovernancePolicyPatch({ require_approval_for_app_writes: "yes" }),
        /true or false/,
      );
      assert.throws(
        () => govPolicy.normalizeGovernancePolicyPatch({ approval_apps: ["Bad App!"] }),
        /Invalid approval_apps/,
      );
      const tooMany = Array.from({ length: 51 }, (_, i) => `app${i}`);
      assert.throws(
        () => govPolicy.normalizeGovernancePolicyPatch({ approval_apps: tooMany }),
        /at most 50/,
      );

      const saved = govPolicy.saveGovernancePolicy({
        require_approval_for_app_writes: true,
        approval_apps: ["HubSpot", "slack", "hubspot"],
      });
      assert.equal(saved.require_approval_for_app_writes, true);
      assert.deepEqual(saved.approval_apps, ["hubspot", "slack"]);

      const wildcard = govPolicy.saveGovernancePolicy({ approval_apps: ["*", "slack"] });
      assert.deepEqual(wildcard.approval_apps, ["*"]);
      assert.equal(wildcard.require_approval_for_app_writes, true, "partial update preserves flag");
    });

    const policyFile = teamPaths(teamId).governancePolicyPath;
    assert.equal(policyFile, join(teamPaths(teamId).policiesRoot, "governance.yaml"));
    assert.equal(existsSync(policyFile), true);
    const stored = readYamlFile<{
      version: number;
      policy: import("../bot/lib/governance-policy.js").GovernancePolicy;
    }>(policyFile);
    assert.equal(stored.version, 1);
    assert.deepEqual(stored.policy, {
      require_approval_for_app_writes: true,
      approval_apps: ["*"],
    });
    assert.equal(
      existsSync(join(audit.dataProtectionDir(), "teams", teamId, "governance-policy.json")),
      false,
      "policy must not remain in runtime state",
    );
  });

  it("migrates a legacy encrypted governance policy into team config", () => {
    const teamId = newTeam("gov-legacy");
    const legacyPath = join(
      audit.dataProtectionDir(),
      "teams",
      teamId,
      "governance-policy.json",
    );
    crypto.writeEncryptedJsonFile(legacyPath, {
      policy: { require_approval_for_app_writes: true, approval_apps: ["HubSpot", "hubspot"] },
    });

    const loaded = withTeam(teamId, () => govPolicy.loadGovernancePolicy());
    assert.deepEqual(loaded, {
      require_approval_for_app_writes: true,
      approval_apps: ["hubspot"],
    });
    assert.equal(existsSync(legacyPath), false, "legacy file is removed after migration");
    const stored = readYamlFile<{
      version: number;
      policy: import("../bot/lib/governance-policy.js").GovernancePolicy;
    }>(teamPaths(teamId).governancePolicyPath);
    assert.equal(stored.version, 1);
    assert.deepEqual(stored.policy, loaded);
    assert.equal(
      withTeam(teamId, () => govPolicy.migrateLegacyGovernancePolicyForTeam()),
      false,
      "migration is idempotent",
    );
  });
});

describe("workflow governance evaluation", () => {
  const enabled = (apps: string[] = []): import("../bot/lib/governance-policy.js").GovernancePolicy => ({
    require_approval_for_app_writes: true,
    approval_apps: apps,
  });

  it("classifies app writes, HTTP writes, and read steps", () => {
    assert.equal(govWorkflow.classifyGatedWriteStep(step("a", "hubspot.get_ticket"), enabled()), null);
    assert.equal(govWorkflow.classifyGatedWriteStep(step("a", "github.list_prs"), enabled()), null);
    assert.equal(
      govWorkflow.classifyGatedWriteStep(step("a", "hubspot.create_note"), enabled())?.app,
      "hubspot",
    );
    assert.equal(
      govWorkflow.classifyGatedWriteStep(step("a", "slack.send_dm"), enabled())?.app,
      "slack",
    );
    assert.equal(
      govWorkflow.classifyGatedWriteStep(step("a", "http.request", { method: "POST" }), enabled())?.app,
      "http",
    );
    assert.equal(
      govWorkflow.classifyGatedWriteStep(step("a", "http.request", { method: "GET" }), enabled()),
      null,
    );
    assert.equal(
      govWorkflow.classifyGatedWriteStep(step("a", "http.request", { method: "{{input.method}}" }), enabled())?.app,
      "http",
      "templated HTTP methods are treated as writes",
    );
    assert.equal(
      govWorkflow.classifyGatedWriteStep(step("a", "hubspot.create_note"), {
        require_approval_for_app_writes: false,
        approval_apps: [],
      }),
      null,
    );
  });

  it("requires an earlier unconditional approval step for gated writes", () => {
    const policy = enabled();
    const write = step("w", "hubspot.create_note");
    const approval = step("a", "approval.request", { title: "Approve write" });

    const missing = govWorkflow.evaluateWorkflowGovernance([step("r", "hubspot.get_ticket"), write], policy);
    assert.equal(missing.length, 1);
    assert.equal(missing[0].kind, "governance_approval_required");
    assert.equal(missing[0].step_id, "w");
    assert.equal(missing[0].step_index, 1);
    assert.match(missing[0].message, /approval\.request/);

    assert.deepEqual(
      govWorkflow.evaluateWorkflowGovernance([approval, write], policy),
      [],
    );
    const afterOnly = govWorkflow.evaluateWorkflowGovernance([write, approval], policy);
    assert.equal(afterOnly.length, 1, "approval after the write does not count");

    const conditional = step("a2", "approval.request", {
      title: "Maybe",
      when: "{{input.enabled}}",
    });
    assert.equal(
      govWorkflow.evaluateWorkflowGovernance([conditional, write], policy).length,
      1,
      "conditional approvals do not satisfy policy",
    );
  });

  it("honors the approval_apps filter and checks writes inside loops", () => {
    const hubspotWrite = step("w", "hubspot.create_note");
    assert.deepEqual(govWorkflow.evaluateWorkflowGovernance([hubspotWrite], enabled(["slack"])), []);
    assert.equal(govWorkflow.evaluateWorkflowGovernance([hubspotWrite], enabled(["hubspot"])).length, 1);

    const post = step("p", "http.request", { method: "POST" });
    assert.deepEqual(govWorkflow.evaluateWorkflowGovernance([post], enabled(["hubspot"])), []);
    assert.equal(govWorkflow.evaluateWorkflowGovernance([post], enabled(["http"])).length, 1);

    const loop = [
      step("loop", "workflow.foreach", { items: "{{input.items}}" }),
      hubspotWrite,
      step("end", "workflow.end_foreach"),
    ];
    const loopIssues = govWorkflow.evaluateWorkflowGovernance(loop, enabled());
    assert.equal(loopIssues.length, 1);
    assert.equal(loopIssues[0].step_id, "w");

    const gatedLoop = [
      step("a", "approval.request", { title: "Approve batch" }),
      ...loop,
    ];
    assert.deepEqual(govWorkflow.evaluateWorkflowGovernance(gatedLoop, enabled()), []);

    const summary = govWorkflow.summarizeWorkflowGovernance(
      [step("a", "approval.request", { title: "Approve" }), hubspotWrite, step("s", "slack.send_dm")],
      enabled(["hubspot"]),
    );
    assert.deepEqual(summary, { approval_gate: true, write_steps: 2, gated_write_steps: 1 });
  });
});

describe("workflow runtime governance enforcement", () => {
  it("blocks unapproved writes, allows approved runs, and blocks direct step tests", async () => {
    const teamId = newTeam("gov-run");
    await withTeam(teamId, async () => {
      await teamMod.createMember({
        id: "gov-member",
        name: "Gov Member",
        description: "Runs governance test workflows",
        model: "auto",
        apps: [],
        skills: [],
      });

      const requests: string[] = [];
      const httpServer = createServer((req, res) => {
        requests.push(`${req.method} ${req.url}`);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify({ ok: true }));
      });
      await new Promise<void>((resolve) => httpServer.listen(0, "127.0.0.1", resolve));
      const address = httpServer.address() as { port: number };
      const url = `http://127.0.0.1:${address.port}/write`;

      try {
        const blockedWorkflow = teamMod.createWorkflow({
          name: "Team: Gov Blocked",
          description: "HTTP write without approval",
          members: ["gov-member"],
          steps: [
            {
              name: "Send webhook",
              type: "http.request",
              config: { method: "POST", url, body: '{"x":1}' },
            },
          ],
        });

        govPolicy.saveGovernancePolicy({
          require_approval_for_app_writes: true,
          approval_apps: ["http"],
        });

        const kv = createFileKv();
        const blocked = await steps.runWorkflowSteps({
          workflowId: blockedWorkflow.id,
          input: {},
          executingMemberId: "gov-member",
        });
        assert.equal(blocked.ok, false);
        assert.equal(blocked.blocked.length, 1);
        assert.equal(blocked.blocked[0].kind, "governance_approval_required");
        assert.equal(blocked.results.length, 1);
        assert.equal(blocked.results[0].ok, false);
        assert.equal((blocked.results[0].output as { blocked?: boolean }).blocked, true);
        assert.equal(requests.length, 0, "blocked step must not execute");

        const blockedTest = await steps.testWorkflowStep({
          workflowId: blockedWorkflow.id,
          stepId: "step-1",
          input: {},
          executingMemberId: "gov-member",
        });
        assert.equal(blockedTest.ok, false);
        assert.match(blockedTest.error || "", /governance policy requires/i);
        assert.equal(requests.length, 0);

        const gatedWorkflow = teamMod.createWorkflow({
          name: "Team: Gov Gated",
          description: "HTTP write with approval",
          members: ["gov-member"],
          steps: [
            {
              name: "Approve webhook",
              type: "approval.request",
              config: { title: "Send webhook?" },
            },
            {
              name: "Send webhook",
              type: "http.request",
              config: { method: "POST", url, body: '{"x":1}' },
            },
          ],
        });
        const started = await runtime.startExecution(kv, gatedWorkflow.id, {
          memberId: "gov-member",
          trigger: "manual",
          input: {},
        });
        const pausedRun = await steps.runWorkflowSteps({
          workflowId: gatedWorkflow.id,
          input: {},
          executionId: started.execution.id,
          executingMemberId: "gov-member",
        });
        assert.equal(pausedRun.ok, true);
        assert.equal(pausedRun.paused?.step_id, "step-1");
        await approvals.recordWorkflowRunOutcome(kv, started.execution.id, pausedRun, {
          workflowId: gatedWorkflow.id,
          memberId: "gov-member",
          input: {},
        });
        assert.equal(requests.length, 0, "write waits until approval");

        const decided = await approvals.decideApproval(
          kv,
          started.execution.id,
          "step-1",
          { approved: true, decided_by: "operator" },
        );
        assert.equal(decided.run?.ok, true, "approved write executes");
        assert.equal(requests.length, 1);
        assert.equal(requests[0], "POST /write");
      } finally {
        await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      }
    });
  });
});

describe("governance API, config audit, and evidence report", () => {
  it("enforces RBAC and records audited config changes in the evidence report", async () => {
    for (const [method, path] of [
      ["GET", "/api/team/1/governance"],
      ["PUT", "/api/team/1/governance/policy"],
      ["GET", "/api/team/1/governance/report"],
      ["GET", "/api/team/1/governance/config-audit"],
    ]) {
      const denied = rbac.authorizePortalRequest("member", method, path);
      assert.equal(denied.allowed, false, `${method} ${path} should be admin only`);
      assert.deepEqual(rbac.authorizePortalRequest("team_admin", method, path), { allowed: true });
    }

    const teamId = createMaterializedTempTeam("gov-api");
    createdTeams.push(teamId);
    runtimeDb.closeTeamRuntimeDb(teamId);
    const server = await uiSupport.startUiServer({
      stateRoot: STATE_ROOT,
      key: TEST_KEY,
      env: { TEAMS_LOG_LEVEL: "warn" },
    });
    try {
      await uiSupport.waitForHealthy(server);
      const cookie = await uiSupport.loginUi(server.port);
      const teamApi = `http://127.0.0.1:${server.port}/api/team/${teamId}`;
      const jsonHeaders = { cookie, "content-type": "application/json" };
      const getJson = async (url: string, expectedStatus = 200) => {
        const res = await fetch(url, { headers: { cookie } });
        assert.equal(res.status, expectedStatus, `GET ${url}`);
        return { res, body: (await res.json()) as Record<string, any> };
      };

      const initial = await getJson(`${teamApi}/governance`);
      assert.equal(initial.body.policy.require_approval_for_app_writes, false);
      assert.deepEqual(initial.body.policy.approval_apps, []);

      // Create a write workflow, then update it.
      const createRes = await fetch(`${teamApi}/workflows`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({
          name: "Team: Governance Write",
          description: "Posts to a webhook",
          steps: [
            {
              name: "Post",
              type: "http.request",
              config: { method: "POST", url: "https://example.com/hook", body: "{}" },
            },
          ],
        }),
      });
      assert.equal(createRes.status, 201);
      const created = (await createRes.json()) as { workflow: { id: string } };
      const workflowId = created.workflow.id;

      const patchRes = await fetch(`${teamApi}/workflows/${workflowId}`, {
        method: "PATCH",
        headers: jsonHeaders,
        body: JSON.stringify({ description: "Posts to a webhook (reviewed)" }),
      });
      assert.equal(patchRes.status, 200);

      // Enable policy-as-code for HTTP writes.
      const policyRes = await fetch(`${teamApi}/governance/policy`, {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({
          require_approval_for_app_writes: true,
          approval_apps: ["http"],
        }),
      });
      assert.equal(policyRes.status, 200);
      const policyBody = (await policyRes.json()) as { policy: Record<string, unknown> };
      assert.equal(policyBody.policy.require_approval_for_app_writes, true);
      assert.deepEqual(policyBody.policy.approval_apps, ["http"]);

      // Manual runs of the unapproved write workflow are refused before execution.
      const runRes = await fetch(`${teamApi}/workflows/${workflowId}/run`, {
        method: "POST",
        headers: jsonHeaders,
        body: JSON.stringify({ input: {} }),
      });
      assert.equal(runRes.status, 409);
      const runBody = (await runRes.json()) as { code?: string; blocked?: unknown[] };
      assert.equal(runBody.code, "governance_approval_required");
      assert.equal(Array.isArray(runBody.blocked), true);

      // Secret values are recorded as key names only and never stored in audit/report.
      const secretValue = "sk-test-governance-secret-123";
      const secretsRes = await fetch(`${teamApi}/team-settings/secrets`, {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({ OPENAI_API_KEY: secretValue }),
      });
      assert.equal(secretsRes.status, 200);

      // PII policy changes also feed the configuration audit trail.
      const piiRes = await fetch(`${teamApi}/data-protection/pii-redaction`, {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({ enabled: true, detectors: ["email"] }),
      });
      assert.equal(piiRes.status, 200);

      const auditView = await getJson(`${teamApi}/governance/config-audit?limit=50`);
      const actions = (auditView.body.entries as Array<{ action: string }>).map((e) => e.action);
      for (const expected of [
        "governance.policy_updated",
        "workflow.created",
        "workflow.updated",
        "team.secrets_updated",
        "pii.policy_updated",
      ]) {
        assert.equal(actions.includes(expected), true, `missing config audit action ${expected}`);
      }
      const entries = auditView.body.entries as Array<Record<string, any>>;
      const secretEntry = entries.find((entry) => entry.action === "team.secrets_updated");
      assert.deepEqual(secretEntry?.changed_fields, ["OPENAI_API_KEY"]);
      assert.equal(JSON.stringify(entries).includes(secretValue), false);
      assert.equal(JSON.stringify(entries).includes("sk-test"), false);

      // Audit trail is encrypted at rest and never contains the secret value.
      const configAuditFile = join(
        audit.dataProtectionDir(),
        "teams",
        teamId,
        "config-audit.ndjson",
      );
      const rawAudit = readFileSync(configAuditFile, "utf8");
      assert.equal(rawAudit.includes(secretValue), false);
      assert.equal(rawAudit.includes("Created workflow"), false);
      assert.ok(rawAudit.split("\n").filter(Boolean).length >= 5);

      // Evidence report download is a complete, honest JSON artifact.
      const reportResponse = await fetch(`${teamApi}/governance/report`, { headers: { cookie } });
      assert.equal(reportResponse.status, 200);
      assert.match(
        reportResponse.headers.get("content-disposition") || "",
        new RegExp(`attachment; filename="governance-evidence-${teamId}-`),
      );
      const report = (await reportResponse.json()) as Record<string, any>;
      assert.equal(report.format, govReport.GOVERNANCE_REPORT_FORMAT);
      assert.equal(report.version, 1);
      assert.match(report.disclaimer, /not SOC 2 certified/);
      assert.deepEqual(report.certifications, { soc2: "not_certified", hipaa: "not_certified" });
      assert.equal(report.team.id, teamId);
      assert.equal(report.controls.access_control.rbac_enforced, true);
      assert.ok(report.controls.access_control.portal_accounts.total >= 1);
      assert.ok(report.controls.access_control.accounts.length >= 1);
      assert.equal(report.controls.policy_as_code.require_approval_for_app_writes, true);
      assert.deepEqual(report.controls.policy_as_code.approval_apps, ["http"]);
      assert.equal(report.controls.data_protection.pii_redaction.enabled, true);
      assert.equal(report.controls.workflows.total, 1);
      assert.equal(report.controls.workflows.approval_gated, 0);
      assert.equal(report.controls.workflows.write_steps, 1);
      assert.equal(report.controls.workflows.gated_write_steps, 1);
      assert.equal(report.controls.workflows.items[0].id, workflowId);
      assert.equal(report.controls.secrets.values_included, false);
      assert.equal(report.controls.secrets.configured_keys.includes("OPENAI_API_KEY"), true);
      assert.equal(report.controls.secrets.configured_keys.includes("OPENAI_API_KEY_VALUE"), false);
      assert.equal(JSON.stringify(report).includes(secretValue), false);
      assert.ok(report.controls.audit_trail.config_audit_entries >= 5);
      assert.ok(report.controls.audit_trail.recent_config_changes.length >= 5);
      assert.equal(report.controls.audit_trail.security_events.ok, true);
      assert.ok(report.controls.encryption.algorithm === "aes-256-gcm");

      // Invalid policy updates are rejected without saving.
      const badPolicy = await fetch(`${teamApi}/governance/policy`, {
        method: "PUT",
        headers: jsonHeaders,
        body: JSON.stringify({ approval_apps: ["Not An App!"] }),
      });
      assert.equal(badPolicy.status, 400);
      const unchanged = await getJson(`${teamApi}/governance/policy`);
      assert.deepEqual(unchanged.body.policy.approval_apps, ["http"]);
    } finally {
      await server.stop();
    }
  });
});
