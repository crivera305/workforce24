import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { listBackups } from "./backup.js";
import {
  emptyComplianceRecords,
  type BaaReviewRecord,
  type ComplianceRecords,
  type ComplianceTaskRecord,
  type PolicyApprovalRecord,
  type PrivacyNoticeRecord,
  type RiskAcceptanceRecord,
  type RoleAssignmentRecord,
  type SubprocessorReviewRecord,
} from "./compliance-records.js";
import type { EffectivePlatformSettings } from "./platform-settings.js";
import type { PortalUserSummary } from "./portal-users.js";
import {
  resolveSecurityAlertMinSeverity,
  resolveSecurityEventRetentionDays,
  type SecurityEventSeverity,
} from "./security-events.js";
import { getStateEncryptionStatus } from "./state-encryption.js";

/**
 * Shared readiness engine for Workforce24 compliance frameworks.
 *
 * SOC 2 and HIPAA differ in their policies, controls, record panels, and
 * checklist steps, but they share the same artifact parsing, live environment
 * checks, encrypted UI-record storage, settings, and progress calculation.
 * Each framework supplies a `ComplianceFrameworkDefinition`; this module turns
 * it plus the repository artifacts and UI records into one readiness payload.
 */

export const DEFAULT_COMPLIANCE_DIR = fileURLToPath(
  new URL("../../../compliance/", import.meta.url),
);

export type ComplianceFrameworkId = "soc2" | "hipaa";

export type ComplianceStepStatus = "done" | "in_progress" | "todo";

export type ComplianceActionKind =
  | "policies"
  | "roles"
  | "risk"
  | "privacy-notice"
  | "subprocessors"
  | "baas"
  | "settings-mfa"
  | "settings-alerts"
  | "settings-backups"
  | "task"
  | "restore-drill";

export type ComplianceStep = {
  id: string;
  title: string;
  description: string;
  how: string;
  status: ComplianceStepStatus;
  control: string;
  owner: string;
  evidence?: string;
  action?: ComplianceActionKind;
  record?: ComplianceTaskRecord | null;
};

export type ComplianceSection = {
  id: string;
  title: string;
  summary: string;
  steps: ComplianceStep[];
};

export type ComplianceLiveCheck = {
  id: string;
  label: string;
  detail: string;
  ok: boolean;
};

export type ComplianceSettingsView = EffectivePlatformSettings & {
  backup_default_directory: string;
  backup_count: number;
  backup_last_archive_at: string | null;
  admins_total: number;
  admins_with_second_factor: number;
  stored: boolean;
  updated_at: string | null;
};

export type CompliancePolicyRecordView = PolicyApprovalRecord & {
  id: string;
  title: string;
  version: string;
  owner: string;
  effective_date: string;
  baseline_approved: boolean;
};

