import {
  disableMarketplaceApp,
  enableMarketplaceApp,
  installAppZip,
  installMarketplaceApp,
  listMarketplaceApps,
  readMarketplacePackage,
  uninstallMarketplaceApp,
} from "../../bot/lib/app-marketplace.js";
import {
  disableMarketplaceMember,
  disableMarketplaceWorkflow,
  enableMarketplaceMember,
  enableMarketplaceWorkflow,
  installMarketplaceMember,
  installMarketplaceWorkflow,
  listMarketplaceCatalogMembers,
  listMarketplaceCatalogWorkflows,
  uninstallMarketplaceMember,
  uninstallMarketplaceWorkflow,
} from "../../bot/lib/marketplace-catalog.js";
import {
  getMarketplaceAsset,
  getMarketplaceMember,
  getMarketplaceWorkflow,
  listMarketplaceAssets,
  listMarketplaceMembers,
  listMarketplaceWorkflows,
  marketplaceServiceIndex,
  packMarketplaceApp,
  packMarketplaceMember,
  packMarketplaceWorkflow,
} from "../../bot/lib/marketplace-store.js";
import { reloadCatalogAppPlugins } from "../../bot/lib/app-registry.js";
import { readRawBuffer, sendJson, type Json, type RouteContext } from "../http.js";
import { reloadIntegrationRoutePlugins } from "./integrations/registry.js";

async function activateInstalledApp(action: "installed" | "updated"): Promise<boolean> {
  await reloadCatalogAppPlugins();
  await reloadIntegrationRoutePlugins();
  if (action === "updated" && process.env.WORKFORCE_MARKETPLACE_RESTART !== "0") {
    setTimeout(() => process.kill(process.pid, "SIGTERM"), 250);
    return true;
  }
  return false;
}

function sendMarketplaceError(res: RouteContext["res"], err: unknown): void {
  const message = err instanceof Error ? err.message : String(err);
  sendJson(res, 400, { error: message });
}

export async function handleMarketplaceServiceRoutes({ req, res, pathname }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && (pathname === "/marketplace/v1" || pathname === "/marketplace/v1/")) {
    sendJson(res, 200, marketplaceServiceIndex());
    return true;
  }

  if (req.method === "GET" && pathname === "/marketplace/v1/apps") {
    sendJson(res, 200, { apps: listMarketplaceAssets() });
    return true;
  }

  if (pathname.startsWith("/marketplace/v1/apps/")) {
    if (await sendMarketplacePackage(req, res, pathname, "apps", {
      get: getMarketplaceAsset,
      pack: packMarketplaceApp,
      missing: (id) => `Unknown marketplace app "${id}".`,
      wrap: (asset) => ({ app: asset }),
    })) {
      return true;
    }
  }

  if (req.method === "GET" && pathname === "/marketplace/v1/members") {
    sendJson(res, 200, { members: listMarketplaceMembers() });
    return true;
  }

  if (pathname.startsWith("/marketplace/v1/members/")) {
    if (await sendMarketplacePackage(req, res, pathname, "members", {
      get: getMarketplaceMember,
      pack: packMarketplaceMember,
      missing: (id) => `Unknown marketplace member "${id}".`,
      wrap: (asset) => ({ member: asset }),
    })) {
      return true;
    }
  }

  if (req.method === "GET" && pathname === "/marketplace/v1/workflows") {
    sendJson(res, 200, { workflows: listMarketplaceWorkflows() });
    return true;
  }

  if (pathname.startsWith("/marketplace/v1/workflows/")) {
    if (await sendMarketplacePackage(req, res, pathname, "workflows", {
      get: getMarketplaceWorkflow,
      pack: packMarketplaceWorkflow,
      missing: (id) => `Unknown marketplace workflow "${id}".`,
      wrap: (asset) => ({ workflow: asset }),
    })) {
      return true;
    }
  }

  return false;
}

function sendZip(res: RouteContext["res"], id: string, zip: Buffer): void {
  res.writeHead(200, {
    "content-type": "application/zip",
    "content-length": String(zip.length),
    "content-disposition": `attachment; filename="${id}.zip"`,
    "cache-control": "no-store",
  });
  res.end(zip);
}

async function sendMarketplacePackage<T>(
  req: RouteContext["req"],
  res: RouteContext["res"],
  pathname: string,
  set: "apps" | "members" | "workflows",
  handlers: {
    get: (id: string) => T | null | undefined;
    pack: (id: string) => Buffer;
    missing: (id: string) => string;
    wrap: (asset: T) => Json;
  },
): Promise<boolean> {
  const prefix = `/marketplace/v1/${set}/`;
  if (!pathname.startsWith(prefix) || req.method !== "GET") return false;
  const rest = pathname.slice(prefix.length);
  const zip = rest.endsWith("/zip");
  const id = zip ? rest.slice(0, -"/zip".length) : rest;
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id) || rest.includes("/") && !zip) return false;
  if (zip) {
    try {
      sendZip(res, id, handlers.pack(id));
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }
  const asset = handlers.get(id);
  if (!asset) {
    sendJson(res, 404, { error: handlers.missing(id) });
    return true;
  }
  sendJson(res, 200, handlers.wrap(asset));
  return true;
}

