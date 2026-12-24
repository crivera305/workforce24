import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listBackups } from "./backup.js";
import {
  emptyComplianceRecords,
  type ComplianceRecords,
  type ComplianceTaskRecord,
  type ComplianceTaskStatus,
  type PolicyApprovalRecord,
  type PrivacyNoticeRecord,
  type RiskAcceptanceRecord,
  type RoleAssignmentRecord,
  type SubprocessorReviewRecord,
} from "./compliance-records.js";
import type { EffectivePlatformSettings } from "./platform-settings.js";
import type { PortalUserSummary } from "./portal-users.js";
import { resolveSecurityAlertMinSeverity } from "./security-events.js";
import { getStateEncryptionStatus } from "./state-encryption.js";

/**
 * Builds the read-only SOC 2 readiness view for the platform super admin.
 * It combines the governance artifacts under `<repo>/compliance` with live
 * environment checks and UI-recorded compliance records so operators can see
 * what is implemented and manage what still needs human action from the
 * Super Admin UI without editing repository files.
 */

export type Soc2StepStatus = "done" | "in_progress" | "todo";

export type Soc2ActionKind =
  | "policies"
  | "roles"
  | "risk"
  | "privacy-notice"
  | "subprocessors"
  | "settings-mfa"
  | "settings-alerts"
  | "settings-backups"
  | "task"
  | "restore-drill";

export type Soc2Step = {
  id: string;
  title: string;
  description: string;
  how: string;
  status: Soc2StepStatus;
  control: string;
  owner: string;
  evidence?: string;
  action?: Soc2ActionKind;
  record?: ComplianceTaskRecord | null;
};

export type Soc2Section = {
  id: string;
  title: string;
  summary: string;
  steps: Soc2Step[];
};

export type Soc2LiveCheck = {
  id: string;
  label: string;
  detail: string;
  ok: boolean;
};

export type Soc2SettingsView = EffectivePlatformSettings & {
  backup_default_directory: string;
  backup_count: number;
  backup_last_archive_at: string | null;
  admins_total: number;
  admins_with_second_factor: number;
  stored: boolean;
  updated_at: string | null;
};

export type Soc2PolicyRecordView = PolicyApprovalRecord & {
  id: string;
  title: string;
  version: string;
  owner: string;
  effective_date: string;
  baseline_approved: boolean;
};

export type Soc2PolicyDocument = {
  id: string;
  title: string;
  version: string;
  owner: string;
  effective_date: string;
  last_reviewed: string;
  next_review: string;
  review_cadence: string;
  markdown: string;
  source: string;
};

export type Soc2RoleRecordView = RoleAssignmentRecord & {
  id: string;
  role: string;
  accountability: string;
  default_assigned_to: string;
};

export type Soc2SubprocessorRecordView = SubprocessorReviewRecord & {
  id: string;
  vendor: string;
  purpose: string;
  criticality: string;
  owner: string;
  pending_fields: string[];
  baseline_pending: boolean;
};

export type Soc2PrivacyChecklistItemView = {
  id: string;
  label: string;
  checked: boolean;
  baseline_checked: boolean;
};

export type Soc2PrivacyNoticeRecordView = Omit<PrivacyNoticeRecord, "checklist"> & {
  checklist: Soc2PrivacyChecklistItemView[];
  pending_count: number;
};

export type Soc2RecordsView = {
  stored: boolean;
  updated_at: string | null;
  policies: Soc2PolicyRecordView[];
  roles: Soc2RoleRecordView[];
  risk_acceptance: RiskAcceptanceRecord;
  subprocessors: Soc2SubprocessorRecordView[];
  privacy_notice: Soc2PrivacyNoticeRecordView;
  tasks: Record<string, ComplianceTaskRecord>;
};

export type Soc2Readiness = {
  generated_at: string;
  status: "not_certified";
  status_label: string;
  summary: string;
  disclaimer: string;
  progress: {
    done: number;
    in_progress: number;
    todo: number;
    total: number;
    percent: number;
  };
  live_checks: Soc2LiveCheck[];
  sections: Soc2Section[];
  settings: Soc2SettingsView;
  records: Soc2RecordsView;
  artifacts: {
    controls: number | null;
    criteria: number | null;
    policies: number | null;
    policies_approved: number | null;
    policies_pending: number | null;
    roles_unassigned: number | null;
    subprocessors_pending: number | null;
  };
};

export type Soc2ReadinessOptions = {
  env?: NodeJS.ProcessEnv;
  complianceDir?: string;
  /** Portal users used to report admin MFA/passkey enrollment status. */
  users?: PortalUserSummary[];
  /** Effective platform settings (persisted UI overrides or env defaults). */
  settings?: EffectivePlatformSettings;
  settingsStored?: boolean;
  settingsUpdatedAt?: string | null;
  defaultBackupDirectory?: string;
  /** UI-recorded compliance approvals, assignments, and task completions. */
  records?: ComplianceRecords;
  recordsStored?: boolean;
  recordsUpdatedAt?: string | null;
  now?: Date;
};

const DEFAULT_COMPLIANCE_DIR = fileURLToPath(
  new URL("../../../compliance/", import.meta.url),
);

const PENDING_ROW_PATTERN = /\bPending\b/;

function truthy(value: unknown): boolean {
  const raw = String(value ?? "").trim().toLowerCase();
  return raw === "1" || raw === "true" || raw === "yes" || raw === "on";
}

function readText(path: string): string | null {
  try {
    return existsSync(path) ? readFileSync(path, "utf8") : null;
  } catch {
    return null;
  }
}

