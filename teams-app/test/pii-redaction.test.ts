import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { createFileKv } from "../bot/lib/file-kv.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { readYamlFile } from "../bot/lib/yaml.js";

// Isolate the encrypted data-protection store under a throwaway state root.
const STATE_ROOT = mkdtempSync(join(tmpdir(), "teams-pii-redaction-test-"));
const TEST_KEY = randomBytes(32).toString("base64");
process.env.TEAMS_STATE_ROOT = STATE_ROOT;
process.env.TEAMS_SECRETS_KEY = TEST_KEY;
process.env.TEAMS_SECRETS_KEY_FILE = "";

const pii = await import("../bot/lib/pii-redaction.js");
const audit = await import("../bot/lib/data-protection-audit.js");
const crypto = await import("../bot/lib/data-crypto.js");
const runtime = await import("../bot/lib/runtime.js");
const runtimeDb = await import("../bot/lib/runtime-db.js");
const teamMod = await import("../bot/lib/team.js");
const teamSettingsMod = await import("../bot/lib/team-settings.js");
const approvals = await import("../bot/lib/workflow-approvals.js");
const steps = await import("../bot/lib/workflow-steps.js");
import type { JsonObject } from "../bot/lib/types.js";
const rbac = await import("../ui/rbac.js");
const uiSupport = await import("./ui-server-support.js");

type PiiRedactionPolicy = import("../bot/lib/pii-redaction.js").PiiRedactionPolicy;

const createdTeams: string[] = [];

