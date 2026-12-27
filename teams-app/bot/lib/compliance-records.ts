import { existsSync } from "node:fs";
import { join } from "node:path";
import { stateRoot as defaultStateRoot } from "./paths.js";
import { readSecretJson, writeSecretJson } from "./secrets-store.js";

/**
 * UI-managed SOC 2 compliance records.
 *
 * The repository under `<repo>/compliance` stays the versioned baseline for
 * policies, controls, and governance artifacts. Super Admins record the human
 * actions (management policy sign-off, role assignments, risk acceptance,
 * vendor reviews, privacy notice checklist, operational task completions)
 * here from the SOC 2 readiness page. Records are stored encrypted at rest
 * under `<state root>/compliance-records.json`, mode 0600 in a 0700 directory,
 * and override the baseline in readiness calculations without editing files.
 */

export const COMPLIANCE_RECORDS_VERSION = 1;

const MAX_ID_LENGTH = 80;
const MAX_SHORT_TEXT = 200;
const MAX_LINK_TEXT = 2048;
const MAX_NOTES_TEXT = 4000;
const MAX_ENTRIES_PER_SECTION = 500;
const ID_PATTERN = /^[a-z0-9][a-z0-9-]*$/;
const CHECKLIST_KEY_PATTERN = /^[0-9]{1,4}$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

export type ComplianceTaskStatus = "todo" | "in_progress" | "done";

export const COMPLIANCE_TASK_STATUSES: ComplianceTaskStatus[] = [
  "todo",
  "in_progress",
  "done",
];

export type PolicyApprovalRecord = {
  approved: boolean;
  approved_by: string;
  approval_date: string;
  record_link: string;
};

export type RoleAssignmentRecord = {
  assigned_to: string;
  alternate: string;
  approved_by: string;
};

export type RiskAcceptanceRecord = {
  accepted: boolean;
  approved_by: string;
  approval_date: string;
  record_link: string;
  notes: string;
};

export type PrivacyNoticeRecord = {
  checklist: Record<string, boolean>;
  published: boolean;
  published_at: string;
  published_url: string;
  reviewed_by: string;
};

export type SubprocessorReviewRecord = {
  reviewed: boolean;
  reviewed_by: string;
  review_date: string;
  evidence_link: string;
  notes: string;
};

export type BaaReviewRecord = {
  executed: boolean;
  executed_date: string;
  signatory: string;
  evidence_link: string;
  notes: string;
};

export type ComplianceTaskRecord = {
  status: ComplianceTaskStatus;
  completed_by: string;
  completed_at: string;
  evidence_link: string;
  notes: string;
};

export type ComplianceRecords = {
  version: number;
  updated_at: string | null;
  policy_approvals: Record<string, PolicyApprovalRecord>;
  role_assignments: Record<string, RoleAssignmentRecord>;
  risk_acceptance: RiskAcceptanceRecord;
  privacy_notice: PrivacyNoticeRecord;
  hipaa_privacy_notice: PrivacyNoticeRecord;
  subprocessors: Record<string, SubprocessorReviewRecord>;
  baas: Record<string, BaaReviewRecord>;
  tasks: Record<string, ComplianceTaskRecord>;
};

export type ComplianceRecordsPatch = {
  policy_approvals?: Record<string, Partial<PolicyApprovalRecord>>;
  role_assignments?: Record<string, Partial<RoleAssignmentRecord>>;
  risk_acceptance?: Partial<RiskAcceptanceRecord>;
  privacy_notice?: Partial<PrivacyNoticeRecord>;
  hipaa_privacy_notice?: Partial<PrivacyNoticeRecord>;
  subprocessors?: Record<string, Partial<SubprocessorReviewRecord>>;
  baas?: Record<string, Partial<BaaReviewRecord>>;
  tasks?: Record<string, Partial<ComplianceTaskRecord>>;
};

export type ComplianceRecordsSnapshot = {
  records: ComplianceRecords;
  stored: boolean;
  updated_at: string | null;
  path: string;
};