export async function handleMarketplaceRoutes({ req, res, pathname }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/marketplace") {
    sendJson(res, 200, {
      apps: listMarketplaceApps(),
      members: listMarketplaceCatalogMembers(),
      workflows: listMarketplaceCatalogWorkflows(),
    });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/marketplace/apps") {
    sendJson(res, 200, { apps: listMarketplaceApps() });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/marketplace/members") {
    sendJson(res, 200, { members: listMarketplaceCatalogMembers() });
    return true;
  }

  if (req.method === "GET" && pathname === "/api/marketplace/workflows") {
    sendJson(res, 200, { workflows: listMarketplaceCatalogWorkflows() });
    return true;
  }

  const zipMatch = pathname.match(/^\/api\/marketplace\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/zip$/);
  if (zipMatch && req.method === "GET") {
    try {
      const zip = readMarketplacePackage(zipMatch[1]);
      res.writeHead(200, {
        "content-type": "application/zip",
        "content-length": String(zip.length),
        "content-disposition": `attachment; filename="${zipMatch[1]}.zip"`,
        "cache-control": "no-store",
      });
      res.end(zip);
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  const memberInstall = pathname.match(/^\/api\/marketplace\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/install$/);
  if (memberInstall && req.method === "POST") {
    try {
      const result = installMarketplaceMember(memberInstall[1], { update: true });
      sendJson(res, 200, { ...result, members: listMarketplaceCatalogMembers() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  const memberAction = pathname.match(
    /^\/api\/marketplace\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(disable|enable|delete)$/,
  );
  if (memberAction && req.method === "POST") {
    try {
      const id = memberAction[1];
      const action = memberAction[2];
      const result =
        action === "disable"
          ? disableMarketplaceMember(id)
          : action === "enable"
            ? enableMarketplaceMember(id)
            : uninstallMarketplaceMember(id);
      sendJson(res, 200, { ...result, members: listMarketplaceCatalogMembers() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  const workflowInstall = pathname.match(/^\/api\/marketplace\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/install$/);
  if (workflowInstall && req.method === "POST") {
    try {
      const result = installMarketplaceWorkflow(workflowInstall[1], { update: true });
      sendJson(res, 200, { ...result, workflows: listMarketplaceCatalogWorkflows() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  const workflowAction = pathname.match(
    /^\/api\/marketplace\/workflows\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(disable|enable|delete)$/,
  );
  if (workflowAction && req.method === "POST") {
    try {
      const id = workflowAction[1];
      const action = workflowAction[2];
      const result =
        action === "disable"
          ? disableMarketplaceWorkflow(id)
          : action === "enable"
            ? enableMarketplaceWorkflow(id)
            : uninstallMarketplaceWorkflow(id);
      sendJson(res, 200, { ...result, workflows: listMarketplaceCatalogWorkflows() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  const installMatch = pathname.match(/^\/api\/marketplace\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/install$/);
  if (installMatch && req.method === "POST") {
    try {
      const result = installMarketplaceApp(installMatch[1], { update: true });
      const restart = await activateInstalledApp(result.action);
      sendJson(res, 200, { ...result, restart, apps: listMarketplaceApps() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  const appAction = pathname.match(/^\/api\/marketplace\/apps\/([a-z0-9]+(?:-[a-z0-9]+)*)\/(disable|enable|delete)$/);
  if (appAction && req.method === "POST") {
    try {
      const id = appAction[1];
      const action = appAction[2];
      const result =
        action === "disable"
          ? disableMarketplaceApp(id)
          : action === "enable"
            ? enableMarketplaceApp(id)
            : uninstallMarketplaceApp(id);
      await reloadCatalogAppPlugins();
      await reloadIntegrationRoutePlugins();
      sendJson(res, 200, { ...result, apps: listMarketplaceApps() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  if (req.method === "POST" && pathname === "/api/marketplace/upload") {
    try {
      const zip = await readRawBuffer(req);
      if (!zip.length) {
        sendJson(res, 400, { error: "Upload an app zip." });
        return true;
      }
      const result = installAppZip(zip, { update: true });
      if (result.action === "installed") enableMarketplaceApp(result.id);
      const restart = await activateInstalledApp(result.action);
      sendJson(res, 200, { ...result, restart, apps: listMarketplaceApps() });
    } catch (err) {
      sendMarketplaceError(res, err);
    }
    return true;
  }

  return false;
}