function slugify(value: string): string {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function humanizeSlug(slug: string): string {
  return slug
    .split("-")
    .filter(Boolean)
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(" ");
}

function stripMarkdownEmphasis(value: string): string {
  return String(value ?? "")
    .replace(/\*\*/g, "")
    .replace(/^_+|_+$/g, "")
    .trim();
}

function tableCells(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith("|")) return [];
  const parts = trimmed.split("|");
  return parts.slice(1, -1).map((cell) => cell.trim());
}

function markdownTableRowsInSection(markdown: string | null, heading: string): string[] {
  if (!markdown) return [];
  const start = markdown.indexOf(heading);
  if (start === -1) return [];
  const after = markdown.slice(start + heading.length);
  const next = after.search(/^##\s+/m);
  const section = next >= 0 ? after.slice(0, next) : after;
  const tableLines = section
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.startsWith("|"));
  // Drop the header row and the |---| separator row.
  return tableLines.slice(2).filter((line) => !/^\|[\s|:-]+\|$/.test(line));
}

const POLICY_DOCUMENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
}

/**
 * Reads one repository policy document for the Super Admin UI policy viewer.
 * The id is strictly slug-validated and resolved under `<complianceDir>/policies`.
 */
export function readSoc2PolicyDocument(
  id: string,
  complianceDir: string = DEFAULT_COMPLIANCE_DIR,
): Soc2PolicyDocument | null {
  const policyId = String(id ?? "").trim();
  if (!POLICY_DOCUMENT_ID_PATTERN.test(policyId)) return null;
  const policyDir = join(complianceDir, "policies");
  const markdown = readText(join(policyDir, `${policyId}.md`));
  if (markdown === null) return null;
  const frontmatter = parseFrontmatter(markdown);
  return {
    id: policyId,
    title: frontmatter.title || humanizeSlug(policyId),
    version: frontmatter.version || "",
    owner: frontmatter.owner || "",
    effective_date: frontmatter.effective_date || "",
    last_reviewed: frontmatter.last_reviewed || "",
    next_review: frontmatter.next_review || "",
    review_cadence: frontmatter.review_cadence || "",
    markdown: stripFrontmatter(markdown),
    source: `compliance/policies/${policyId}.md`,
  };
}

function parseFrontmatter(markdown: string | null): Record<string, string> {
  if (!markdown) return {};
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(markdown);
  if (!match) return {};
  const out: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([a-zA-Z0-9_]+):\s*(.*)$/.exec(line.trim());
    if (!field) continue;
    out[field[1]] = field[2].trim().replace(/^["']|["']$/g, "");
  }
  return out;
}

function readControlsSummary(complianceDir: string, artifacts: Soc2Readiness["artifacts"]): void {
  const raw = readText(join(complianceDir, "controls.json"));
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as { controls?: unknown; criteria_scope?: unknown };
    if (Array.isArray(parsed.controls)) artifacts.controls = parsed.controls.length;
    if (Array.isArray(parsed.criteria_scope)) artifacts.criteria = parsed.criteria_scope.length;
  } catch {
    // Leave artifact counts unset when the registry cannot be parsed.
  }
  try {
    const policyDir = join(complianceDir, "policies");
    if (existsSync(policyDir)) {
      artifacts.policies = readdirSync(policyDir).filter((name) => name.endsWith(".md")).length;
    }
  } catch {
    // Optional metadata only.
  }
}

type PolicyViewsResult = {
  policies: Soc2PolicyRecordView[];
  approved: number | null;
  pending: number | null;
};

function buildPolicyViews(complianceDir: string, records: ComplianceRecords): PolicyViewsResult {
  const approvalsMd = readText(join(complianceDir, "approvals.md"));
  const approvalRows = markdownTableRowsInSection(approvalsMd, "## Policy approvals");
  const rowsById = new Map<string, { cells: string[]; pending: boolean }>();
  for (const row of approvalRows) {
    const cells = tableCells(row);
    if (cells.length === 0 || !cells[0]) continue;
    const id = slugify(cells[0]);
    if (!id) continue;
    rowsById.set(id, { cells, pending: /pending|_to be|_pending/i.test(row) });
  }

  const policies: Soc2PolicyRecordView[] = [];
  const policyDir = join(complianceDir, "policies");
  let files: string[] = [];
  try {
    if (existsSync(policyDir)) {
      files = readdirSync(policyDir).filter((name) => name.endsWith(".md")).sort();
    }
  } catch {
    files = [];
  }

  const buildView = (
    id: string,
    title: string,
    version: string,
    owner: string,
    effectiveDate: string,
    row: { cells: string[]; pending: boolean } | undefined,
  ): Soc2PolicyRecordView => {
    const baselineApproved = Boolean(row && !row.pending);
    const stored = records.policy_approvals[id];
    return {
      id,
      title: title || (row ? row.cells[0] : humanizeSlug(id)),
      version: version || (row ? row.cells[1] ?? "" : ""),
      owner: owner || (row ? row.cells[3] ?? "" : ""),
      effective_date: effectiveDate || (row ? row.cells[2] ?? "" : ""),
      approved: stored ? stored.approved : baselineApproved,
      approved_by: stored ? stored.approved_by : baselineApproved ? row?.cells[4] ?? "" : "",
      approval_date: stored ? stored.approval_date : baselineApproved ? row?.cells[5] ?? "" : "",
      record_link: stored ? stored.record_link : baselineApproved ? row?.cells[6] ?? "" : "",
      baseline_approved: baselineApproved,
    };
  };

  for (const file of files) {
    const id = file.replace(/\.md$/, "");
    const markdown = readText(join(policyDir, file));
    const frontmatter = parseFrontmatter(markdown);
    const row = rowsById.get(id);
    policies.push(
      buildView(
        id,
        frontmatter.title ?? "",
        frontmatter.version ?? "",
        frontmatter.owner ?? "",
        frontmatter.effective_date ?? "",
        row,
      ),
    );
    rowsById.delete(id);
  }
  for (const [id, row] of rowsById) {
    policies.push(buildView(id, row.cells[0] ?? "", row.cells[1] ?? "", row.cells[3] ?? "", row.cells[2] ?? "", row));
  }
  policies.sort((a, b) => a.title.localeCompare(b.title));
  if (policies.length === 0) return { policies: [], approved: null, pending: null };
  const approved = policies.filter((policy) => policy.approved).length;
  return { policies, approved, pending: policies.length - approved };
}