export type CompliancePolicyDocument = {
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

export type ComplianceRoleRecordView = RoleAssignmentRecord & {
  id: string;
  role: string;
  accountability: string;
  default_assigned_to: string;
};

export type ComplianceSubprocessorRecordView = SubprocessorReviewRecord & {
  id: string;
  vendor: string;
  purpose: string;
  criticality: string;
  owner: string;
  pending_fields: string[];
  baseline_pending: boolean;
};

export type CompliancePrivacyChecklistItemView = {
  id: string;
  label: string;
  checked: boolean;
  baseline_checked: boolean;
};

export type CompliancePrivacyNoticeRecordView = Omit<PrivacyNoticeRecord, "checklist"> & {
  checklist: CompliancePrivacyChecklistItemView[];
  pending_count: number;
};

export type ComplianceBaaRecordView = BaaReviewRecord & {
  id: string;
  counterparty: string;
  entity_type: string;
  purpose: string;
  phi_access: string;
  owner: string;
  baseline_status: string;
  baseline_pending: boolean;
};

export type ComplianceRecordsView = {
  stored: boolean;
  updated_at: string | null;
  policies: CompliancePolicyRecordView[];
  roles: ComplianceRoleRecordView[];
  risk_acceptance: RiskAcceptanceRecord;
  subprocessors: ComplianceSubprocessorRecordView[];
  privacy_notice: CompliancePrivacyNoticeRecordView;
  baas: ComplianceBaaRecordView[];
  tasks: Record<string, ComplianceTaskRecord>;
};

export type ComplianceArtifacts = {
  controls: number | null;
  criteria: number | null;
  policies: number | null;
  policies_approved: number | null;
  policies_pending: number | null;
  roles_unassigned: number | null;
  subprocessors_pending: number | null;
  baas_pending: number | null;
};

export type ComplianceReadiness = {
  framework: ComplianceFrameworkId;
  label: string;
  page_path: string;
  api_base: string;
  generated_at: string;
  status: string;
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
  live_checks: ComplianceLiveCheck[];
  sections: ComplianceSection[];
  settings: ComplianceSettingsView;
  records: ComplianceRecordsView;
  artifacts: ComplianceArtifacts;
};

export type ComplianceReadinessOptions = {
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

/**
 * Repository artifact paths, relative to the compliance root, for one
 * framework. Frameworks keep their own policies/approvals/roles so approval
 * and ownership records stay scoped to the framework that requires them.
 */
export type ComplianceFrameworkPaths = {
  policiesDir: string;
  controlsFile: string;
  approvalsFile: string;
  rolesFile: string;
  subprocessorFile: string | null;
  privacyNoticeFile: string;
  baaFile: string | null;
  breachProcedureFile: string | null;
};

export type CompliancePrivacyNoticeRecordKey = "privacy_notice" | "hipaa_privacy_notice";

export type CompliancePolicyViews = {
  policies: CompliancePolicyRecordView[];
  approved: number | null;
  pending: number | null;
};

export type ComplianceRoleViews = {
  roles: ComplianceRoleRecordView[];
  unassigned: number | null;
};

export type ComplianceSubprocessorViews = {
  subprocessors: ComplianceSubprocessorRecordView[];
  pending: number | null;
};

export type CompliancePrivacyNoticeViews = {
  view: CompliancePrivacyNoticeRecordView;
  checklistExists: boolean;
  totalItems: number;
};

export type ComplianceBaaViews = {
  baas: ComplianceBaaRecordView[];
  pending: number | null;
};

export type ComplianceFrameworkContext = {
  framework: ComplianceFrameworkDefinition;
  env: NodeJS.ProcessEnv;
  now: Date;
  complianceDir: string;
  paths: ComplianceFrameworkPaths;
  users: PortalUserSummary[];
  records: ComplianceRecords;
  settings: EffectivePlatformSettings;
  activeAdmins: number;
  adminsWithSecondFactor: number;
  requireMfaForAdmins: boolean;
  mfaReady: boolean;
  alertConfigured: boolean;
  alertMinSeverity: SecurityEventSeverity;
  encryptionOk: boolean;
  encryptionDetail: string;
  backupDir: string;
  backupEnabled: boolean;
  backupCount: number;
  backupsReady: boolean;
  securityEventRetentionDays: number;
  policyViews: CompliancePolicyViews;
  roleViews: ComplianceRoleViews;
  subprocessorViews: ComplianceSubprocessorViews;
  privacyViews: CompliancePrivacyNoticeViews;
  privacyNoticeExists: boolean;
  baaViews: ComplianceBaaViews;
  breachProcedureExists: boolean;
  riskAccepted: boolean;
  artifacts: ComplianceArtifacts;
  liveChecks: ComplianceLiveCheck[];
  liveCheck(id: string): ComplianceLiveCheck | undefined;
  taskRecord(id: string): ComplianceTaskRecord | null;
  taskStatus(id: string, fallback: ComplianceStepStatus): ComplianceStepStatus;
};

export type ComplianceFrameworkDefinition = {
  id: ComplianceFrameworkId;
  label: string;
  pagePath: string;
  apiBase: string;
  status: string;
  status_label: string;
  summary: string;
  disclaimer: string;
  privacyNoticeRecordKey: CompliancePrivacyNoticeRecordKey;
  drillTaskId: string;
  paths: ComplianceFrameworkPaths;
  buildSections(ctx: ComplianceFrameworkContext): ComplianceSection[];
  buildExtraLiveChecks?(ctx: ComplianceFrameworkContext): ComplianceLiveCheck[];
};

const PENDING_ROW_PATTERN = /\bPending\b/;
const POLICY_DOCUMENT_ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;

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

function stripFrontmatter(markdown: string): string {
  return markdown.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n?/, "").trim();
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

/**
 * Reads one repository policy document for a compliance framework. The id is
 * strictly slug-validated and resolved under the framework policy directory.
 */
export function readFrameworkPolicyDocument(
  paths: ComplianceFrameworkPaths,
  id: string,
  complianceDir: string = DEFAULT_COMPLIANCE_DIR,
): CompliancePolicyDocument | null {
  const policyId = String(id ?? "").trim();
  if (!POLICY_DOCUMENT_ID_PATTERN.test(policyId)) return null;
  const policyDir = join(complianceDir, paths.policiesDir);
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
    source: `compliance/${paths.policiesDir}/${policyId}.md`,
  };
}

function readControlsSummary(
  complianceDir: string,
  paths: ComplianceFrameworkPaths,
  artifacts: ComplianceArtifacts,
): void {
  const raw = readText(join(complianceDir, paths.controlsFile));
  if (!raw) return;
  try {
    const parsed = JSON.parse(raw) as { controls?: unknown; criteria_scope?: unknown };
    if (Array.isArray(parsed.controls)) artifacts.controls = parsed.controls.length;
    if (Array.isArray(parsed.criteria_scope)) artifacts.criteria = parsed.criteria_scope.length;
  } catch {
    // Leave artifact counts unset when the registry cannot be parsed.
  }
  try {
    const policyDir = join(complianceDir, paths.policiesDir);
    if (existsSync(policyDir)) {
      artifacts.policies = readdirSync(policyDir).filter((name) => name.endsWith(".md")).length;
    }
  } catch {
    // Optional metadata only.
  }
}

function buildPolicyViews(
  complianceDir: string,
  paths: ComplianceFrameworkPaths,
  records: ComplianceRecords,
): CompliancePolicyViews {
  const approvalsMd = readText(join(complianceDir, paths.approvalsFile));
  const approvalRows = markdownTableRowsInSection(approvalsMd, "## Policy approvals");
  const rowsById = new Map<string, { cells: string[]; pending: boolean }>();
  for (const row of approvalRows) {
    const cells = tableCells(row);
    if (cells.length === 0 || !cells[0]) continue;
    const id = slugify(cells[0]);
    if (!id) continue;
    rowsById.set(id, { cells, pending: /pending|_to be|_pending/i.test(row) });
  }

  const policies: CompliancePolicyRecordView[] = [];
  const policyDir = join(complianceDir, paths.policiesDir);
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
  ): CompliancePolicyRecordView => {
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
  paths: ComplianceFrameworkPaths,
  records: ComplianceRecords,
): ComplianceRoleViews {
  const rolesMd = readText(join(complianceDir, paths.rolesFile));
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
  const roles: ComplianceRoleRecordView[] = parsed.map((role) => {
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
  cells: Record<string, string>;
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
      (cells[0].toLowerCase() === "vendor" || cells[0].toLowerCase() === "counterparty") &&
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
      cells: { ...byHeader, __vendor: vendor },
      pendingFields,
    });
  }
  return rows;
}