export type ComplianceRecordsUpdateResult = ComplianceRecordsSnapshot & {
  previous: ComplianceRecords;
};

export type ComplianceRecordsStoreOptions = {
  stateRootDir?: string;
  path?: string;
  now?: () => Date;
};

const ALLOWED_PATCH_KEYS = new Set([
  "policy_approvals",
  "role_assignments",
  "risk_acceptance",
  "privacy_notice",
  "hipaa_privacy_notice",
  "subprocessors",
  "baas",
  "tasks",
]);

export function emptyPolicyApproval(): PolicyApprovalRecord {
  return { approved: false, approved_by: "", approval_date: "", record_link: "" };
}

export function emptyRoleAssignment(): RoleAssignmentRecord {
  return { assigned_to: "", alternate: "", approved_by: "" };
}

export function emptyRiskAcceptance(): RiskAcceptanceRecord {
  return { accepted: false, approved_by: "", approval_date: "", record_link: "", notes: "" };
}

export function emptyPrivacyNotice(): PrivacyNoticeRecord {
  return { checklist: {}, published: false, published_at: "", published_url: "", reviewed_by: "" };
}

export function emptySubprocessorReview(): SubprocessorReviewRecord {
  return { reviewed: false, reviewed_by: "", review_date: "", evidence_link: "", notes: "" };
}

export function emptyBaaReview(): BaaReviewRecord {
  return { executed: false, executed_date: "", signatory: "", evidence_link: "", notes: "" };
}

export function emptyTaskRecord(): ComplianceTaskRecord {
  return { status: "todo", completed_by: "", completed_at: "", evidence_link: "", notes: "" };
}

export function emptyComplianceRecords(): ComplianceRecords {
  return {
    version: COMPLIANCE_RECORDS_VERSION,
    updated_at: null,
    policy_approvals: {},
    role_assignments: {},
    risk_acceptance: emptyRiskAcceptance(),
    privacy_notice: emptyPrivacyNotice(),
    hipaa_privacy_notice: emptyPrivacyNotice(),
    subprocessors: {},
    baas: {},
    tasks: {},
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function requireObject(value: unknown, field: string): Record<string, unknown> {
  if (!isPlainObject(value)) throw new Error(`${field} must be a JSON object.`);
  return value;
}

function cleanText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new Error(`${field} must be a string.`);
  const trimmed = value.trim();
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(trimmed)) {
    throw new Error(`${field} contains invalid control characters.`);
  }
  if (trimmed.length > maxLength) {
    throw new Error(`${field} must be at most ${maxLength} characters.`);
  }
  return trimmed;
}

function cleanBoolean(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") throw new Error(`${field} must be a boolean.`);
  return value;
}