function buildRoleViews(
  complianceDir: string,
  records: ComplianceRecords,
): { roles: Soc2RoleRecordView[]; unassigned: number | null } {
  const rolesMd = readText(join(complianceDir, "roles-and-responsibilities.md"));
  const rows = markdownTableRowsInSection(rolesMd, "## Role definitions");
  const parsed: Array<{
    id: string;
    role: string;
    accountability: string;
    defaultAssigned: string;
  }> = [];
  for (const row of rows) {
    const cells = tableCells(row).map(stripMarkdownEmphasis);
    if (cells.length < 3) continue;
    const role = cells[0];
    if (!role || /^all personnel/i.test(role)) continue;
    const rawAssigned = (cells[2] ?? "").trim();
    const defaultAssigned = /^to be named$/i.test(rawAssigned) || !rawAssigned ? "" : rawAssigned;
    parsed.push({
      id: slugify(role),
      role,
      accountability: cells[1] ?? "",
      defaultAssigned,
    });
  }
  if (parsed.length === 0) {
    return {
      roles: [],
      unassigned: rolesMd ? (rolesMd.match(/_To be named_/g) || []).length : null,
    };
  }
  const roles: Soc2RoleRecordView[] = parsed.map((role) => {
    const stored = records.role_assignments[role.id];
    return {
      id: role.id,
      role: role.role,
      accountability: role.accountability,
      default_assigned_to: role.defaultAssigned,
      assigned_to: stored ? stored.assigned_to : role.defaultAssigned,
      alternate: stored ? stored.alternate : "",
      approved_by: stored ? stored.approved_by : "",
    };
  });
  return {
    roles,
    unassigned: roles.filter((role) => !role.assigned_to.trim()).length,
  };
}

type VendorRow = {
  id: string;
  vendor: string;
  purpose: string;
  criticality: string;
  owner: string;
  pendingFields: string[];
};

function parseVendorTable(markdown: string | null): VendorRow[] {
  if (!markdown) return [];
  const lines = markdown.split(/\r?\n/);
  let headerIndex = -1;
  for (let i = 0; i < lines.length - 1; i += 1) {
    const cells = tableCells(lines[i]);
    if (
      cells.length >= 3 &&
      cells[0].toLowerCase() === "vendor" &&
      (lines[i + 1] ?? "").trim().startsWith("|")
    ) {
      headerIndex = i;
      break;
    }
  }
  if (headerIndex === -1) return [];
  const headers = tableCells(lines[headerIndex]);
  const rows: VendorRow[] = [];
  const seenIds = new Map<string, number>();
  for (let i = headerIndex + 2; i < lines.length; i += 1) {
    const line = lines[i].trim();
    if (!line.startsWith("|")) break;
    if (/^\|[\s|:-]+\|$/.test(line)) continue;
    const cells = tableCells(line);
    if (cells.length === 0 || !cells[0]) continue;
    const byHeader: Record<string, string> = {};
    headers.forEach((header, index) => {
      byHeader[header] = cells[index] ?? "";
    });
    const vendor = stripMarkdownEmphasis(cells[0]);
    const baseId = slugify(vendor) || `vendor-${rows.length + 1}`;
    const count = (seenIds.get(baseId) ?? 0) + 1;
    seenIds.set(baseId, count);
    const id = count === 1 ? baseId : `${baseId}-${count}`;
    const pendingFields = headers
      .slice(1)
      .filter((header) => PENDING_ROW_PATTERN.test(byHeader[header] ?? ""));
    rows.push({
      id,
      vendor,
      purpose: byHeader["Service / purpose"] ?? cells[1] ?? "",
      criticality: byHeader["Criticality"] ?? "",
      owner: byHeader["Owner"] ?? "",
      pendingFields,
    });
  }
  return rows;
}

function buildSubprocessorViews(
  complianceDir: string,
  records: ComplianceRecords,
): { subprocessors: Soc2SubprocessorRecordView[]; pending: number | null } {
  const markdown = readText(join(complianceDir, "subprocessor-register.md"));
  if (!markdown) return { subprocessors: [], pending: null };
  const rows = parseVendorTable(markdown);
  if (rows.length === 0) {
    return {
      subprocessors: [],
      pending: markdown
        .split(/\r?\n/)
        .filter((line) => line.trim().startsWith("|") && PENDING_ROW_PATTERN.test(line)).length,
    };
  }
  const subprocessors: Soc2SubprocessorRecordView[] = rows.map((row) => {
    const stored = records.subprocessors[row.id];
    const baselinePending = row.pendingFields.length > 0;
    return {
      id: row.id,
      vendor: row.vendor,
      purpose: row.purpose,
      criticality: row.criticality,
      owner: row.owner,
      pending_fields: [...row.pendingFields],
      baseline_pending: baselinePending,
      reviewed: stored ? stored.reviewed : false,
      reviewed_by: stored ? stored.reviewed_by : "",
      review_date: stored ? stored.review_date : "",
      evidence_link: stored ? stored.evidence_link : "",
      notes: stored ? stored.notes : "",
    };
  });
  const pending = subprocessors.filter((row) => row.baseline_pending && !row.reviewed).length;
  return { subprocessors, pending };
}

