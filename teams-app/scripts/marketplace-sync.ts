import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  catalogWorkflowsRoot,
} from "../bot/lib/paths.js";
import {
  listMarketplaceAssets,
  listMarketplaceMembers,
  listMarketplaceWorkflows,
  packMarketplaceApp,
  packMarketplaceMember,
  packMarketplaceWorkflow,
} from "../bot/lib/marketplace-store.js";
import { readZip } from "../bot/lib/zip-archive.js";

export type MarketplacePackageKind = "apps" | "members" | "workflows";

export type MarketplaceDrift = {
  kind: MarketplacePackageKind;
  id: string;
  missing: string[];
  extra: string[];
  changed: string[];
};

export type MarketplaceSyncResult = {
  kind: MarketplacePackageKind;
  id: string;
};

type PackageSpec = {
  catalogRoot: string;
  marker: string;
};

const SPECS: Record<MarketplacePackageKind, PackageSpec> = {
  apps: { catalogRoot: catalogAppsRoot, marker: "app.yaml" },
  members: { catalogRoot: catalogMembersRoot, marker: "member.yaml" },
  workflows: { catalogRoot: catalogWorkflowsRoot, marker: "workflow.yaml" },
};

function packageEntries(kind: MarketplacePackageKind, id: string): Record<string, Buffer> {
  const zip =
    kind === "apps"
      ? packMarketplaceApp(id)
      : kind === "members"
        ? packMarketplaceMember(id)
        : packMarketplaceWorkflow(id);
  const entries = readZip(zip);
  const prefix = `${id}/`;
  const files: Record<string, Buffer> = {};
  for (const [name, data] of Object.entries(entries)) {
    if (!name.startsWith(prefix)) continue;
    const rel = name.slice(prefix.length);
    if (!rel || rel.startsWith("/") || rel.split("/").includes("..")) {
      throw new Error(`Unsafe marketplace entry "${name}" in ${kind}/${id}.`);
    }
    files[rel] = data;
  }
  return files;
}

function walkFiles(root: string, prefix = ""): Record<string, Buffer> {
  const files: Record<string, Buffer> = {};
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (entry.name === ".DS_Store" || entry.name === "node_modules") continue;
    const abs = join(root, entry.name);
    const rel = `${prefix}${entry.name}`;
    if (entry.isDirectory()) {
      Object.assign(files, walkFiles(abs, `${rel}/`));
    } else if (entry.isFile()) {
      files[rel] = readFileSync(abs);
    }
  }
  return files;
}

function marketplaceIds(kind: MarketplacePackageKind): string[] {
  if (kind === "apps") return listMarketplaceAssets().map((asset) => asset.id);
  if (kind === "members") return listMarketplaceMembers().map((asset) => asset.id);
  return listMarketplaceWorkflows().map((asset) => asset.id);
}

function catalogDir(kind: MarketplacePackageKind, id: string): string {
  return join(SPECS[kind].catalogRoot, id);
}

function installedInCatalog(kind: MarketplacePackageKind, id: string): boolean {
  return existsSync(join(catalogDir(kind, id), SPECS[kind].marker));
}

function diffPackage(
  kind: MarketplacePackageKind,
  id: string,
  expected: Record<string, Buffer>,
  actual: Record<string, Buffer>,
): MarketplaceDrift | null {
  const expectedNames = Object.keys(expected).sort();
  const actualNames = Object.keys(actual).sort();
  const actualSet = new Set(actualNames);
  const expectedSet = new Set(expectedNames);
  const missing = expectedNames.filter((name) => !actualSet.has(name));
  const extra = actualNames.filter((name) => !expectedSet.has(name));
  const changed = expectedNames.filter(
    (name) => actualSet.has(name) && !expected[name].equals(actual[name]),
  );
  if (!missing.length && !extra.length && !changed.length) return null;
  return { kind, id, missing, extra, changed };
}

/**
 * Compare every shipped marketplace package that is installed in the catalog.
 * Catalog packages that were never installed from the marketplace are ignored;
 * missing catalog packages are treated as uninstalled, not drift.
 */
export function collectMarketplaceDrift(): MarketplaceDrift[] {
  const drift: MarketplaceDrift[] = [];
  for (const kind of Object.keys(SPECS) as MarketplacePackageKind[]) {
    for (const id of marketplaceIds(kind).sort()) {
      if (!installedInCatalog(kind, id)) continue;
      const result = diffPackage(
        kind,
        id,
        packageEntries(kind, id),
        walkFiles(catalogDir(kind, id)),
      );
      if (result) drift.push(result);
    }
  }
  return drift;
}

function replacePackage(
  kind: MarketplacePackageKind,
  id: string,
  entries: Record<string, Buffer>,
): void {
  const dest = catalogDir(kind, id);
  const parent = dirname(dest);
  const suffix = `${process.pid}-${Date.now()}`;
  const staging = join(parent, `.sync-${kind}-${basename(dest)}-${suffix}`);
  const backup = join(parent, `.sync-backup-${kind}-${basename(dest)}-${suffix}`);
  mkdirSync(staging, { recursive: true });
  try {
    for (const [rel, data] of Object.entries(entries)) {
      const target = join(staging, rel);
      if (!target.startsWith(staging)) throw new Error(`Unsafe catalog entry "${rel}".`);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, data);
    }
    if (existsSync(dest)) renameSync(dest, backup);
    renameSync(staging, dest);
    if (existsSync(backup)) rmSync(backup, { recursive: true, force: true });
  } catch (err) {
    rmSync(staging, { recursive: true, force: true });
    if (existsSync(backup) && !existsSync(dest)) renameSync(backup, dest);
    throw err;
  }
}

/** Update installed catalog packages from the marketplace source of truth. */
export function syncMarketplaceToCatalog(): MarketplaceSyncResult[] {
  const updated: MarketplaceSyncResult[] = [];
  for (const item of collectMarketplaceDrift()) {
    replacePackage(item.kind, item.id, packageEntries(item.kind, item.id));
    updated.push({ kind: item.kind, id: item.id });
  }
  return updated;
}

function isCli(): boolean {
  const entry = process.argv[1] || "";
  return entry.endsWith("marketplace-sync.ts") || entry.endsWith("marketplace-sync.js");
}

if (isCli()) {
  const check = process.argv.includes("--check");
  if (check) {
    const drift = collectMarketplaceDrift();
    if (drift.length) {
      console.error("Marketplace and installed catalog packages have drifted:");
      for (const item of drift) {
        const parts = [
          item.missing.length ? `missing: ${item.missing.join(", ")}` : "",
          item.extra.length ? `extra: ${item.extra.join(", ")}` : "",
          item.changed.length ? `changed: ${item.changed.join(", ")}` : "",
        ].filter(Boolean);
        console.error(`- ${item.kind}/${item.id} (${parts.join("; ")})`);
      }
      console.error("Run `npm run marketplace:sync` to update installed catalog copies.");
      process.exitCode = 1;
    } else {
      console.log("Marketplace and installed catalog packages are in sync.");
    }
  } else {
    const updated = syncMarketplaceToCatalog();
    if (!updated.length) {
      console.log("Marketplace and installed catalog packages are already in sync.");
    } else {
      for (const item of updated) console.log(`Synced ${item.kind}/${item.id}.`);
    }
  }
}
