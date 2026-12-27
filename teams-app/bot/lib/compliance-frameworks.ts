import {
  DEFAULT_COMPLIANCE_DIR,
  buildComplianceReadiness,
  readFrameworkPolicyDocument,
  type ComplianceFrameworkDefinition,
  type ComplianceFrameworkId,
  type CompliancePolicyDocument,
  type ComplianceReadiness,
  type ComplianceReadinessOptions,
} from "./compliance-readiness.js";
import { HIPAA_FRAMEWORK, buildHipaaReadiness, readHipaaPolicyDocument } from "./hipaa-readiness.js";
import { SOC2_FRAMEWORK, buildSoc2Readiness, readSoc2PolicyDocument } from "./soc2-readiness.js";

/** Registry of compliance readiness frameworks exposed by the Super Admin UI. */
export const COMPLIANCE_FRAMEWORK_IDS: ComplianceFrameworkId[] = ["soc2", "hipaa"];

const FRAMEWORKS: Record<ComplianceFrameworkId, ComplianceFrameworkDefinition> = {
  soc2: SOC2_FRAMEWORK,
  hipaa: HIPAA_FRAMEWORK,
};

export function resolveComplianceFrameworkId(raw: unknown): ComplianceFrameworkId | null {
  const id = String(raw ?? "").trim().toLowerCase();
  if (!id) return null;
  return (COMPLIANCE_FRAMEWORK_IDS as string[]).includes(id)
    ? (id as ComplianceFrameworkId)
    : null;
}

export function getComplianceFramework(raw: unknown): ComplianceFrameworkDefinition | null {
  const id = resolveComplianceFrameworkId(raw);
  return id ? FRAMEWORKS[id] : null;
}

export function buildFrameworkReadiness(
  frameworkId: ComplianceFrameworkId,
  options: ComplianceReadinessOptions = {},
): ComplianceReadiness {
  if (frameworkId === "soc2") return buildSoc2Readiness(options);
  return buildHipaaReadiness(options);
}

export function readFrameworkCompliancePolicy(
  frameworkId: ComplianceFrameworkId,
  policyId: string,
  complianceDir: string = DEFAULT_COMPLIANCE_DIR,
): CompliancePolicyDocument | null {
  return frameworkId === "soc2"
    ? readSoc2PolicyDocument(policyId, complianceDir)
    : readHipaaPolicyDocument(policyId, complianceDir);
}

export function frameworkDefinition(frameworkId: ComplianceFrameworkId): ComplianceFrameworkDefinition {
  return FRAMEWORKS[frameworkId];
}

// Re-exported for routes/tests that want the generic builder directly.
export { buildComplianceReadiness, readFrameworkPolicyDocument };
export type { ComplianceFrameworkId } from "./compliance-readiness.js";
