import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { getCatalogWorkflow, listCatalogMemberTemplates } from "./catalog.js";
import {
  ensureAllTeamsInstalledPackageLists,
  isMemberDisabled,
  isMemberInstalled,
  isWorkflowDisabled,
  isWorkflowInstalled,
  listDisabledMembers,
  listDisabledWorkflows,
  listInstalledMembers,
  listInstalledWorkflows,
  setInstalledMembers,
  setInstalledWorkflows,
  teamHasInstalledMember,
  teamHasInstalledWorkflow,
  updateOrganization,
} from "./team-settings.js";
import {
  getMarketplaceMember,
  getMarketplaceWorkflow,
  listMarketplaceMembers,
  listMarketplaceWorkflows,
  packMarketplaceMember,
  packMarketplaceWorkflow,
} from "./marketplace-store.js";
import { catalogMembersRoot, catalogWorkflowsRoot } from "./paths.js";
import { readZip } from "./zip-archive.js";

export type MarketplaceCatalogItem = {
  id: string;
  name: string;
  description: string;
  version: string;
  package: string;
  kind: "member" | "workflow";
  installed: boolean;
  enabled: boolean;
  apps?: string[];
  skills?: string[];
};

export type MarketplacePackageStateResult = {
  id: string;
  installed: boolean;
  enabled: boolean;
};

export type UninstallPackageResult = {
  id: string;
  deleted: true;
};

export type InstallCatalogAssetResult = {
  id: string;
  action: "installed" | "updated";
  version: string;
  path: string;
};

