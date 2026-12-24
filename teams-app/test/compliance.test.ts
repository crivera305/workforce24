import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const complianceRoot = resolve(projectRoot, "..", "compliance");

const EXPECTED_CRITERIA = [
  "CC1",
  "CC2",
  "CC3",
  "CC4",
  "CC5",
  "CC6",
  "CC7",
  "CC8",
  "CC9",
  "A1",
  "C1",
  "PI1",
  "P1",
  "P2",
  "P3",
  "P4",
  "P5",
  "P6",
  "P7",
  "P8",
];
const ROLES = [
  "Management",
  "Security Owner",
  "Privacy Owner",
  "Engineering Lead",
  "Operations Lead",
  "Communications Lead",
];
const POLICY_REQUIRED_FIELDS = [
  "title",
  "owner",
  "approver",
  "version",
  "effective_date",
  "last_reviewed",
  "next_review",
  "review_cadence",
];
const TREATMENTS = ["mitigate", "transfer", "avoid", "accept"];
const RESIDUAL_RATINGS = ["low", "medium", "high", "critical"];

type PolicyFrontMatter = Record<string, string>;

type Control = {
  id: string;
  title: string;
  description: string;
  criteria: string[];
  owner: string;
  policies: string[];
  evidence: string[];
  cadence: string;
  automated: boolean;
};

type Risk = {
  id: string;
  title: string;
  category: string;
  description: string;
  likelihood: number;
  impact: number;
  treatment: string;
  owner: string;
  status: string;
  due_date: string;
  residual_rating: string;
  controls: string[];
  actions: string[];
};

function readCompliance(rel: string): string {
  return readFileSync(join(complianceRoot, rel), "utf8");
}

function parseFrontMatter(markdown: string): PolicyFrontMatter {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n/.exec(markdown);
  assert.ok(match, "policy is missing YAML-style front matter");
  const fields: PolicyFrontMatter = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (!line.trim()) continue;
    const separator = line.indexOf(":");
    if (separator === -1) continue;
    fields[line.slice(0, separator).trim()] = line.slice(separator + 1).trim();
  }
  return fields;
}

function walkMarkdown(dir: string): string[] {
  const files: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) files.push(...walkMarkdown(full));
    else if (entry.isFile() && entry.name.endsWith(".md")) files.push(full);
  }
  return files.sort();
}

function isValidDate(text: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(text) && !Number.isNaN(Date.parse(text));
}

function ratingFor(score: number): string {
  if (score <= 4) return "low";
  if (score <= 9) return "medium";
  if (score <= 14) return "high";
  return "critical";
}