function parsePrivacyChecklist(
  markdown: string | null,
): Array<{ id: string; label: string; baselineChecked: boolean }> {
  if (!markdown) return [];
  const lines = markdown.split(/\r?\n/);
  const items: Array<{ id: string; label: string; baselineChecked: boolean }> = [];
  for (let i = 0; i < lines.length; i += 1) {
    const match = /^\s*-\s*\[( |x|X)\]\s*(.*)$/.exec(lines[i]);
    if (!match) continue;
    let text = match[2].trim();
    let j = i + 1;
    while (j < lines.length) {
      const next = lines[j];
      if (!next.trim()) break;
      if (!/^\s+/.test(next)) break;
      const trimmed = next.trim();
      if (trimmed.startsWith("- ") || trimmed.startsWith("#")) break;
      text = text ? `${text} ${trimmed}` : trimmed;
      j += 1;
    }
    items.push({
      id: String(items.length),
      label: text,
      baselineChecked: match[1].toLowerCase() === "x",
    });
    i = j - 1;
  }
  return items;
}

function buildPrivacyNoticeView(
  complianceDir: string,
  records: ComplianceRecords,
): { view: Soc2PrivacyNoticeRecordView; checklistExists: boolean; totalItems: number } {
  const markdown = readText(join(complianceDir, "privacy-notice.md"));
  const items = parsePrivacyChecklist(markdown);
  const stored = records.privacy_notice;
  const checklist: Soc2PrivacyChecklistItemView[] = items.map((item) => ({
    id: item.id,
    label: item.label,
    checked: Object.prototype.hasOwnProperty.call(stored.checklist, item.id)
      ? Boolean(stored.checklist[item.id])
      : item.baselineChecked,
    baseline_checked: item.baselineChecked,
  }));
  return {
    view: {
      published: stored.published,
      published_at: stored.published_at,
      published_url: stored.published_url,
      reviewed_by: stored.reviewed_by,
      checklist,
      pending_count: checklist.filter((item) => !item.checked).length,
    },
    checklistExists: Boolean(markdown),
    totalItems: checklist.length,
  };
}