function cleanDate(value: unknown, field: string): string {
  const text = cleanText(value, field, 10);
  if (!text) return "";
  if (!DATE_PATTERN.test(text)) {
    throw new Error(`${field} must be a date in YYYY-MM-DD format.`);
  }
  const parsed = new Date(`${text}T00:00:00.000Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== text) {
    throw new Error(`${field} must be a valid date.`);
  }
  return text;
}

function cleanLink(value: unknown, field: string): string {
  const text = cleanText(value, field, MAX_LINK_TEXT);
  if (!text) return "";
  if (/^(?:javascript|data|vbscript):/i.test(text)) {
    throw new Error(`${field} must be an http(s) URL or evidence reference.`);
  }
  if (text.includes("://")) {
    try {
      const parsed = new URL(text);
      if (!parsed.protocol || !/^[a-z][a-z0-9+.-]*:$/i.test(parsed.protocol)) {
        throw new Error("invalid protocol");
      }
    } catch {
      throw new Error(`${field} must be a valid link.`);
    }
  }
  return text;
}

function cleanId(key: string, field: string, pattern: RegExp = ID_PATTERN): string {
  const id = String(key ?? "").trim();
  if (!id || id.length > MAX_ID_LENGTH || !pattern.test(id)) {
    throw new Error(`Invalid ${field} identifier "${key}".`);
  }
  return id;
}

function normalizePolicyApproval(
  base: PolicyApprovalRecord,
  patch: unknown,
  field: string,
): PolicyApprovalRecord {
  const obj = requireObject(patch, field);
  const next = { ...base };
  if ("approved" in obj) next.approved = cleanBoolean(obj.approved, `${field}.approved`);
  if ("approved_by" in obj) {
    next.approved_by = cleanText(obj.approved_by, `${field}.approved_by`, MAX_SHORT_TEXT);
  }
  if ("approval_date" in obj) {
    next.approval_date = cleanDate(obj.approval_date, `${field}.approval_date`);
  }
  if ("record_link" in obj) {
    next.record_link = cleanLink(obj.record_link, `${field}.record_link`);
  }
  if (next.approved) {
    if (!next.approved_by) {
      throw new Error(`${field}.approved_by is required when a policy is approved.`);
    }
    if (!next.approval_date) {
      throw new Error(`${field}.approval_date is required when a policy is approved.`);
    }
  }
  return next;
}

function normalizeRoleAssignment(
  base: RoleAssignmentRecord,
  patch: unknown,
  field: string,
): RoleAssignmentRecord {
  const obj = requireObject(patch, field);
  const next = { ...base };
  if ("assigned_to" in obj) {
    next.assigned_to = cleanText(obj.assigned_to, `${field}.assigned_to`, MAX_SHORT_TEXT);
  }
  if ("alternate" in obj) {
    next.alternate = cleanText(obj.alternate, `${field}.alternate`, MAX_SHORT_TEXT);
  }
  if ("approved_by" in obj) {
    next.approved_by = cleanText(obj.approved_by, `${field}.approved_by`, MAX_SHORT_TEXT);
  }
  return next;
}

function normalizeRiskAcceptance(
  base: RiskAcceptanceRecord,
  patch: unknown,
  field: string,
): RiskAcceptanceRecord {
  const obj = requireObject(patch, field);
  const next = { ...base };
  if ("accepted" in obj) next.accepted = cleanBoolean(obj.accepted, `${field}.accepted`);
  if ("approved_by" in obj) {
    next.approved_by = cleanText(obj.approved_by, `${field}.approved_by`, MAX_SHORT_TEXT);
  }
  if ("approval_date" in obj) {
    next.approval_date = cleanDate(obj.approval_date, `${field}.approval_date`);
  }
  if ("record_link" in obj) {
    next.record_link = cleanLink(obj.record_link, `${field}.record_link`);
  }
  if ("notes" in obj) next.notes = cleanText(obj.notes, `${field}.notes`, MAX_NOTES_TEXT);
  if (next.accepted) {
    if (!next.approved_by) {
      throw new Error(`${field}.approved_by is required when the risk register is accepted.`);
    }
    if (!next.approval_date) {
      throw new Error(`${field}.approval_date is required when the risk register is accepted.`);
    }
  }
  return next;
}

function normalizePrivacyNotice(
  base: PrivacyNoticeRecord,
  patch: unknown,
  field: string,
): PrivacyNoticeRecord {
  const obj = requireObject(patch, field);
  const next: PrivacyNoticeRecord = { ...base, checklist: { ...base.checklist } };
  if ("checklist" in obj) {
    const checklist = requireObject(obj.checklist, `${field}.checklist`);
    if (Object.keys(checklist).length > MAX_ENTRIES_PER_SECTION) {
      throw new Error(`${field}.checklist has too many entries.`);
    }
    for (const [key, value] of Object.entries(checklist)) {
      const id = cleanId(key, `${field}.checklist`, CHECKLIST_KEY_PATTERN);
      next.checklist[id] = cleanBoolean(value, `${field}.checklist.${id}`);
    }
  }
  if ("published" in obj) next.published = cleanBoolean(obj.published, `${field}.published`);
  if ("published_at" in obj) {
    next.published_at = cleanDate(obj.published_at, `${field}.published_at`);
  }
  if ("published_url" in obj) {
    next.published_url = cleanLink(obj.published_url, `${field}.published_url`);
  }
  if ("reviewed_by" in obj) {
    next.reviewed_by = cleanText(obj.reviewed_by, `${field}.reviewed_by`, MAX_SHORT_TEXT);
  }
  if (next.published && !next.published_at) {
    throw new Error(`${field}.published_at is required when the privacy notice is published.`);
  }
  return next;
}

function normalizeSubprocessorReview(
  base: SubprocessorReviewRecord,
  patch: unknown,
  field: string,
): SubprocessorReviewRecord {
  const obj = requireObject(patch, field);
  const next = { ...base };
  if ("reviewed" in obj) next.reviewed = cleanBoolean(obj.reviewed, `${field}.reviewed`);
  if ("reviewed_by" in obj) {
    next.reviewed_by = cleanText(obj.reviewed_by, `${field}.reviewed_by`, MAX_SHORT_TEXT);
  }
  if ("review_date" in obj) next.review_date = cleanDate(obj.review_date, `${field}.review_date`);
  if ("evidence_link" in obj) {
    next.evidence_link = cleanLink(obj.evidence_link, `${field}.evidence_link`);
  }
  if ("notes" in obj) next.notes = cleanText(obj.notes, `${field}.notes`, MAX_NOTES_TEXT);
  if (next.reviewed) {
    if (!next.reviewed_by) {
      throw new Error(`${field}.reviewed_by is required when a vendor review is complete.`);
    }
    if (!next.review_date) {
      throw new Error(`${field}.review_date is required when a vendor review is complete.`);
    }
  }
  return next;
}

function normalizeBaaReview(
  base: BaaReviewRecord,
  patch: unknown,
  field: string,
): BaaReviewRecord {
  const obj = requireObject(patch, field);
  const next = { ...base };
  if ("executed" in obj) next.executed = cleanBoolean(obj.executed, `${field}.executed`);
  if ("executed_date" in obj) {
    next.executed_date = cleanDate(obj.executed_date, `${field}.executed_date`);
  }
  if ("signatory" in obj) {
    next.signatory = cleanText(obj.signatory, `${field}.signatory`, MAX_SHORT_TEXT);
  }
  if ("evidence_link" in obj) {
    next.evidence_link = cleanLink(obj.evidence_link, `${field}.evidence_link`);
  }
  if ("notes" in obj) next.notes = cleanText(obj.notes, `${field}.notes`, MAX_NOTES_TEXT);
  if (next.executed) {
    if (!next.signatory) {
      throw new Error(`${field}.signatory is required when a BAA is marked executed.`);
    }
    if (!next.executed_date) {
      throw new Error(`${field}.executed_date is required when a BAA is marked executed.`);
    }
  }
  return next;
}

function normalizeTaskRecord(
  base: ComplianceTaskRecord,
  patch: unknown,
  field: string,
): ComplianceTaskRecord {
  const obj = requireObject(patch, field);
  const next = { ...base };
  if ("status" in obj) {
    const status = String(obj.status ?? "").trim();
    if (!(COMPLIANCE_TASK_STATUSES as string[]).includes(status)) {
      throw new Error(`${field}.status must be one of todo, in_progress, done.`);
    }
    next.status = status as ComplianceTaskStatus;
  }
  if ("completed_by" in obj) {
    next.completed_by = cleanText(obj.completed_by, `${field}.completed_by`, MAX_SHORT_TEXT);
  }
  if ("completed_at" in obj) {
    next.completed_at = cleanDate(obj.completed_at, `${field}.completed_at`);
  }
  if ("evidence_link" in obj) {
    next.evidence_link = cleanLink(obj.evidence_link, `${field}.evidence_link`);
  }
  if ("notes" in obj) next.notes = cleanText(obj.notes, `${field}.notes`, MAX_NOTES_TEXT);
  if (next.status === "done" && !next.completed_at) {
    throw new Error(`${field}.completed_at is required when the task is marked done.`);
  }
  return next;
}

function applyEntityMap<T>(
  current: Record<string, T>,
  patch: unknown,
  field: string,
  empty: () => T,
  normalize: (base: T, patch: unknown, field: string) => T,
): Record<string, T> {
  const obj = requireObject(patch, field);
  const next: Record<string, T> = { ...current };
  const keys = Object.keys(obj);
  if (keys.length > MAX_ENTRIES_PER_SECTION) {
    throw new Error(`${field} has too many entries.`);
  }
  for (const key of keys) {
    const id = cleanId(key, field);
    next[id] = normalize(current[id] ?? empty(), obj[key], `${field}.${id}`);
  }
  return next;
}

/** Validate a partial records update and merge it over the current records. */
export function normalizeComplianceRecordsPatch(
  base: ComplianceRecords,
  patch: unknown,
): ComplianceRecords {
  const obj = requireObject(patch, "Compliance records patch");
  for (const key of Object.keys(obj)) {
    if (!ALLOWED_PATCH_KEYS.has(key)) {
      throw new Error(`Unknown compliance records section "${key}".`);
    }
  }
  const next: ComplianceRecords = {
    ...base,
    policy_approvals: { ...base.policy_approvals },
    role_assignments: { ...base.role_assignments },
    risk_acceptance: { ...base.risk_acceptance },
    privacy_notice: { ...base.privacy_notice, checklist: { ...base.privacy_notice.checklist } },
    hipaa_privacy_notice: {
      ...base.hipaa_privacy_notice,
      checklist: { ...base.hipaa_privacy_notice.checklist },
    },
    subprocessors: { ...base.subprocessors },
    baas: { ...base.baas },
    tasks: { ...base.tasks },
  };

  if ("policy_approvals" in obj) {
    next.policy_approvals = applyEntityMap(
      base.policy_approvals,
      obj.policy_approvals,
      "policy_approvals",
      emptyPolicyApproval,
      normalizePolicyApproval,
    );
  }
  if ("role_assignments" in obj) {
    next.role_assignments = applyEntityMap(
      base.role_assignments,
      obj.role_assignments,
      "role_assignments",
      emptyRoleAssignment,
      normalizeRoleAssignment,
    );
  }
  if ("risk_acceptance" in obj) {
    next.risk_acceptance = normalizeRiskAcceptance(
      base.risk_acceptance,
      obj.risk_acceptance,
      "risk_acceptance",
    );
  }
  if ("privacy_notice" in obj) {
    next.privacy_notice = normalizePrivacyNotice(
      base.privacy_notice,
      obj.privacy_notice,
      "privacy_notice",
    );
  }
  if ("hipaa_privacy_notice" in obj) {
    next.hipaa_privacy_notice = normalizePrivacyNotice(
      base.hipaa_privacy_notice,
      obj.hipaa_privacy_notice,
      "hipaa_privacy_notice",
    );
  }
  if ("subprocessors" in obj) {
    next.subprocessors = applyEntityMap(
      base.subprocessors,
      obj.subprocessors,
      "subprocessors",
      emptySubprocessorReview,
      normalizeSubprocessorReview,
    );
  }
  if ("baas" in obj) {
    next.baas = applyEntityMap(
      base.baas,
      obj.baas,
      "baas",
      emptyBaaReview,
      normalizeBaaReview,
    );
  }
  if ("tasks" in obj) {
    next.tasks = applyEntityMap(
      base.tasks,
      obj.tasks,
      "tasks",
      emptyTaskRecord,
      normalizeTaskRecord,
    );
  }
  return next;
}

function sanitizeStoredRecords(raw: Record<string, unknown>): ComplianceRecords {
  const base = emptyComplianceRecords();
  const sanitizeMap = <T>(
    source: unknown,
    field: string,
    empty: () => T,
    normalize: (base: T, patch: unknown, field: string) => T,
  ): Record<string, T> => {
    const out: Record<string, T> = {};
    if (!isPlainObject(source)) return out;
    for (const [key, value] of Object.entries(source).slice(0, MAX_ENTRIES_PER_SECTION)) {
      try {
        const id = cleanId(key, field);
        out[id] = normalize(empty(), value, `${field}.${id}`);
      } catch {
        // Ignore invalid stored entries; the UI can re-record them.
      }
    }
    return out;
  };

  const records: ComplianceRecords = {
    version: COMPLIANCE_RECORDS_VERSION,
    updated_at: typeof raw.updated_at === "string" ? raw.updated_at : null,
    policy_approvals: sanitizeMap(
      raw.policy_approvals,
      "policy_approvals",
      emptyPolicyApproval,
      normalizePolicyApproval,
    ),
    role_assignments: sanitizeMap(
      raw.role_assignments,
      "role_assignments",
      emptyRoleAssignment,
      normalizeRoleAssignment,
    ),
    risk_acceptance: base.risk_acceptance,
    privacy_notice: base.privacy_notice,
    hipaa_privacy_notice: base.hipaa_privacy_notice,
    subprocessors: sanitizeMap(
      raw.subprocessors,
      "subprocessors",
      emptySubprocessorReview,
      normalizeSubprocessorReview,
    ),
    baas: sanitizeMap(raw.baas, "baas", emptyBaaReview, normalizeBaaReview),
    tasks: sanitizeMap(raw.tasks, "tasks", emptyTaskRecord, normalizeTaskRecord),
  };

  if (raw.risk_acceptance !== undefined) {
    try {
      records.risk_acceptance = normalizeRiskAcceptance(
        emptyRiskAcceptance(),
        raw.risk_acceptance,
        "risk_acceptance",
      );
    } catch {
      // Keep empty default.
    }
  }
  if (raw.privacy_notice !== undefined) {
    try {
      records.privacy_notice = normalizePrivacyNotice(
        emptyPrivacyNotice(),
        raw.privacy_notice,
        "privacy_notice",
      );
    } catch {
      // Keep empty default.
    }
  }
  if (raw.hipaa_privacy_notice !== undefined) {
    try {
      records.hipaa_privacy_notice = normalizePrivacyNotice(
        emptyPrivacyNotice(),
        raw.hipaa_privacy_notice,
        "hipaa_privacy_notice",
      );
    } catch {
      // Keep empty default.
    }
  }
  return records;
}

export function defaultComplianceRecordsPath(stateRootDir: string = defaultStateRoot): string {
  return join(stateRootDir, "compliance-records.json");
}

export class ComplianceRecordsStore {
  private readonly opts: ComplianceRecordsStoreOptions;

  constructor(opts: ComplianceRecordsStoreOptions = {}) {
    this.opts = opts;
  }

  private stateRootDir(): string {
    return this.opts.stateRootDir ?? defaultStateRoot;
  }

  get path(): string {
    return this.opts.path ?? defaultComplianceRecordsPath(this.stateRootDir());
  }

  load(): ComplianceRecordsSnapshot {
    const path = this.path;
    if (!existsSync(path)) {
      return {
        records: emptyComplianceRecords(),
        stored: false,
        updated_at: null,
        path,
      };
    }
    const raw = readSecretJson<Record<string, unknown>>(path);
    const records = sanitizeStoredRecords(raw);
    return {
      records,
      stored: true,
      updated_at: typeof raw.updated_at === "string" ? raw.updated_at : null,
      path,
    };
  }

  update(patch: unknown): ComplianceRecordsUpdateResult {
    const current = this.load();
    const nextRecords = normalizeComplianceRecordsPatch(current.records, patch);
    const now = (this.opts.now ?? (() => new Date()))().toISOString();
    const stored: ComplianceRecords = {
      ...nextRecords,
      version: COMPLIANCE_RECORDS_VERSION,
      updated_at: now,
    };
    writeSecretJson(this.path, stored as unknown as Record<string, unknown>);
    return {
      ...current,
      previous: current.records,
      records: stored,
      stored: true,
      updated_at: now,
    };
  }
}

export function loadComplianceRecords(
  opts: ComplianceRecordsStoreOptions = {},
): ComplianceRecordsSnapshot {
  return new ComplianceRecordsStore(opts).load();
}