function extractZip(zip: Buffer, destRoot: string, id: string): void {
  const entries = readZip(zip);
  const staging = join(destRoot, `.install-${id}-${Date.now()}`);
  try {
    for (const [name, data] of Object.entries(entries)) {
      const target = join(staging, name);
      if (!target.startsWith(staging)) throw new Error(`Invalid zip entry "${name}".`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
    const staged = join(staging, id);
    if (!existsSync(staged)) throw new Error(`Zip is missing ${id}/.`);
    const dest = join(destRoot, id);
    if (existsSync(dest)) rmSync(dest, { recursive: true, force: true });
    cpSync(staged, dest, { recursive: true });
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

function catalogHasMember(id: string): boolean {
  return existsSync(join(catalogMembersRoot, id, "member.yaml"));
}

function catalogHasWorkflow(id: string): boolean {
  return existsSync(join(catalogWorkflowsRoot, id, "workflow.yaml"));
}

export function listMarketplaceCatalogMembers(): MarketplaceCatalogItem[] {
  const byId = new Map<string, MarketplaceCatalogItem>();
  for (const member of listCatalogMemberTemplates()) {
    if (!isMemberInstalled(member.id)) continue;
    byId.set(member.id, {
      id: member.id,
      name: member.name,
      description: member.description,
      version: "1.0.0",
      package: `${member.id}.zip`,
      kind: "member",
      installed: true,
      enabled: !isMemberDisabled(member.id),
      apps: member.apps,
      skills: member.skills,
    });
  }
  for (const member of listMarketplaceMembers()) {
    const installed = isMemberInstalled(member.id) && catalogHasMember(member.id);
    byId.set(member.id, {
      ...member,
      installed,
      enabled: installed && !isMemberDisabled(member.id),
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function listMarketplaceCatalogWorkflows(): MarketplaceCatalogItem[] {
  const byId = new Map<string, MarketplaceCatalogItem>();
  for (const workflow of listMarketplaceWorkflows()) {
    const installed = isWorkflowInstalled(workflow.id) && Boolean(getCatalogWorkflow(workflow.id));
    byId.set(workflow.id, {
      ...workflow,
      installed,
      enabled: installed && !isWorkflowDisabled(workflow.id),
    });
  }
  return [...byId.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function installMarketplaceMember(id: string, options: { update?: boolean } = {}): InstallCatalogAssetResult {
  ensureAllTeamsInstalledPackageLists();
  const asset = getMarketplaceMember(id);
  if (!asset) throw new Error(`Unknown marketplace member "${id}".`);
  const alreadyOnTeam = isMemberInstalled(id);
  if (alreadyOnTeam && !options.update) {
    throw new Error(`Member "${id}" is already installed. Update it to replace the template.`);
  }
  const catalogAlready = catalogHasMember(id);
  if (!catalogAlready || options.update) {
    mkdirSync(catalogMembersRoot, { recursive: true });
    extractZip(packMarketplaceMember(id), catalogMembersRoot, id);
  }
  const installed = new Set(listInstalledMembers());
  installed.add(id);
  setInstalledMembers([...installed]);
  enableMarketplaceMember(id);
  return {
    id,
    action: alreadyOnTeam || catalogAlready ? (alreadyOnTeam ? "updated" : "installed") : "installed",
    version: asset.version,
    path: `members/${id}/`,
  };
}

function requireInstalledMember(id: string): void {
  if (!isMemberInstalled(id) || !catalogHasMember(id)) {
    throw new Error(`Member "${id}" is not installed.`);
  }
}

export function enableMarketplaceMember(id: string): MarketplacePackageStateResult {
  requireInstalledMember(id);
  updateOrganization({
    settings: { disabled_members: listDisabledMembers().filter((memberId) => memberId !== id) },
  });
  return { id, installed: true, enabled: true };
}

export function disableMarketplaceMember(id: string): MarketplacePackageStateResult {
  requireInstalledMember(id);
  const disabled = new Set(listDisabledMembers());
  disabled.add(id);
  updateOrganization({ settings: { disabled_members: [...disabled] } });
  return { id, installed: true, enabled: false };
}

export function uninstallMarketplaceMember(id: string): UninstallPackageResult {
  requireInstalledMember(id);
  enableMarketplaceMember(id);
  setInstalledMembers(listInstalledMembers().filter((memberId) => memberId !== id));
  if (!teamHasInstalledMember(id)) {
    rmSync(join(catalogMembersRoot, id), { recursive: true, force: true });
  }
  return { id, deleted: true };
}

export function installMarketplaceWorkflow(id: string, options: { update?: boolean } = {}): InstallCatalogAssetResult {
  ensureAllTeamsInstalledPackageLists();
  const asset = getMarketplaceWorkflow(id);
  if (!asset) throw new Error(`Unknown marketplace workflow "${id}".`);
  const alreadyOnTeam = isWorkflowInstalled(id);
  if (alreadyOnTeam && !options.update) {
    throw new Error(`Workflow "${id}" is already installed. Update it to replace the template.`);
  }
  const catalogAlready = catalogHasWorkflow(id);
  if (!catalogAlready || options.update) {
    mkdirSync(catalogWorkflowsRoot, { recursive: true });
    extractZip(packMarketplaceWorkflow(id), catalogWorkflowsRoot, id);
  }
  const installed = new Set(listInstalledWorkflows());
  installed.add(id);
  setInstalledWorkflows([...installed]);
  enableMarketplaceWorkflow(id);
  return {
    id,
    action: alreadyOnTeam ? "updated" : "installed",
    version: asset.version,
    path: `workflows/${id}/`,
  };
}

function requireInstalledWorkflow(id: string): void {
  if (!isWorkflowInstalled(id) || !catalogHasWorkflow(id)) {
    throw new Error(`Workflow "${id}" is not installed.`);
  }
}

export function enableMarketplaceWorkflow(id: string): MarketplacePackageStateResult {
  requireInstalledWorkflow(id);
  updateOrganization({
    settings: { disabled_workflows: listDisabledWorkflows().filter((workflowId) => workflowId !== id) },
  });
  return { id, installed: true, enabled: true };
}

export function disableMarketplaceWorkflow(id: string): MarketplacePackageStateResult {
  requireInstalledWorkflow(id);
  const disabled = new Set(listDisabledWorkflows());
  disabled.add(id);
  updateOrganization({ settings: { disabled_workflows: [...disabled] } });
  return { id, installed: true, enabled: false };
}

export function uninstallMarketplaceWorkflow(id: string): UninstallPackageResult {
  requireInstalledWorkflow(id);
  enableMarketplaceWorkflow(id);
  setInstalledWorkflows(listInstalledWorkflows().filter((workflowId) => workflowId !== id));
  if (!teamHasInstalledWorkflow(id)) {
    rmSync(join(catalogWorkflowsRoot, id), { recursive: true, force: true });
  }
  return { id, deleted: true };
}