export function buildSoc2Readiness(options: Soc2ReadinessOptions = {}): Soc2Readiness {
  const env = options.env ?? process.env;
  const complianceDir = options.complianceDir ?? DEFAULT_COMPLIANCE_DIR;
  const users = options.users ?? [];
  const now = options.now ?? new Date();
  const records: ComplianceRecords = options.records ?? emptyComplianceRecords();

  const artifacts: Soc2Readiness["artifacts"] = {
    controls: null,
    criteria: null,
    policies: null,
    policies_approved: null,
    policies_pending: null,
    roles_unassigned: null,
    subprocessors_pending: null,
  };
  readControlsSummary(complianceDir, artifacts);

  const policyViews = buildPolicyViews(complianceDir, records);
  artifacts.policies_pending = policyViews.pending;
  artifacts.policies_approved = policyViews.approved;

  const roleViews = buildRoleViews(complianceDir, records);
  artifacts.roles_unassigned = roleViews.unassigned;

  const subprocessorViews = buildSubprocessorViews(complianceDir, records);
  artifacts.subprocessors_pending = subprocessorViews.pending;

  const privacyViews = buildPrivacyNoticeView(complianceDir, records);
  const privacyNoticeMd = readText(join(complianceDir, "privacy-notice.md"));

  // --- Live environment checks ------------------------------------------------
  const settings: EffectivePlatformSettings = options.settings ?? {
    admin_mfa_required: truthy(env.TEAMS_REQUIRE_MFA_FOR_ADMINS),
    security_alert_webhook: String(env.TEAMS_SECURITY_ALERT_WEBHOOK ?? "").trim(),
    security_alert_min_severity: resolveSecurityAlertMinSeverity(env),
    backup_enabled: Boolean(String(env.TEAMS_BACKUP_DIR ?? "").trim()),
    backup_directory: String(env.TEAMS_BACKUP_DIR ?? "").trim(),
    backup_interval_hours: 24,
    backup_keep: 14,
  };
  const requireMfaForAdmins = settings.admin_mfa_required;
  const activeAdmins = users.filter(
    (user) => !user.disabled && (user.super_admin || user.role === "team_admin"),
  );
  const adminsWithSecondFactor = activeAdmins.filter(
    (user) => user.mfa_enabled || user.passkey_count > 0,
  ).length;
  const mfaReady =
    requireMfaForAdmins &&
    activeAdmins.length > 0 &&
    adminsWithSecondFactor === activeAdmins.length;

  const alertWebhook = settings.security_alert_webhook.trim();
  const alertConfigured = Boolean(alertWebhook);
  const alertMinSeverity = settings.security_alert_min_severity;

  let encryptionOk = false;
  let encryptionDetail = "Set TEAMS_SECRETS_KEY (or TEAMS_SECRETS_KEY_FILE) to enable encryption.";
  try {
    const status = getStateEncryptionStatus();
    encryptionOk = Array.isArray(status.encrypted_stores) && status.encrypted_stores.length > 0;
    encryptionDetail = encryptionOk
      ? `${status.algorithm.toUpperCase()} envelope encryption is active for ${status.encrypted_stores.length} data store${status.encrypted_stores.length === 1 ? "" : "s"}.`
      : encryptionDetail;
  } catch {
    // Keep the actionable fallback message.
  }

  const backupDir = settings.backup_directory.trim();
  let backupArchives: ReturnType<typeof listBackups> = [];
  if (backupDir) {
    try {
      backupArchives = listBackups(backupDir);
    } catch {
      backupArchives = [];
    }
  }
  const backupCount = backupArchives.length;
  const latestBackup = backupArchives[0] ?? null;
  const backupEnabled = settings.backup_enabled && Boolean(backupDir);
  const backupsReady = backupEnabled && backupCount > 0;

  const liveChecks: Soc2LiveCheck[] = [
    {
      id: "team-isolation",
      label: "Identity & team isolation",
      ok: true,
      detail: "Per-team RBAC is enforced; cross-team requests are rejected with 403 team_forbidden.",
    },
    {
      id: "admin-mfa",
      label: "Admin MFA enforcement",
      ok: mfaReady,
      detail: mfaReady
        ? `Admin MFA enforcement is on and all ${activeAdmins.length} active admin${activeAdmins.length === 1 ? "" : "s"} have MFA or a passkey enrolled.`
        : requireMfaForAdmins
          ? `MFA is required for admins, but ${activeAdmins.length - adminsWithSecondFactor} of ${activeAdmins.length} active admin${activeAdmins.length === 1 ? "" : "s"} still need TOTP or a passkey.`
          : `Turn on Admin MFA enforcement in Compliance settings and ensure every active admin enrolls TOTP or a passkey (${adminsWithSecondFactor} of ${activeAdmins.length} currently enrolled).`,
    },
    {
      id: "alert-routing",
      label: "Security alert routing",
      ok: alertConfigured,
      detail: alertConfigured
        ? `Security alert webhook is configured for events at ${alertMinSeverity} severity and above.`
        : "Add a security alert webhook in Compliance settings and load teams-app/ops/alert-rules.yml into your monitoring stack.",
    },
    {
      id: "encryption-at-rest",
      label: "Encryption at rest",
      ok: encryptionOk,
      detail: encryptionDetail,
    },
    {
      id: "encrypted-backups",
      label: "Encrypted backups",
      ok: backupsReady,
      detail: backupsReady
        ? `${backupCount} encrypted backup archive${backupCount === 1 ? "" : "s"} found in ${backupDir}.`
        : backupEnabled
          ? `Scheduled backups target ${backupDir}, but no archive is present yet. Run a backup from Compliance settings.`
          : "Enable scheduled encrypted backups in Compliance settings (or set TEAMS_BACKUP_DIR) and run a backup.",
    },
    {
      id: "audit-trail",
      label: "Tamper-evident audit trail",
      ok: true,
      detail: "Security events are encrypted, hash-chained, and retained with a verification API.",
    },
  ];

  // --- Readiness checklist ----------------------------------------------------
  const policiesApproved = artifacts.policies_approved;
  const policiesPending = artifacts.policies_pending;
  const policiesTotal =
    policiesPending !== null && policiesApproved !== null
      ? policiesPending + policiesApproved
      : null;
  const governanceApprovalStatus: Soc2StepStatus =
    policiesTotal !== null && policiesTotal > 0 && policiesPending === 0
      ? "done"
      : policiesApproved !== null && policiesApproved > 0
        ? "in_progress"
        : "todo";

  const rolesUnassigned = artifacts.roles_unassigned;
  const someRolesAssigned = roleViews.roles.some((role) => role.assigned_to.trim());
  const rolesStatus: Soc2StepStatus =
    rolesUnassigned === 0 ? "done" : someRolesAssigned ? "in_progress" : rolesUnassigned === null ? "todo" : "in_progress";

  const subprocessorsPending = artifacts.subprocessors_pending;
  const someSubprocessorsReviewed = subprocessorViews.subprocessors.some((row) => row.reviewed);
  const subprocessorStatus: Soc2StepStatus =
    subprocessorsPending === null
      ? "todo"
      : subprocessorsPending === 0
        ? "done"
        : someSubprocessorsReviewed
          ? "in_progress"
          : "todo";

  const privacy = privacyViews.view;
  const privacyPending = privacy.pending_count;
  const privacyAnyChecked =
    privacy.checklist.some((item) => item.checked) || privacy.published;
  const privacyNoticeStatus: Soc2StepStatus =
    privacy.published && privacyPending === 0
      ? "done"
      : privacyAnyChecked || (privacyNoticeMd !== null && privacyViews.totalItems === 0)
        ? "in_progress"
        : "todo";

  const riskAccepted = records.risk_acceptance.accepted;
  const riskStatus: Soc2StepStatus = riskAccepted ? "done" : "in_progress";

  const taskRecord = (id: string): ComplianceTaskRecord | null => records.tasks[id] ?? null;
  const taskStatus = (id: string, fallback: Soc2StepStatus): Soc2StepStatus =>
    taskRecord(id)?.status ?? fallback;

  const mfaStepStatus: Soc2StepStatus = mfaReady
    ? "done"
    : requireMfaForAdmins || adminsWithSecondFactor > 0
      ? "in_progress"
      : "todo";

  const backupStepStatus: Soc2StepStatus = backupsReady
    ? "done"
    : backupEnabled || backupCount > 0
      ? "in_progress"
      : "todo";

  const policySummary =
    artifacts.policies !== null && artifacts.controls !== null && artifacts.criteria !== null
      ? `${artifacts.policies} policies mapped to ${artifacts.controls} controls across ${artifacts.criteria} Trust Services Criteria.`
      : "Policy set and control mapping are maintained in compliance/controls.json.";

  const approvalsSummary =
    policiesTotal && policiesTotal > 0
      ? `${policiesApproved} of ${policiesTotal} policies have recorded management approval.`
      : "Record management approval for each policy below.";

  const rolesSummary =
    rolesUnassigned === null
      ? "Name an owner for every security role."
      : rolesUnassigned === 0
        ? "Every security role has a named owner."
        : `${rolesUnassigned} role${rolesUnassigned === 1 ? "" : "s"} still need a named owner.`;

  const subprocessorSummary =
    subprocessorsPending === null
      ? "Complete due diligence, DPAs, and transfer safeguards."
      : subprocessorsPending === 0
        ? "All subprocessor entries are complete."
        : `${subprocessorsPending} subprocessor row${subprocessorsPending === 1 ? "" : "s"} still have pending DPA, transfer, or security review items.`;

  const privacySummary =
    !privacyNoticeMd && privacy.checklist.length === 0 && !privacy.published
      ? "Finalize the privacy notice after legal review."
      : privacyPending === 0 && privacy.published
        ? "Privacy notice published and checklist complete."
        : privacyPending === 0
          ? "Internal checklist complete; publish and archive the notice."
          : `${privacyPending} checklist item${privacyPending === 1 ? "" : "s"} remain before publishing the privacy notice.`;

  const mfaSummary = requireMfaForAdmins
    ? `Admin MFA enforcement is on; ${adminsWithSecondFactor} of ${activeAdmins.length} active admins have MFA or a passkey enrolled.`
    : `Admin MFA enforcement is off; ${adminsWithSecondFactor} of ${activeAdmins.length} active admins have MFA or a passkey enrolled.`;

  const sections: Soc2Section[] = [
    {
      id: "governance",
      title: "Governance & policies",
      summary: "Approve the policy set, assign accountable owners, and accept residual risk.",
      steps: [
        {
          id: "governance-baseline",
          title: "Maintain the policy set and control mapping",
          description: policySummary,
          how: "Keep compliance/controls.json and compliance/control-matrix.md in sync as policies or controls change.",
          status:
            artifacts.policies !== null && artifacts.controls !== null && artifacts.criteria !== null
              ? "done"
              : "in_progress",
          control: "GOV-01",
          owner: "Security Owner",
          evidence: "compliance/controls.json",
        },
        {
          id: "governance-approvals",
          title: "Get management sign-off on the policy set",
          description: approvalsSummary,
          how: "Record each policy's management approval below — approver, approval date, and signed-record link. Approvals are stored encrypted at rest and no repository edits are required.",
          status: governanceApprovalStatus,
          control: "GOV-01",
          owner: "Management",
          evidence: "UI approvals record · compliance/approvals.md",
          action: "policies",
        },
        {
          id: "governance-roles",
          title: "Assign a named owner to every security role",
          description: rolesSummary,
          how: "Assign a named owner to every security role below. Assignments are stored encrypted at rest and override the repository baseline without editing files.",
          status: rolesStatus,
          control: "GOV-02",
          owner: "Management",
          evidence: "UI role assignments · compliance/roles-and-responsibilities.md",
          action: "roles",
        },
        {
          id: "governance-risk",
          title: "Approve and maintain the risk register",
          description: riskAccepted
            ? "Management has accepted the risk register; keep the assessment reviewed quarterly."
            : "The initial risk assessment and treatment plan is drafted and must be reviewed quarterly with management acceptance of High/Critical residual risks.",
          how: "Review the risk register and assessment, record management acceptance of High/Critical residual risks below, and schedule the quarterly risk review.",
          status: riskStatus,
          control: "GOV-04",
          owner: "Security Owner",
          evidence: "UI risk acceptance record · compliance/risk-register.json",
          action: "risk",
        },
      ],
    },
    {
      id: "access",
      title: "Access & identity",
      summary: "Keep identities unique, enforce second factors, review access, and protect encryption keys.",
      steps: [
        {
          id: "access-isolation",
          title: "Enforce least-privilege team isolation",
          description: "Portal users have explicit per-team memberships; non-super users only see and access their own teams.",
          how: "Assign memberships from Team → Users & permissions and review roles when people change teams.",
          status: "done",
          control: "ACC-03",
          owner: "Engineering Lead",
          evidence: "teams-app/ui/rbac.ts",
        },
        {
          id: "access-mfa",
          title: "Enforce MFA for all administrators",
          description: mfaSummary,
          how: "Enroll every admin in TOTP or a passkey under Account security, then turn on Admin MFA enforcement in Compliance settings.",
          status: mfaStepStatus,
          control: "ACC-02",
          owner: "Engineering Lead",
          evidence: "login and security event logs",
          action: "settings-mfa",
        },
        {
          id: "access-reviews",
          title: "Run quarterly access reviews",
          description: "Reconcile portal users, infrastructure access, source code access, and vendors on a quarterly cadence.",
          how: "Export the current account and role list from Team → Users & permissions (or run npm run access:review), revoke stale access, then record the completed review below with reviewer, date, and sign-off link.",
          status: taskStatus("access-reviews", "todo"),
          control: "ACC-05",
          owner: "Security Owner",
          evidence: "UI access review record · compliance/evidence/access-review-log.md",
          action: "task",
        },
        {
          id: "access-key-rotation",
          title: "Rotate the master key and record custody",
          description: "The key rotation tooling and runbook exist; the first production rotation and custody record still need to be executed.",
          how: "Run npm run key:rotate -- --dry-run then apply, store the recovery copy in your secret manager, then record the rotation, key fingerprints, and custody link below.",
          status: taskStatus("access-key-rotation", "todo"),
          control: "ACC-06",
          owner: "Security Owner",
          evidence: "UI key custody record · compliance/evidence/key-custody-log.md",
          action: "task",
        },
      ],
    },
    {
      id: "operations",
      title: "Monitoring, incidents & resilience",
      summary: "Route alerts to an on-call channel, exercise incident response, test restores, and test for weaknesses.",
      steps: [
        {
          id: "ops-alerts",
          title: "Route high-severity security alerts to on-call",
          description: alertConfigured
            ? `Security alert webhook is configured for ${alertMinSeverity} severity and above.`
            : "Security events are logged and hash-chained, but no alert webhook is configured yet.",
          how: "Add a security alert webhook in Compliance settings (or set TEAMS_SECURITY_ALERT_WEBHOOK) and load teams-app/ops/alert-rules.yml into your monitoring stack with an on-call notification channel.",
          status: alertConfigured ? "done" : "todo",
          control: "OPS-02",
          owner: "Operations Lead",
          evidence: "teams-app/ops/alert-rules.yml",
          action: "settings-alerts",
        },
        {
          id: "ops-incident",
          title: "Run an incident-response tabletop",
          description: "Exercise severity classification, roles, escalation, breach notification, and evidence capture as a team.",
          how: "Schedule the annual exercise using compliance/tabletop/ and record the completed date, participants, and lessons-learned link below.",
          status: taskStatus("ops-incident", "todo"),
          control: "OPS-03",
          owner: "Security Owner",
          evidence: "UI tabletop record · compliance/tabletop/",
          action: "task",
        },
        {
          id: "ops-backup",
          title: "Enable encrypted backups and offsite copies",
          description: backupsReady
            ? `${backupCount} encrypted backup archive${backupCount === 1 ? "" : "s"} are present in ${backupDir}.`
            : backupEnabled
              ? `Scheduled backups are enabled for ${backupDir}, but no archive has been created yet.`
              : "Backup tooling is built in, but scheduled encrypted backups are not configured.",
          how: "Enable scheduled backups in Compliance settings with an offsite-mounted directory (or set TEAMS_BACKUP_DIR / schedule npm run backup from cron/systemd), enable archive shipping, and verify the latest backup.",
          status: backupStepStatus,
          control: "OPS-04",
          owner: "Operations Lead",
          evidence: "compliance/evidence/restore-test-log.md",
          action: "settings-backups",
        },
        {
          id: "ops-drill",
          title: "Test restores and disaster recovery",
          description: "Monthly verification and drills prove backups are recoverable and document the recovery time.",
          how: "Use “Run restore drill now” below to verify the latest encrypted backup against a temporary restore (or run npm run backup:verify / npm run backup:drill), then record the result and link below.",
          status: taskStatus("ops-drill", "todo"),
          control: "OPS-04",
          owner: "Operations Lead",
          evidence: "UI restore drill record · compliance/evidence/restore-test-log.md",
          action: "restore-drill",
        },
        {
          id: "ops-ci",
          title: "Require CI verification and independent review",
          description: "The repository has verify, secret-scan, and dependency-scan workflows; hosted branch protection and one independent approval before merge must be enabled.",
          how: "Enable branch protection in the hosted CI requiring the verify gate, npm run scan, and at least one reviewer approval on every pull request, then record the setting and link below.",
          status: taskStatus("ops-ci", "in_progress"),
          control: "CHG-01, CHG-02, OPS-05",
          owner: "Engineering Lead",
          evidence: "UI CI review record · .github/workflows/verify.yml",
          action: "task",
        },
        {
          id: "ops-pentest",
          title: "Book the annual external penetration test",
          description: "An independent penetration test and container image scanning are required annually; remediation must be tracked to closure.",
          how: "Engage a qualified third party, add container image scanning to the build pipeline, track findings to closure, and record the engagement, report link, and remediation status below.",
          status: taskStatus("ops-pentest", "todo"),
          control: "OPS-05",
          owner: "Engineering Lead",
          evidence: "UI pentest record · penetration test report and remediation tickets",
          action: "task",
        },
      ],
    },
    {
      id: "privacy",
      title: "Privacy & vendors",
      summary: "Protect customer data at rest, publish the privacy notice, and close subprocessor due diligence.",
      steps: [
        {
          id: "privacy-encryption",
          title: "Encrypt customer data at rest and in transit",
          description: encryptionOk
            ? encryptionDetail
            : "Encryption is not configured for the current deployment.",
          how: "Keep TEAMS_SECRETS_KEY in a secret manager or 0600 key file, terminate TLS at the reverse proxy, and review encryption status at /api/data-protection/status.",
          status: encryptionOk ? "done" : "todo",
          control: "OPS-01",
          owner: "Engineering Lead",
          evidence: "compliance/data-map.md",
        },
        {
          id: "privacy-notice",
          title: "Finalize and publish the customer privacy notice",
          description: privacySummary,
          how: "Complete the checklist and publication details below; the notice text lives in compliance/privacy-notice.md for reference and does not need to be edited to record progress.",
          status: privacyNoticeStatus,
          control: "DATA-03",
          owner: "Privacy Owner",
          evidence: "UI privacy notice record · compliance/privacy-notice.md",
          action: "privacy-notice",
        },
        {
          id: "privacy-subprocessors",
          title: "Complete subprocessor due diligence and DPAs",
          description: subprocessorSummary,
          how: "Confirm DPAs, transfer safeguards, and security reports for each vendor, then mark the review complete below with reviewer, date, and evidence link.",
          status: subprocessorStatus,
          control: "GOV-05, P6",
          owner: "Security Owner",
          evidence: "UI vendor reviews · compliance/subprocessor-register.md",
          action: "subprocessors",
        },
        {
          id: "privacy-dsar",
          title: "Operate DSAR export/erasure and retention",
          description: "DSAR export/erasure and retention-purge tooling is implemented; requests and purge runs must be logged during the audit period.",
          how: "Use the member data export/erasure endpoints and retention purge jobs, and record each request outcome and review below with a link to the audit entry or register.",
          status: taskStatus("privacy-dsar", "in_progress"),
          control: "DATA-01, DATA-02",
          owner: "Privacy Owner",
          evidence: "UI DSAR record · compliance/dsar-register.md",
          action: "task",
        },
      ],
    },
    {
      id: "audit",
      title: "People, evidence & audit",
      summary: "Collect personnel evidence, operate the evidence calendar, and engage the independent auditor.",
      steps: [
        {
          id: "audit-people",
          title: "Collect HR, training, and policy attestations",
          description: "Onboarding/offboarding checklists, background checks where applicable, annual security/privacy training, and signed policy attestations must be on file.",
          how: "Complete the templates in compliance/templates/ and record the completion, personnel count, and HR/training evidence link below.",
          status: taskStatus("audit-people", "todo"),
          control: "GOV-03, DATA-03",
          owner: "Operations Lead",
          evidence: "UI HR/training record · compliance/evidence/hr-training-log.md",
          action: "task",
        },
        {
          id: "audit-evidence",
          title: "Operate the evidence calendar for the observation period",
          description: "Recurring evidence (monthly log and backup reviews, quarterly access and risk reviews, annual reviews) must be collected across the audit period.",
          how: "Follow compliance/evidence-calendar.md, store artifacts in an access-controlled system, and record the observation-period progress and evidence location below.",
          status: taskStatus("audit-evidence", "todo"),
          control: "All controls",
          owner: "Security Owner",
          evidence: "UI evidence record · compliance/evidence-calendar.md",
          action: "task",
        },
        {
          id: "audit-type2",
          title: "Engage an independent CPA for SOC 2 Type II",
          description: "Ready or not, a SOC 2 report requires an independent CPA firm to examine the system over an observation period. Nothing in this page or the repository is an audit opinion.",
          how: "After the controls are operating and evidence is being collected, engage a qualified CPA firm and record the engagement date and letter/report link below.",
          status: taskStatus("audit-type2", "todo"),
          control: "All controls",
          owner: "Management",
          evidence: "UI audit engagement record · audit engagement letter and report",
          action: "task",
        },
      ],
    },
  ];

  // Attach task records so the UI can prefill the management forms.
  for (const section of sections) {
    section.steps = section.steps.map((step) =>
      step.action === "task" || step.action === "restore-drill"
        ? { ...step, record: taskRecord(step.id) }
        : step,
    );
  }

  const allSteps = sections.flatMap((section) => section.steps);
  const done = allSteps.filter((step) => step.status === "done").length;
  const inProgress = allSteps.filter((step) => step.status === "in_progress").length;
  const todo = allSteps.filter((step) => step.status === "todo").length;
  const total = allSteps.length;
  const percent = total > 0 ? Math.round(((done + inProgress * 0.5) / total) * 100) : 0;

  return {
    generated_at: now.toISOString(),
    status: "not_certified",
    status_label: "SOC 2 Type II not yet certified",
    summary:
      "Technical controls are implemented and running; finish the governance, operational, privacy, and audit steps below, then operate the evidence cycle through an audit period.",
    disclaimer:
      "This readiness view is an internal checklist, not an audit opinion or a SOC 2 certification. A SOC 2 Type II report requires an independent CPA examination over an observation period.",
    progress: {
      done,
      in_progress: inProgress,
      todo,
      total,
      percent,
    },
    live_checks: liveChecks,
    sections,
    settings: {
      ...settings,
      backup_default_directory: options.defaultBackupDirectory ?? settings.backup_directory,
      backup_count: backupCount,
      backup_last_archive_at: latestBackup ? latestBackup.modified_at : null,
      admins_total: activeAdmins.length,
      admins_with_second_factor: adminsWithSecondFactor,
      stored: Boolean(options.settingsStored),
      updated_at: options.settingsUpdatedAt ?? null,
    },
    records: {
      stored: Boolean(options.recordsStored),
      updated_at: options.recordsUpdatedAt ?? null,
      policies: policyViews.policies,
      roles: roleViews.roles,
      risk_acceptance: { ...records.risk_acceptance },
      subprocessors: subprocessorViews.subprocessors,
      privacy_notice: privacyViews.view,
      tasks: { ...records.tasks },
    },
    artifacts,
  };
}