function buildSubprocessorViews(
  complianceDir: string,
  paths: ComplianceFrameworkPaths,
  records: ComplianceRecords,
): ComplianceSubprocessorViews {
  if (!paths.subprocessorFile) return { subprocessors: [], pending: null };
  const markdown = readText(join(complianceDir, paths.subprocessorFile));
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
  const subprocessors: ComplianceSubprocessorRecordView[] = rows.map((row) => {
    const stored = records.subprocessors[row.id];
    const baselinePending = row.pendingFields.length > 0;
    return {
      id: row.id,
      vendor: row.cells.__vendor ?? "",
      purpose: row.cells["Service / purpose"] ?? "",
      criticality: row.cells["Criticality"] ?? "",
      owner: row.cells["Owner"] ?? "",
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

function buildBaaViews(
  complianceDir: string,
  paths: ComplianceFrameworkPaths,
  records: ComplianceRecords,
): ComplianceBaaViews {
  if (!paths.baaFile) return { baas: [], pending: null };
  const markdown = readText(join(complianceDir, paths.baaFile));
  if (!markdown) return { baas: [], pending: null };
  const rows = parseVendorTable(markdown);
  if (rows.length === 0) return { baas: [], pending: null };
  const baas: ComplianceBaaRecordView[] = rows.map((row) => {
    const stored = records.baas[row.id];
    const baselineStatus = row.cells["BAA status"] ?? "";
    const baselinePending = PENDING_ROW_PATTERN.test(baselineStatus) || row.pendingFields.length > 0;
    const baselineExecuted = !baselinePending && /executed|signed/i.test(baselineStatus);
    return {
      id: row.id,
      counterparty: row.cells.__vendor ?? "",
      entity_type: row.cells["Type"] ?? "",
      purpose: row.cells["Service / purpose"] ?? "",
      phi_access: row.cells["PHI access"] ?? "",
      owner: row.cells["Owner"] ?? "",
      baseline_status: baselineStatus,
      baseline_pending: baselinePending,
      executed: stored ? stored.executed : baselineExecuted,
      executed_date: stored ? stored.executed_date : "",
      signatory: stored ? stored.signatory : "",
      evidence_link: stored ? stored.evidence_link : "",
      notes: stored ? stored.notes : "",
    };
  });
  const pending = baas.filter((row) => row.baseline_pending && !row.executed).length;
  return { baas, pending };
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

function privacyRecordFor(
  records: ComplianceRecords,
  key: CompliancePrivacyNoticeRecordKey,
): PrivacyNoticeRecord {
  return key === "hipaa_privacy_notice" ? records.hipaa_privacy_notice : records.privacy_notice;
}

function buildPrivacyNoticeView(
  complianceDir: string,
  paths: ComplianceFrameworkPaths,
  records: ComplianceRecords,
  recordKey: CompliancePrivacyNoticeRecordKey,
): { view: CompliancePrivacyNoticeRecordView; checklistExists: boolean; totalItems: number } {
  const markdown = readText(join(complianceDir, paths.privacyNoticeFile));
  const items = parsePrivacyChecklist(markdown);
  const stored = privacyRecordFor(records, recordKey);
  const checklist: CompliancePrivacyChecklistItemView[] = items.map((item) => ({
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

type LiveCheckInput = {
  env: NodeJS.ProcessEnv;
  users: PortalUserSummary[];
  settings: EffectivePlatformSettings;
};

type LiveCheckComputation = {
  activeAdmins: number;
  adminsWithSecondFactor: number;
  requireMfaForAdmins: boolean;
  mfaReady: boolean;
  alertConfigured: boolean;
  alertMinSeverity: SecurityEventSeverity;
  encryptionOk: boolean;
  encryptionDetail: string;
  backupDir: string;
  backupEnabled: boolean;
  backupCount: number;
  backupArchives: ReturnType<typeof listBackups>;
  backupsReady: boolean;
  liveChecks: ComplianceLiveCheck[];
};

function computeLiveChecks(input: LiveCheckInput): LiveCheckComputation {
  const { env, users, settings } = input;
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
  const backupEnabled = settings.backup_enabled && Boolean(backupDir);
  const backupsReady = backupEnabled && backupCount > 0;

  const liveChecks: ComplianceLiveCheck[] = [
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

  return {
    activeAdmins: activeAdmins.length,
    adminsWithSecondFactor,
    requireMfaForAdmins,
    mfaReady,
    alertConfigured,
    alertMinSeverity,
    encryptionOk,
    encryptionDetail,
    backupDir,
    backupEnabled,
    backupCount,
    backupArchives,
    backupsReady,
    liveChecks,
  };
}

/** Builds a framework's complete readiness view from artifacts, env, and records. */
export function buildComplianceReadiness(
  framework: ComplianceFrameworkDefinition,
  options: ComplianceReadinessOptions = {},
): ComplianceReadiness {
  const env = options.env ?? process.env;
  const complianceDir = options.complianceDir ?? DEFAULT_COMPLIANCE_DIR;
  const users = options.users ?? [];
  const now = options.now ?? new Date();
  const records: ComplianceRecords = options.records ?? emptyComplianceRecords();

  const artifacts: ComplianceArtifacts = {
    controls: null,
    criteria: null,
    policies: null,
    policies_approved: null,
    policies_pending: null,
    roles_unassigned: null,
    subprocessors_pending: null,
    baas_pending: null,
  };
  readControlsSummary(complianceDir, framework.paths, artifacts);

  const policyViews = buildPolicyViews(complianceDir, framework.paths, records);
  artifacts.policies_pending = policyViews.pending;
  artifacts.policies_approved = policyViews.approved;

  const roleViews = buildRoleViews(complianceDir, framework.paths, records);
  artifacts.roles_unassigned = roleViews.unassigned;

  const subprocessorViews = buildSubprocessorViews(complianceDir, framework.paths, records);
  artifacts.subprocessors_pending = subprocessorViews.pending;

  const baaViews = buildBaaViews(complianceDir, framework.paths, records);
  artifacts.baas_pending = baaViews.pending;

  const privacyViews = buildPrivacyNoticeView(
    complianceDir,
    framework.paths,
    records,
    framework.privacyNoticeRecordKey,
  );
  const privacyNoticeExists = existsSync(join(complianceDir, framework.paths.privacyNoticeFile));
  const breachProcedureExists = Boolean(
    framework.paths.breachProcedureFile &&
      existsSync(join(complianceDir, framework.paths.breachProcedureFile)),
  );

  const settings: EffectivePlatformSettings = options.settings ?? {
    admin_mfa_required: truthy(env.TEAMS_REQUIRE_MFA_FOR_ADMINS),
    security_alert_webhook: String(env.TEAMS_SECURITY_ALERT_WEBHOOK ?? "").trim(),
    security_alert_min_severity: resolveSecurityAlertMinSeverity(env),
    backup_enabled: Boolean(String(env.TEAMS_BACKUP_DIR ?? "").trim()),
    backup_directory: String(env.TEAMS_BACKUP_DIR ?? "").trim(),
    backup_interval_hours: 24,
    backup_keep: 14,
  };

  const live = computeLiveChecks({ env, users, settings });
  const securityEventRetentionDays = resolveSecurityEventRetentionDays(env);
  const latestBackup = live.backupArchives[0] ?? null;
  const liveChecks = [...live.liveChecks];

  const taskRecord = (id: string): ComplianceTaskRecord | null => records.tasks[id] ?? null;
  const taskStatus = (id: string, fallback: ComplianceStepStatus): ComplianceStepStatus =>
    taskRecord(id)?.status ?? fallback;

  const context: ComplianceFrameworkContext = {
    framework,
    env,
    now,
    complianceDir,
    paths: framework.paths,
    users,
    records,
    settings,
    activeAdmins: live.activeAdmins,
    adminsWithSecondFactor: live.adminsWithSecondFactor,
    requireMfaForAdmins: live.requireMfaForAdmins,
    mfaReady: live.mfaReady,
    alertConfigured: live.alertConfigured,
    alertMinSeverity: live.alertMinSeverity,
    encryptionOk: live.encryptionOk,
    encryptionDetail: live.encryptionDetail,
    backupDir: live.backupDir,
    backupEnabled: live.backupEnabled,
    backupCount: live.backupCount,
    backupsReady: live.backupsReady,
    securityEventRetentionDays,
    policyViews,
    roleViews,
    subprocessorViews,
    privacyViews,
    privacyNoticeExists,
    baaViews,
    breachProcedureExists,
    riskAccepted: records.risk_acceptance.accepted,
    artifacts,
    liveChecks,
    liveCheck: (id: string) => liveChecks.find((check) => check.id === id),
    taskRecord,
    taskStatus,
  };

  if (framework.buildExtraLiveChecks) {
    liveChecks.push(...framework.buildExtraLiveChecks(context));
  }

  const sections: ComplianceSection[] = framework.buildSections(context);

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
    framework: framework.id,
    label: framework.label,
    page_path: framework.pagePath,
    api_base: framework.apiBase,
    generated_at: now.toISOString(),
    status: framework.status,
    status_label: framework.status_label,
    summary: framework.summary,
    disclaimer: framework.disclaimer,
    progress: { done, in_progress: inProgress, todo, total, percent },
    live_checks: liveChecks,
    sections,
    settings: {
      ...settings,
      backup_default_directory: options.defaultBackupDirectory ?? settings.backup_directory,
      backup_count: live.backupCount,
      backup_last_archive_at: latestBackup ? latestBackup.modified_at : null,
      admins_total: live.activeAdmins,
      admins_with_second_factor: live.adminsWithSecondFactor,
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
      baas: baaViews.baas,
      tasks: { ...records.tasks },
    },
    artifacts,
  };
}

/** Shared helper: policy-set status for approval steps. */
export function policyApprovalStatus(policyViews: CompliancePolicyViews): ComplianceStepStatus {
  const total =
    policyViews.pending !== null && policyViews.approved !== null
      ? policyViews.pending + policyViews.approved
      : null;
  if (total !== null && total > 0 && policyViews.pending === 0) return "done";
  if (policyViews.approved !== null && policyViews.approved > 0) return "in_progress";
  return "todo";
}

/** Shared helper: role-assignment status. */
export function roleAssignmentStatus(roleViews: ComplianceRoleViews): ComplianceStepStatus {
  const unassigned = roleViews.unassigned;
  if (unassigned === 0) return "done";
  if (unassigned === null) return "todo";
  const some = roleViews.roles.some((role) => role.assigned_to.trim());
  return some ? "in_progress" : "todo";
}