function newTeam(prefix: string): string {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  teamSettingsMod.createTeam({ id, name: `PII ${prefix}` });
  createdTeams.push(id);
  return id;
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

describe("PII redaction policy", () => {
  it("defaults to disabled with all built-in detectors and validates updates", () => {
    const teamId = newTeam("pii-policy");
    const initial = withTeam(teamId, () => pii.loadPiiRedactionPolicy());
    assert.equal(initial.enabled, false);
    assert.equal(initial.placeholder, "[REDACTED]");
    assert.deepEqual(
      [...initial.detectors].sort(),
      ["credit_card", "email", "phone", "ssn"],
    );
    assert.deepEqual(initial.custom_patterns, []);

    assert.throws(() => pii.normalizePiiRedactionPolicyPatch({ nope: true }), /Unknown PII/);
    assert.throws(() => pii.normalizePiiRedactionPolicyPatch({ enabled: "yes" }), /true or false/);
    assert.throws(() => pii.normalizePiiRedactionPolicyPatch({ placeholder: "  " }), /placeholder/);
    assert.throws(
      () => pii.normalizePiiRedactionPolicyPatch({ detectors: ["face"] }),
      /Unknown detector/,
    );
    assert.throws(
      () =>
        pii.normalizePiiRedactionPolicyPatch({
          custom_patterns: [{ name: "bad", pattern: "(" }],
        }),
      /not a valid regular expression/,
    );
    assert.throws(
      () =>
        pii.normalizePiiRedactionPolicyPatch({
          custom_patterns: [{ name: "bad", pattern: "abc", flags: "g" }],
        }),
      /unique flags/,
    );
    assert.throws(
      () =>
        pii.normalizePiiRedactionPolicyPatch({
          custom_patterns: [{ name: "bad name!", pattern: "abc" }],
        }),
      /name must be/,
    );
    const tooMany = Array.from({ length: 26 }, (_, i) => ({
      name: `p${i}`,
      pattern: `\\bP${i}\\b`,
    }));
    assert.throws(
      () => pii.normalizePiiRedactionPolicyPatch({ custom_patterns: tooMany }),
      /at most 25/,
    );
  });

  it("persists team policies as YAML under team/<id>/policies and merges partial updates", () => {
    const teamId = newTeam("pii-store");
    const saved = withTeam(teamId, () => {
      const first = pii.savePiiRedactionPolicy({
        enabled: true,
        detectors: ["email"],
        custom_patterns: [{ name: "Project code", pattern: "\\bPRJ-\\d{4}\\b" }],
      });
      assert.equal(first.enabled, true);
      assert.deepEqual(first.detectors, ["email"]);
      const second = pii.savePiiRedactionPolicy({ placeholder: "***" });
      assert.equal(second.placeholder, "***");
      assert.deepEqual(second.detectors, ["email"]);
      assert.equal(second.custom_patterns.length, 1);
      return second;
    });

    const policyFile = teamPaths(teamId).piiRedactionPolicyPath;
    assert.equal(policyFile, join(teamPaths(teamId).policiesRoot, "pii-redaction.yaml"));
    assert.equal(existsSync(policyFile), true);
    const stored = readYamlFile<{ version: number; policy: PiiRedactionPolicy }>(policyFile);
    assert.equal(stored.version, 1);
    assert.deepEqual(stored.policy, saved);
    assert.equal(
      existsSync(join(audit.dataProtectionDir(), "teams", teamId, "pii-redaction.json")),
      false,
      "policy must not remain in runtime state",
    );
    assert.equal(withTeam(teamId, () => pii.loadPiiRedactionPolicy()).placeholder, "***");
  });

  it("migrates a legacy encrypted PII policy into team config", () => {
    const teamId = newTeam("pii-legacy");
    const legacyPath = join(audit.dataProtectionDir(), "teams", teamId, "pii-redaction.json");
    crypto.writeEncryptedJsonFile(legacyPath, {
      policy: {
        enabled: true,
        placeholder: "<hidden>",
        detectors: ["email"],
        custom_patterns: [{ name: "Project code", pattern: "\\bPRJ-\\d{4}\\b", flags: "i" }],
      },
    });

    const loaded = withTeam(teamId, () => pii.loadPiiRedactionPolicy());
    assert.equal(loaded.enabled, true);
    assert.equal(loaded.placeholder, "<hidden>");
    assert.deepEqual(loaded.detectors, ["email"]);
    assert.deepEqual(loaded.custom_patterns, [
      { name: "Project code", pattern: "\\bPRJ-\\d{4}\\b", flags: "i" },
    ]);
    assert.equal(existsSync(legacyPath), false, "legacy file is removed after migration");
    const stored = readYamlFile<{ version: number; policy: PiiRedactionPolicy }>(
      teamPaths(teamId).piiRedactionPolicyPath,
    );
    assert.equal(stored.version, 1);
    assert.deepEqual(stored.policy, loaded);
    assert.equal(
      withTeam(teamId, () => pii.migrateLegacyPiiRedactionPolicyForTeam()),
      false,
      "migration is idempotent",
    );
  });
});

describe("PII redaction engine", () => {
  const enabled = (overrides: Partial<PiiRedactionPolicy> = {}): PiiRedactionPolicy => ({
    enabled: true,
    placeholder: "[REDACTED]",
    detectors: ["email", "phone", "ssn", "credit_card"],
    custom_patterns: [],
    ...overrides,
  });

  it("redacts built-in detectors and respects Luhn for card numbers", () => {
    const policy = enabled();
    const text =
      "Email jane.doe@example.com, SSN 123-45-6789, card 4111 1111 1111 1111, invalid 1234 5678 9012 3456, phone +1 (555) 123-4567.";
    const out = pii.redactPiiText(text, policy);
    assert.equal(out.includes("jane.doe@example.com"), false);
    assert.equal(out.includes("123-45-6789"), false);
    assert.equal(out.includes("4111 1111 1111 1111"), false);
    assert.equal(out.includes("(555) 123-4567"), false);
    assert.equal(out.includes("1234 5678 9012 3456"), true, "non-Luhn number stays intact");
    assert.equal(out.split("[REDACTED]").length - 1, 4);
  });

  it("supports detector subsets, custom patterns with flags, and custom placeholders", () => {
    const policy = enabled({
      placeholder: "<hidden>",
      detectors: ["email"],
      custom_patterns: [{ name: "Acme ID", pattern: "\\bacme-\\d{4}\\b", flags: "i" }],
    });
    const out = pii.redactPiiText("alice@example.com SSN 123-45-6789 ACME-1234", policy);
    assert.equal(out, "<hidden> SSN 123-45-6789 <hidden>");
  });

  it("returns input unchanged while disabled and deep-walks JSON values", () => {
    const original = { email: "alice@example.com", nested: [{ note: "call 555-123-4567" }] };
    assert.equal(pii.redactPiiValue(original, { ...enabled(), enabled: false }), original);

    const policy = enabled();
    const redacted = pii.redactPiiValue(original, policy);
    assert.deepEqual(redacted, {
      email: "[REDACTED]",
      nested: [{ note: "call [REDACTED]" }],
    });
    assert.equal(original.email, "alice@example.com", "input must not be mutated");
  });
});

describe("PII redaction in the execution trail", () => {
  it("redacts persisted events and keeps internal retry input intact", async () => {
    const teamId = newTeam("pii-trail");
    await withTeam(teamId, async () => {
      await teamMod.createMember({
        id: "trail-member",
        name: "Trail Member",
        description: "Runs workflows in PII tests",
        model: "auto",
        apps: [],
        skills: [],
      });
      const workflow = teamMod.createWorkflow({
        name: "Team: PII Trail",
        description: "Simple workflow for PII trail tests",
        members: ["trail-member"],
        steps: [{ name: "Echo", type: "set_value", config: { value: "{{input.email}}" } }],
      });
      pii.savePiiRedactionPolicy({ enabled: true, detectors: ["email", "ssn"] });
      const kv = createFileKv();
      const started = await runtime.startExecution(kv, workflow.id, {
        memberId: "trail-member",
        trigger: "manual",
        input: { email: "alice@example.com", order: "ORD-1" },
      });
      const executionId = started.execution.id;

      await runtime.recordEvent(kv, {
        execution_id: executionId,
        event_id: "000002",
        type: "step-succeeded",
        payload: {
          step_id: "step-1",
          output: { reply: "Sent to bob@example.com about 123-45-6789" },
          logs: [
            {
              at: new Date().toISOString(),
              elapsed_ms: 1,
              level: "info",
              message: "delivered to carol@example.com",
            },
          ],
        } as unknown as JsonObject,
      });

      const events = runtime.listExecutionEvents(executionId);
      const startedEvent = events.find((ev) => ev.type === "execution-started");
      const startedInput = (startedEvent?.payload as { input?: Record<string, unknown> }).input;
      assert.equal(startedInput?.email, "[REDACTED]");
      assert.equal(startedInput?.order, "ORD-1");

      const stepEvent = events.find((ev) => ev.type === "step-succeeded");
      const stepPayload = JSON.stringify(stepEvent?.payload);
      assert.equal(stepPayload.includes("bob@example.com"), false);
      assert.equal(stepPayload.includes("carol@example.com"), false);
      assert.equal(stepPayload.includes("123-45-6789"), false);
      assert.equal(stepPayload.includes("[REDACTED]"), true);

      // Indexed runtime DB events carry the same redacted payload.
      const dbEvents = runtimeDb.queryEventsForExecutionsFromDb([executionId], {
        teamId,
        types: ["step-succeeded"],
      });
      assert.equal(JSON.stringify(dbEvents).includes("bob@example.com"), false);

      // Original run input stays available internally for retry-from-failed-step.
      assert.deepEqual(await kv.get(`execution:${executionId}:input`), {
        email: "alice@example.com",
        order: "ORD-1",
      });

      // Disabling redaction resumes storing raw payloads for new events.
      pii.savePiiRedactionPolicy({ enabled: false });
      await runtime.recordEvent(kv, {
        execution_id: executionId,
        event_id: "000003",
        type: "step-succeeded",
        payload: { step_id: "step-1", output: { reply: "unredacted@example.com" } },
      });
      const latest = runtime.listExecutionEvents(executionId).find((ev) => ev.id === "000003");
      assert.equal(
        (latest?.payload as { output?: { reply?: string } }).output?.reply,
        "unredacted@example.com",
      );
    });
  });

  it("redacts approval titles/messages/comments without breaking approve-and-resume", async () => {
    const teamId = newTeam("pii-approval");
    await withTeam(teamId, async () => {
      await teamMod.createMember({
        id: "approval-member",
        name: "Approval Member",
        description: "Runs approval workflows in PII tests",
        model: "auto",
        apps: [],
        skills: [],
      });
      const workflow = teamMod.createWorkflow({
        name: "Team: PII Approval",
        description: "Approval gate with PII in display fields",
        members: ["approval-member"],
        steps: [
          { name: "Prepare", type: "set_value", config: { value: "ready" } },
          {
            name: "Ask approver",
            type: "approval.request",
            config: {
              title: "Approve refund for alice@example.com",
              message: "Customer phone 555-123-4567, prior={{previous.value}}",
            },
          },
          {
            name: "After approval",
            type: "set_value",
            config: { value: "{{steps.2.output.decision}}|{{previous.value}}" },
          },
        ],
      });
      pii.savePiiRedactionPolicy({ enabled: true, placeholder: "[HIDDEN]" });
      const kv = createFileKv();
      const input = { customer: "alice@example.com" };
      const started = await runtime.startExecution(kv, workflow.id, {
        memberId: "approval-member",
        trigger: "manual",
        input,
      });
      const run = await steps.runWorkflowSteps({
        workflowId: workflow.id,
        input,
        executionId: started.execution.id,
        executingMemberId: "approval-member",
      });
      const outcome = await approvals.recordWorkflowRunOutcome(kv, started.execution.id, run, {
        workflowId: workflow.id,
        memberId: "approval-member",
        input,
      });
      assert.equal(outcome.paused, true);

      const pending = approvals.listPendingApprovals(started.execution.id);
      assert.equal(pending.length, 1);
      assert.equal(pending[0].title, "Approve refund for [HIDDEN]");
      assert.equal(pending[0].message, "Customer phone [HIDDEN], prior=ready");

      // Internal resume snapshot keeps the real step output so resume still works.
      const record = approvals.readApprovalRecord(started.execution.id, "step-2");
      assert.ok(record?.resume, "resume snapshot should be persisted");

      const events = runtime.listExecutionEvents(started.execution.id);
      assert.equal(JSON.stringify(events).includes("alice@example.com"), false);

      const decided = await approvals.decideApproval(kv, started.execution.id, "step-2", {
        approved: true,
        comment: "Approved for alice@example.com",
        decided_by: "operator",
      });
      assert.equal(decided.execution?.status, "completed");
      assert.equal(decided.approval.comment, "Approved for [HIDDEN]");
      assert.equal(decided.run?.ok, true);
      assert.equal(decided.run?.results[0]?.ok, true);
      assert.equal(
        (decided.run?.results[0]?.output as { value?: string } | undefined)?.value,
        "approved|",
        "post-approval step should resume from the stored snapshot",
      );
      assert.equal(
        JSON.stringify(runtime.listExecutionEvents(started.execution.id)).includes(
          "alice@example.com",
        ),
        false,
      );
    });
  });
});

describe("PII redaction admin API", () => {
  it("keeps endpoints admin-only and serves policy updates plus audit entries", async () => {
    for (const [method, path] of [
      ["GET", "/api/team/1/data-protection/pii-redaction"],
      ["PUT", "/api/team/1/data-protection/pii-redaction"],
    ]) {
      const denied = rbac.authorizePortalRequest("member", method, path);
      assert.equal(denied.allowed, false);
      assert.deepEqual(rbac.authorizePortalRequest("team_admin", method, path), {
        allowed: true,
      });
    }

    const teamId = newTeam("pii-routes");
    runtimeDb.closeTeamRuntimeDb(teamId);
    const server = await uiSupport.startUiServer({
      stateRoot: STATE_ROOT,
      key: TEST_KEY,
      env: { TEAMS_LOG_LEVEL: "warn" },
    });
    try {
      await uiSupport.waitForHealthy(server);
      const cookie = await uiSupport.loginUi(server.port);
      const base = `http://127.0.0.1:${server.port}/api/team/${teamId}/data-protection`;
      const headers = { cookie };

      const getRes = await fetch(`${base}/pii-redaction`, { headers });
      assert.equal(getRes.status, 200);
      const initial = (await getRes.json()) as {
        policy: PiiRedactionPolicy;
        available_detectors: Array<{ id: string }>;
      };
      assert.equal(initial.policy.enabled, false);
      assert.equal(initial.available_detectors.length, 4);

      const putRes = await fetch(`${base}/pii-redaction`, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({
          enabled: true,
          detectors: ["email", "ssn"],
          custom_patterns: [{ name: "Account ID", pattern: "\\bACCT-\\d{6}\\b" }],
        }),
      });
      assert.equal(putRes.status, 200);
      const saved = (await putRes.json()) as { policy: PiiRedactionPolicy };
      assert.equal(saved.policy.enabled, true);
      assert.deepEqual(saved.policy.detectors, ["email", "ssn"]);

      const badRes = await fetch(`${base}/pii-redaction`, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ custom_patterns: [{ name: "broken", pattern: "(" }] }),
      });
      assert.equal(badRes.status, 400);

      const statusRes = await fetch(`${base}/status`, { headers });
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as {
        pii_redaction: { policy: PiiRedactionPolicy };
      };
      assert.equal(status.pii_redaction.policy.enabled, true);
      assert.deepEqual(status.pii_redaction.policy.detectors, ["email", "ssn"]);

      const auditRes = await fetch(`${base}/audit?limit=20`, { headers });
      assert.equal(auditRes.status, 200);
      const auditBody = (await auditRes.json()) as { entries: Array<{ action: string }> };
      assert.equal(
        auditBody.entries.some((entry) => entry.action === "pii.policy_updated"),
        true,
      );
    } finally {
      await server.stop();
    }
  });
});
