import type { CredentialPattern, WorkflowStepTypeDef } from "./app-plugin.js";

export const PLATFORM_SECRET_KEYS = [
  "CURSOR_API_KEY",
  "OPENAI_API_KEY",
  "ANTHROPIC_API_KEY",
  "DEEPSEEK_API_KEY",
  "OPENCODE_API_KEY",
  "LOCAL_API_KEY",
  "WEBHOOK_SECRET",
] as const;

const CORE_WORKFLOW_STEP_TYPES = [
  "set_value",
  "approval.request",
  "http.request",
  "workflow.exit",
  "workflow.foreach",
  "workflow.end_foreach",
  "team.activity_digest",
  "team.member_roster",
  "team.usage_report",
  "team.execution_lookup",
  "team.schedule_health",
  "chat.message",
  "ai.run",
] as const;

export type CatalogAppMetadataSource = {
  secretKeys?: string[];
  publicSecretKeys?: string[];
  credentialPatterns?: CredentialPattern[];
  credentialFiles?: string[];
  workflowSteps?: WorkflowStepTypeDef[];
};

type CatalogAppMetadata = {
  secretKeys: Set<string>;
  publicSecretKeys: Set<string>;
  credentialPatterns: CredentialPattern[];
  credentialFiles: Set<string>;
  workflowStepTypes: Set<string>;
};

const metadata: CatalogAppMetadata = {
  secretKeys: new Set(),
  publicSecretKeys: new Set(),
  credentialPatterns: [],
  credentialFiles: new Set(),
  workflowStepTypes: new Set(),
};

/**
 * Refresh the synchronous metadata snapshot from the loaded app plugins.
 * Called by app-registry after loading or reloading catalog plugins so
 * sync-only consumers (secret status, redaction, workflow validation) never
 * need to parse plugin source files.
 */
export function setCatalogAppMetadata(plugins: CatalogAppMetadataSource[]): void {
  const secretKeys = new Set<string>();
  const publicSecretKeys = new Set<string>();
  const credentialFiles = new Set<string>();
  const credentialPatterns: CredentialPattern[] = [];
  const workflowStepTypes = new Set<string>();
  for (const plugin of plugins) {
    for (const key of plugin.secretKeys || []) secretKeys.add(key);
    for (const key of plugin.publicSecretKeys || []) publicSecretKeys.add(key);
    for (const file of plugin.credentialFiles || []) {
      const base = String(file || "").trim().toLowerCase();
      if (base) credentialFiles.add(base);
    }
    for (const pattern of plugin.credentialPatterns || []) {
      if (pattern && pattern.label && pattern.re instanceof RegExp) {
        credentialPatterns.push(pattern);
      }
    }
    for (const def of plugin.workflowSteps || []) workflowStepTypes.add(def.type);
  }
  metadata.secretKeys = secretKeys;
  metadata.publicSecretKeys = publicSecretKeys;
  metadata.credentialPatterns = credentialPatterns;
  metadata.credentialFiles = credentialFiles;
  metadata.workflowStepTypes = workflowStepTypes;
}

export function listCatalogPluginCredentialPatterns(): CredentialPattern[] {
  return [...metadata.credentialPatterns];
}

export function listCatalogPluginCredentialFiles(): string[] {
  return [...metadata.credentialFiles];
}

export function listCatalogPluginSecretMeta(): {
  secretKeys: string[];
  publicSecretKeys: string[];
} {
  return {
    secretKeys: [...metadata.secretKeys],
    publicSecretKeys: [...metadata.publicSecretKeys],
  };
}

export function listCatalogWorkflowStepTypes(): Set<string> {
  return new Set<string>([...CORE_WORKFLOW_STEP_TYPES, ...metadata.workflowStepTypes]);
}

export function isKnownWorkflowStepType(type: string): boolean {
  return listCatalogWorkflowStepTypes().has(type);
}

export function resetCatalogAppMetadata(): void {
  metadata.secretKeys = new Set();
  metadata.publicSecretKeys = new Set();
  metadata.credentialPatterns = [];
  metadata.credentialFiles = new Set();
  metadata.workflowStepTypes = new Set();
}