describe("SOC 2 compliance program artifacts", () => {
  it("maintains a complete, reviewed, role-owned policy suite", () => {
    const policyDir = join(complianceRoot, "policies");
    const files = readdirSync(policyDir).filter((name) => name.endsWith(".md")).sort();
    assert.equal(files.length >= 12, true, "expected the full policy suite");

    const requiredPolicies = [
      "information-security-policy.md",
      "access-control-policy.md",
      "acceptable-use-policy.md",
      "asset-data-classification-policy.md",
      "risk-management-policy.md",
      "change-management-policy.md",
      "secure-development-policy.md",
      "monitoring-logging-policy.md",
      "incident-response-policy.md",
      "business-continuity-dr-policy.md",
      "privacy-policy.md",
      "vendor-management-policy.md",
      "human-resources-security-policy.md",
    ];
    for (const required of requiredPolicies) {
      assert.equal(files.includes(required), true, `missing policy ${required}`);
    }

    const rolesDoc = readCompliance("roles-and-responsibilities.md");
    for (const role of ROLES) {
      assert.equal(rolesDoc.includes(role), true, `roles doc missing role ${role}`);
    }

    for (const file of files) {
      const text = readCompliance(join("policies", file));
      const meta = parseFrontMatter(text);
      for (const field of POLICY_REQUIRED_FIELDS) {
        assert.equal(
          Boolean(meta[field]?.trim()),
          true,
          `${file} missing front matter field ${field}`,
        );
      }
      assert.equal(ROLES.includes(meta.owner ?? ""), true, `${file} has unknown owner ${meta.owner}`);
      assert.equal(meta.approver, "Management", `${file} must be approved by Management`);
      assert.equal(isValidDate(meta.effective_date ?? ""), true, `${file} effective_date invalid`);
      assert.equal(isValidDate(meta.last_reviewed ?? ""), true, `${file} last_reviewed invalid`);
      assert.equal(isValidDate(meta.next_review ?? ""), true, `${file} next_review invalid`);
      assert.equal(
        Date.parse(meta.next_review ?? "") > Date.parse(meta.last_reviewed ?? ""),
        true,
        `${file} next_review must be after last_reviewed`,
      );
      assert.equal(text.includes("# "), true, `${file} missing heading`);
    }
  });

  it("maps every in-scope Trust Services Criterion to an owned control with evidence", () => {
    const registry = JSON.parse(readCompliance("controls.json")) as {
      version: number;
      updated_at: string;
      criteria_scope: string[];
      controls: Control[];
    };
    assert.equal(registry.version, 1);
    assert.equal(isValidDate(registry.updated_at), true);
    for (const criterion of EXPECTED_CRITERIA) {
      assert.equal(
        registry.criteria_scope.includes(criterion),
        true,
        `criteria_scope missing ${criterion}`,
      );
    }
    assert.equal(registry.controls.length >= 20, true);

    const ids = new Set<string>();
    const covered = new Set<string>();
    for (const control of registry.controls) {
      assert.match(control.id, /^[A-Z]+-\d{2}$/);
      assert.equal(ids.has(control.id), false, `duplicate control id ${control.id}`);
      ids.add(control.id);
      assert.equal(Boolean(control.title.trim()), true, `${control.id} missing title`);
      assert.equal(Boolean(control.description.trim()), true, `${control.id} missing description`);
      assert.equal(ROLES.includes(control.owner), true, `${control.id} has unknown owner ${control.owner}`);
      assert.equal(control.criteria.length > 0, true, `${control.id} has no criteria`);
      for (const criterion of control.criteria) {
        assert.equal(
          EXPECTED_CRITERIA.includes(criterion),
          true,
          `${control.id} references unknown criterion ${criterion}`,
        );
        covered.add(criterion);
      }
      assert.equal(control.policies.length > 0, true, `${control.id} has no policies`);
      for (const policy of control.policies) {
        assert.equal(
          existsSync(join(complianceRoot, policy)),
          true,
          `${control.id} references missing policy ${policy}`,
        );
      }
      assert.equal(control.evidence.length > 0, true, `${control.id} has no evidence defined`);
      for (const item of control.evidence) {
        assert.equal(Boolean(item.trim()), true, `${control.id} has empty evidence item`);
      }
      assert.equal(Boolean(control.cadence.trim()), true, `${control.id} missing cadence`);
      assert.equal(typeof control.automated, "boolean", `${control.id} automated must be boolean`);
    }
    for (const criterion of EXPECTED_CRITERIA) {
      assert.equal(covered.has(criterion), true, `no control covers criterion ${criterion}`);
    }
  });

  it("keeps a scored risk register linked to controls and the risk assessment", () => {
    const register = JSON.parse(readCompliance("risk-register.json")) as {
      version: number;
      updated_at: string;
      next_review: string;
      methodology: { treatments: string[] };
      risks: Risk[];
    };
    assert.equal(register.version, 1);
    assert.equal(isValidDate(register.updated_at), true);
    assert.equal(isValidDate(register.next_review), true);
    assert.equal(Date.parse(register.next_review) > Date.parse(register.updated_at), true);
    assert.deepEqual(register.methodology.treatments, TREATMENTS);
    assert.equal(register.risks.length >= 12, true);

    const registry = JSON.parse(readCompliance("controls.json")) as { controls: Control[] };
    const controlIds = new Set(registry.controls.map((control) => control.id));
    const riskIds = new Set<string>();
    const assessment = readCompliance("risk-assessment.md");

    for (const risk of register.risks) {
      assert.match(risk.id, /^RISK-\d{2}$/);
      assert.equal(riskIds.has(risk.id), false, `duplicate risk id ${risk.id}`);
      riskIds.add(risk.id);
      assert.equal(Boolean(risk.title.trim()), true, `${risk.id} missing title`);
      assert.equal(Boolean(risk.description.trim()), true, `${risk.id} missing description`);
      assert.equal(Number.isInteger(risk.likelihood), true, `${risk.id} likelihood must be integer`);
      assert.equal(Number.isInteger(risk.impact), true, `${risk.id} impact must be integer`);
      assert.equal(risk.likelihood >= 1 && risk.likelihood <= 5, true, `${risk.id} likelihood out of range`);
      assert.equal(risk.impact >= 1 && risk.impact <= 5, true, `${risk.id} impact out of range`);
      const score = risk.likelihood * risk.impact;
      assert.equal(
        RESIDUAL_RATINGS.includes(ratingFor(score)),
        true,
        `${risk.id} score ${score} has no rating`,
      );
      assert.equal(TREATMENTS.includes(risk.treatment), true, `${risk.id} invalid treatment`);
      assert.equal(ROLES.includes(risk.owner), true, `${risk.id} unknown owner ${risk.owner}`);
      assert.equal(Boolean(risk.status.trim()), true, `${risk.id} missing status`);
      assert.equal(isValidDate(risk.due_date), true, `${risk.id} invalid due_date`);
      assert.equal(RESIDUAL_RATINGS.includes(risk.residual_rating), true, `${risk.id} invalid residual_rating`);
      assert.equal(risk.controls.length > 0, true, `${risk.id} has no linked controls`);
      for (const controlId of risk.controls) {
        assert.equal(controlIds.has(controlId), true, `${risk.id} links unknown control ${controlId}`);
      }
      assert.equal(risk.actions.length > 0, true, `${risk.id} has no treatment actions`);
      assert.equal(assessment.includes(risk.id), true, `${risk.id} missing from risk-assessment.md`);
    }
  });

  it("includes the incident response, breach notification, backup, and DR program", () => {
    const requiredFiles = [
      "README.md",
      "roles-and-responsibilities.md",
      "risk-assessment.md",
      "control-matrix.md",
      "evidence-calendar.md",
      "approvals.md",
      "exceptions.md",
      "data-map.md",
      "subprocessor-register.md",
      "incident-register.md",
      "dsar-register.md",
      "evidence/restore-test-log.md",
      "runbooks/incident-response.md",
      "runbooks/breach-notification.md",
      "runbooks/backup-and-restore.md",
      "runbooks/dr-runbook.md",
      "templates/incident-timeline.md",
      "templates/post-incident-review.md",
      "templates/breach-notification-customer.md",
      "templates/access-review.md",
      "templates/vendor-review.md",
      "templates/hr-onboarding-checklist.md",
      "templates/hr-offboarding-checklist.md",
      "templates/training-attestation.md",
      "templates/log-review.md",
      "runbooks/key-rotation.md",
      "privacy-notice.md",
      "slo-and-alerting.md",
      "evidence/key-custody-log.md",
      "evidence/access-review-log.md",
      "evidence/release-log.md",
      "evidence/hr-training-log.md",
      "tabletop/README.md",
      "tabletop/2027-Q1-tabletop-scenario.md",
    ];
    for (const file of requiredFiles) {
      assert.equal(existsSync(join(complianceRoot, file)), true, `missing compliance artifact ${file}`);
      assert.equal(statSync(join(complianceRoot, file)).size > 0, true, `${file} is empty`);
    }

    const containsToken = (haystack: string, needle: string): boolean =>
      haystack.toLowerCase().includes(needle.toLowerCase());

    const ir = readCompliance("runbooks/incident-response.md");
    for (const token of ["S1", "S2", "S3", "S4", "Incident Commander", "72 hours", "GDPR", "Post-incident"]) {
      assert.equal(containsToken(ir, token), true, `incident-response runbook missing ${token}`);
    }
    const breach = readCompliance("runbooks/breach-notification.md");
    for (const token of ["72 hours", "GDPR", "supervisory authority", "data subjects", "US state"]) {
      assert.equal(containsToken(breach, token), true, `breach-notification procedure missing ${token}`);
    }
    const backupRunbook = readCompliance("runbooks/backup-and-restore.md");
    for (const token of [
      "npm run backup",
      "npm run backup:verify",
      "npm run backup:restore",
      "npm run backup:drill",
      "RPO",
      "RTO",
      "TEAMS_SECRETS_KEY",
    ]) {
      assert.equal(containsToken(backupRunbook, token), true, `backup runbook missing ${token}`);
    }
    const dr = readCompliance("runbooks/dr-runbook.md");
    for (const token of ["RPO", "RTO", "Scenario A", "PRAGMA integrity_check"]) {
      assert.equal(containsToken(dr, token), true, `DR runbook missing ${token}`);
    }
    const bcPolicy = readCompliance("policies/business-continuity-dr-policy.md");
    for (const token of ["RPO", "RTO", "Restore Testing", "backup"]) {
      assert.equal(containsToken(bcPolicy, token), true, `BC/DR policy missing ${token}`);
    }
  });

  it("documents centralized security events, key rotation, SLOs, CI gates, privacy and HR tooling", () => {
    const containsToken = (haystack: string, needle: string): boolean =>
      haystack.toLowerCase().includes(needle.toLowerCase());
    const keyRotation = readCompliance("runbooks/key-rotation.md");
    for (const token of ["npm run key:rotate", "--dry-run", "TEAMS_SECRETS_KEY", "old key", "backup"]) {
      assert.equal(containsToken(keyRotation, token), true, `key rotation runbook missing ${token}`);
    }
    const slo = readCompliance("slo-and-alerting.md");
    for (const token of ["SLO", "PI1", "TEAMS_SECURITY_ALERT_WEBHOOK", "teams_security_events_total", "alert-rules.yml"]) {
      assert.equal(containsToken(slo, token), true, `SLO doc missing ${token}`);
    }
    const notice = readCompliance("privacy-notice.md");
    for (const token of ["personal data", "retention", "rights", "subprocessor", "DRAFT"]) {
      assert.equal(containsToken(notice, token), true, `privacy notice missing ${token}`);
    }
    const register = readCompliance("subprocessor-register.md");
    for (const token of ["Cursor", "OpenAI", "Anthropic", "DeepSeek", "Hosting", "DPA"]) {
      assert.equal(containsToken(register, token), true, `subprocessor register missing ${token}`);
    }
    const securityOps = readFileSync(join(projectRoot, "docs", "security-operations.md"), "utf8");
    for (const token of ["security/events.ndjson", "TEAMS_SECURITY_ALERT_WEBHOOK", "npm run key:rotate", "access:review", "scan:secrets"]) {
      assert.equal(containsToken(securityOps, token), true, `security operations doc missing ${token}`);
    }
    const alertRules = readFileSync(join(projectRoot, "ops", "alert-rules.yml"), "utf8");
    for (const token of ["TeamsUiDown", "TeamsBackupFailed", "TeamsSecurityHighSeverityEvent", "teams_http_requests_total"]) {
      assert.equal(containsToken(alertRules, token), true, `alert rules missing ${token}`);
    }
    const repoRoot = resolve(projectRoot, "..");
    const workflow = readFileSync(join(repoRoot, ".github", "workflows", "verify.yml"), "utf8");
    for (const token of ["scan:secrets", "scan:deps", "npm run verify", "npm ci"]) {
      assert.equal(containsToken(workflow, token), true, `CI workflow missing ${token}`);
    }
    assert.equal(existsSync(join(repoRoot, ".github", "pull_request_template.md")), true);
    assert.equal(existsSync(join(repoRoot, ".github", "dependabot.yml")), true);
  });

  it("has no broken relative markdown links in compliance docs", () => {
    const files = walkMarkdown(complianceRoot);
    assert.equal(files.length > 20, true);
    const linkPattern = /\[[^\]]*\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    for (const file of files) {
      const text = readFileSync(file, "utf8");
      for (const match of text.matchAll(linkPattern)) {
        let target = match[1] ?? "";
        if (!target || /^(https?:|mailto:|#)/.test(target)) continue;
        if (target.startsWith("<") && target.endsWith(">")) target = target.slice(1, -1);
        target = target.split("#")[0] ?? "";
        if (!target) continue;
        const resolved = resolve(dirname(file), target);
        assert.equal(
          existsSync(resolved),
          true,
          `broken link "${match[1]}" in ${relative(complianceRoot, file)}`,
        );
      }
    }
  });
});
