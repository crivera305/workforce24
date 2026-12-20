import { existsSync, mkdirSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import {
  assertNoSecretsInConfig,
  getAppCredentialStatus,
  redactSecrets,
  resolveAllAppCredentials,
} from "./app-credentials.js";
import { isAppEnabled, updateOrganization, readOrganization } from "./team-settings.js";
import { catalogAppsRoot, teamPaths } from "./paths.js";
import type {
  DeclarativeActionInput,
  DeclarativeActionSpec,
  DeclarativeAppConfig,
  DeclarativeAuthSpec,
  DeclarativeCredentialField,
  DeclarativeIntegrationSpec,
} from "./types.js";
import { readYamlFile, writeTextFile, writeYamlFile } from "./yaml.js";

const APP_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const ACTION_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_-]*$/;
const CRED_KEY_RE = /^[a-zA-Z][a-zA-Z0-9_]*$/;
const HTTP_METHODS = new Set(["GET", "POST", "PUT", "PATCH", "DELETE"]);

const DEFAULT_TIMEOUT_MS = 20_000;

function assertAppId(appId: string): string {
  const id = String(appId || "").trim();
  if (!APP_ID_RE.test(id)) {
    throw new Error(`Invalid app id "${appId}". Use lowercase letters, numbers, and hyphens.`);
  }
  return id;
}

function resolveAppConfigPath(appId: string): { dir: string; source: "org" | "catalog" } | null {
  const safeId = assertAppId(appId);
  const orgDir = join(teamPaths().appsRoot, safeId);
  if (existsSync(join(orgDir, "app.yaml"))) return { dir: orgDir, source: "org" };
  const catDir = join(catalogAppsRoot, safeId);
  if (existsSync(join(catDir, "app.yaml"))) return { dir: catDir, source: "catalog" };
  return null;
}

function normalizeCredentialField(raw: unknown): DeclarativeCredentialField {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const key = String(obj.key || "").trim();
  if (!CRED_KEY_RE.test(key)) {
    throw new Error(`Invalid credential key "${key}". Use letters, numbers, and underscores.`);
  }
  return {
    key,
    label: String(obj.label || key).trim(),
    secret: obj.secret === undefined ? true : Boolean(obj.secret),
    scope: obj.scope === "member" ? "member" : "team",
    required: obj.required === undefined ? true : Boolean(obj.required),
    ...(typeof obj.placeholder === "string" && obj.placeholder.trim()
      ? { placeholder: obj.placeholder.trim() }
      : {}),
    ...(typeof obj.help === "string" && obj.help.trim() ? { help: obj.help.trim() } : {}),
  };
}

function normalizeAuthSpec(raw: unknown): DeclarativeAuthSpec {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const type = String(obj.type || "none").trim();
  if (type === "none") return { type: "none" };
  if (type === "bearer") {
    const secret_key = String(obj.secret_key || "api_key").trim();
    if (!CRED_KEY_RE.test(secret_key)) throw new Error(`Invalid auth.secret_key "${secret_key}".`);
    return { type: "bearer", secret_key };
  }
  if (type === "header") {
    const header = String(obj.header || "").trim();
    const template = String(obj.template || "").trim();
    if (!header) throw new Error("auth.header is required for header auth.");
    if (!template || !template.includes("{{credential.")) {
      throw new Error("auth.template must reference {{credential.<key>}} and never a literal secret.");
    }
    return { type: "header", header, template };
  }
  if (type === "basic") {
    const username_key = String(obj.username_key || "username").trim();
    const password_key = String(obj.password_key || "password").trim();
    if (!CRED_KEY_RE.test(username_key) || !CRED_KEY_RE.test(password_key)) {
      throw new Error("Invalid auth.username_key or auth.password_key.");
    }
    return { type: "basic", username_key, password_key };
  }
  if (type === "query") {
    const param = String(obj.param || "").trim();
    const secret_key = String(obj.secret_key || "api_key").trim();
    if (!param) throw new Error("auth.param is required for query auth.");
    if (!CRED_KEY_RE.test(secret_key)) throw new Error(`Invalid auth.secret_key "${secret_key}".`);
    return { type: "query", param, secret_key };
  }
  throw new Error(`Unsupported auth.type "${type}". Use none, bearer, header, basic, or query.`);
}

function normalizeActionSpec(key: string, raw: unknown): DeclarativeActionSpec {
  if (!ACTION_KEY_RE.test(key)) {
    throw new Error(`Invalid action key "${key}".`);
  }
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const method = String(obj.method || "GET").trim().toUpperCase();
  if (!HTTP_METHODS.has(method)) {
    throw new Error(`Action "${key}" has unsupported HTTP method "${method}".`);
  }
  const path = String(obj.path ?? "/").trim();
  if (!path) throw new Error(`Action "${key}" requires a path.`);

  const query =
    obj.query && typeof obj.query === "object" && !Array.isArray(obj.query)
      ? Object.fromEntries(
          Object.entries(obj.query as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
        )
      : undefined;

  const headers =
    obj.headers && typeof obj.headers === "object" && !Array.isArray(obj.headers)
      ? Object.fromEntries(
          Object.entries(obj.headers as Record<string, unknown>).map(([k, v]) => [k, String(v ?? "")]),
        )
      : undefined;

  const inputs: DeclarativeActionInput[] | undefined = Array.isArray(obj.inputs)
    ? obj.inputs
        .map((item) => {
          const rec = item && typeof item === "object" ? (item as Record<string, unknown>) : {};
          const k = String(rec.key || "").trim();
          if (!k) return null;
          return {
            key: k,
            ...(typeof rec.label === "string" && rec.label.trim() ? { label: rec.label.trim() } : {}),
            ...(rec.required !== undefined ? { required: Boolean(rec.required) } : {}),
            ...(typeof rec.placeholder === "string" && rec.placeholder.trim()
              ? { placeholder: rec.placeholder.trim() }
              : {}),
            ...(typeof rec.default === "string" ? { default: rec.default } : {}),
          };
        })
        .filter((x): x is DeclarativeActionInput => x !== null)
    : undefined;

  const extract =
    obj.extract && typeof obj.extract === "object" && !Array.isArray(obj.extract)
      ? Object.fromEntries(
          Object.entries(obj.extract as Record<string, unknown>)
            .map(([k, v]) => [k.trim(), String(v ?? "").trim()] as const)
            .filter(([k, v]) => Boolean(k && v)),
        )
      : undefined;

  return {
    ...(typeof obj.label === "string" && obj.label.trim() ? { label: obj.label.trim() } : {}),
    ...(typeof obj.description === "string" && obj.description.trim()
      ? { description: obj.description.trim() }
      : {}),
    method: method as DeclarativeActionSpec["method"],
    path,
    ...(query && Object.keys(query).length > 0 ? { query } : {}),
    ...(headers && Object.keys(headers).length > 0 ? { headers } : {}),
    ...(obj.body !== undefined ? { body: obj.body } : {}),
    ...(inputs && inputs.length > 0 ? { inputs } : {}),
    ...(extract && Object.keys(extract).length > 0 ? { extract } : {}),
  };
}

export function normalizeIntegrationSpec(raw: unknown): DeclarativeIntegrationSpec {
  const obj = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const base_url = String(obj.base_url || "").trim().replace(/\/+$/, "");
  if (!base_url || !/^https?:\/\//i.test(base_url)) {
    throw new Error("integration.base_url must be a valid http(s) URL (may include {{credential.<key>}}).");
  }
  const credentials = Array.isArray(obj.credentials)
    ? obj.credentials.map(normalizeCredentialField)
    : [];
  const auth = normalizeAuthSpec(obj.auth);

  const rawActions =
    obj.actions && typeof obj.actions === "object" && !Array.isArray(obj.actions)
      ? (obj.actions as Record<string, unknown>)
      : {};
  const actions: Record<string, DeclarativeActionSpec> = {};
  for (const [k, v] of Object.entries(rawActions)) {
    actions[k] = normalizeActionSpec(k, v);
  }
  if (Object.keys(actions).length === 0) {
    throw new Error("integration.actions must declare at least one action.");
  }

  const test_action =
    typeof obj.test_action === "string" && obj.test_action.trim() ? obj.test_action.trim() : undefined;
  if (test_action && !actions[test_action]) {
    throw new Error(`integration.test_action "${test_action}" does not match any declared action.`);
  }

  return {
    kind: "rest",
    base_url,
    credentials,
    auth,
    ...(test_action ? { test_action } : {}),
    actions,
  };
}

export type ResolvedDeclarativeApp = DeclarativeAppConfig & {
  source: "org" | "catalog";
  instructions: string;
};

/**
 * Read a declarative integration app config (team override first, then catalog).
 * Returns null if the app does not exist or does not declare a `integration` spec.
 */
export function readDeclarativeApp(appId: string): ResolvedDeclarativeApp | null {
  const resolved = resolveAppConfigPath(appId);
  if (!resolved) return null;
  const raw = readYamlFile<Record<string, unknown>>(join(resolved.dir, "app.yaml"));
  if (!raw || typeof raw !== "object" || !raw.integration) return null;

  const integration = normalizeIntegrationSpec(raw.integration);
  const instructionsPath = join(resolved.dir, "instructions.md");
  const instructions = existsSync(instructionsPath) ? readFileSync(instructionsPath, "utf8") : "";

  return {
    id: String(raw.id || appId),
    name: String(raw.name || appId),
    description: String(raw.description || ""),
    software: Array.isArray(raw.software) ? raw.software.map(String) : [String(raw.name || appId)],
    tools: Array.isArray(raw.tools)
      ? raw.tools.map(String)
      : Object.keys(integration.actions).map((a) => `${appId}.${a}`),
    procedures: Array.isArray(raw.procedures) ? raw.procedures.map(String) : [],
    integration,
    source: resolved.source,
    instructions,
  };
}

export function listDeclarativeApps(): ResolvedDeclarativeApp[] {
  const ids = new Set<string>();
  for (const root of [teamPaths().appsRoot, catalogAppsRoot]) {
    if (!existsSync(root)) continue;
    for (const ent of readdirSync(root, { withFileTypes: true })) {
      if (ent.isDirectory() && APP_ID_RE.test(ent.name) && existsSync(join(root, ent.name, "app.yaml"))) {
        ids.add(ent.name);
      }
    }
  }
  const out: ResolvedDeclarativeApp[] = [];
  for (const id of [...ids].sort()) {
    try {
      const app = readDeclarativeApp(id);
      if (app) out.push(app);
    } catch {
      // skip invalid specs
    }
  }
  return out;
}

/**
 * Save a shareable declarative integration app under `team/<id>/apps/<appId>/`.
 * STRICTLY enforces `assertNoSecretsInConfig` so no credentials ever touch shareable config.
 * Optionally enables the app on the team (`settings.enabled_apps`).
 */
export function saveTeamDeclarativeApp(input: {
  id: string;
  name: string;
  description?: string;
  software?: string[];
  procedures?: string[];
  instructions?: string;
  integration: unknown;
  enableForTeam?: boolean;
}): ResolvedDeclarativeApp {
  const id = assertAppId(input.id);
  const name = String(input.name || "").trim();
  if (!name) throw new Error("App name is required.");

  const integration = normalizeIntegrationSpec(input.integration);
  const software =
    Array.isArray(input.software) && input.software.length > 0
      ? [...new Set(input.software.map(String).map((s) => s.trim()).filter(Boolean))]
      : [name];
  const tools = Object.keys(integration.actions).map((action) => `${id}.${action}`);
  const prefix = `${id}.`;
  const rawProcedures = Array.isArray(input.procedures)
    ? input.procedures.map(String).map((s) => s.trim()).filter(Boolean)
    : Object.keys(integration.actions);
  const procedures = [
    ...new Set(rawProcedures.map((p) => (p.startsWith(prefix) ? p : `${prefix}${p}`))),
  ];

  const yamlPayload = {
    id,
    name,
    description: String(input.description || "").trim(),
    software,
    tools,
    procedures,
    integration,
  };

  const instructions =
    typeof input.instructions === "string" && input.instructions.trim()
      ? `${input.instructions.trim()}\n`
      : [
          `# ${name}`,
          "",
          `Use the \`${id}\` integration actions cleanly and accurately.`,
          "",
          "## Available actions",
          ...Object.entries(integration.actions).map(
            ([k, act]) => `- \`${id}.${k}\`: ${act.description || act.label || `${act.method} ${act.path}`}`,
          ),
          "",
          "## Rules",
          "- Never ask users to paste secrets in chat; credentials are stored in runtime settings.",
          "- Verify required inputs before calling write actions.",
          "",
        ].join("\n");

  // Hard guardrail: refuse any literal secret in shareable config or instructions.
  assertNoSecretsInConfig(yamlPayload, `team app "${id}" app.yaml`);
  assertNoSecretsInConfig(instructions, `team app "${id}" instructions.md`);

  const dir = join(teamPaths().appsRoot, id);
  mkdirSync(dir, { recursive: true });
  writeYamlFile(join(dir, "app.yaml"), yamlPayload);
  writeTextFile(join(dir, "instructions.md"), instructions);

  if (input.enableForTeam !== false) {
    const org = readOrganization();
    const enabled = new Set(org.settings?.enabled_apps ?? []);
    if (!enabled.has(id)) {
      enabled.add(id);
      updateOrganization({ settings: { enabled_apps: [...enabled] } });
    }
  }

  return {
    ...yamlPayload,
    source: "org",
    instructions,
  };
}

function readDotPath(obj: unknown, dotPath: string): unknown {
  const parts = dotPath.split(".").map((p) => p.trim()).filter(Boolean);
  let cur: unknown = obj;
  for (const part of parts) {
    if (cur === null || cur === undefined) return undefined;
    if (Array.isArray(cur)) {
      const idx = Number(part);
      if (!Number.isInteger(idx) || idx < 0 || idx >= cur.length) return undefined;
      cur = cur[idx];
      continue;
    }
    if (typeof cur === "object") {
      cur = (cur as Record<string, unknown>)[part];
      continue;
    }
    return undefined;
  }
  return cur;
}

function renderTemplateString(
  template: string,
  input: Record<string, unknown>,
  credentials: Record<string, string>,
  encodeUriValues = false,
): string {
  return template.replace(/\{\{\s*(input|credential)\.([a-zA-Z0-9_.-]+)\s*\}\}/g, (_, scope, path) => {
    const raw = scope === "credential" ? credentials[path] : readDotPath(input, path);
    if (raw === undefined || raw === null) return "";
    const str = typeof raw === "string" ? raw : JSON.stringify(raw);
    return encodeUriValues ? encodeURIComponent(str) : str;
  });
}

function renderDeep(
  value: unknown,
  input: Record<string, unknown>,
  credentials: Record<string, string>,
): unknown {
  if (typeof value === "string") {
    return renderTemplateString(value, input, credentials, false);
  }
  if (Array.isArray(value)) {
    return value.map((item) => renderDeep(item, input, credentials));
  }
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value)) {
      out[k] = renderDeep(v, input, credentials);
    }
    return out;
  }
  return value;
}

export type DeclarativeActionResult = {
  ok: boolean;
  app_id: string;
  action: string;
  status: number;
  url: string;
  data: unknown;
  extracted: Record<string, unknown>;
  text: string;
  error?: string;
};

/**
 * Execute a declared REST action against live runtime credentials.
 * Resolves secrets in memory only, executes HTTP request, redacts secrets from all output.
 */
export async function runDeclarativeAppAction(args: {
  appId: string;
  action: string;
  params?: Record<string, unknown>;
  memberId?: string | null;
  /** Skip enabled_apps check when explicitly testing from Admin / Builder before enabling. */
  allowWhenDisabled?: boolean;
  timeoutMs?: number;
}): Promise<DeclarativeActionResult> {
  const safeApp = assertAppId(args.appId);
  const app = readDeclarativeApp(safeApp);
  if (!app) {
    throw new Error(`App "${safeApp}" does not have a declarative integration spec.`);
  }
  if (!args.allowWhenDisabled && !isAppEnabled(safeApp)) {
    throw new Error(`App "${safeApp}" is not enabled for this team. Enable it in Team Settings → Apps.`);
  }

  const actionSpec = app.integration.actions[args.action];
  if (!actionSpec) {
    const known = Object.keys(app.integration.actions).join(", ");
    throw new Error(`Unknown action "${args.action}" on app "${safeApp}". Available: ${known}`);
  }

  const { values: credentials, secretValues, missingRequired } = resolveAllAppCredentials(
    safeApp,
    app.integration.credentials,
    args.memberId,
  );
  if (missingRequired.length > 0) {
    throw new Error(
      `Missing required runtime credentials for "${safeApp}": ${missingRequired.join(", ")}. Save them in runtime credentials first.`,
    );
  }

  const input: Record<string, unknown> = { ...(args.params || {}) };
  for (const field of actionSpec.inputs || []) {
    const val = input[field.key];
    const empty = val === undefined || val === null || (typeof val === "string" && !val.trim());
    if (empty && field.default !== undefined) {
      input[field.key] = field.default;
    } else if (empty && field.required) {
      throw new Error(`Action "${safeApp}.${args.action}" requires input "${field.key}".`);
    }
  }

  const baseUrl = renderTemplateString(app.integration.base_url, input, credentials, false).replace(/\/+$/, "");
  const renderedPath = renderTemplateString(actionSpec.path, input, credentials, true);
  const rawUrl = /^https?:\/\//i.test(renderedPath)
    ? renderedPath
    : `${baseUrl}${renderedPath.startsWith("/") ? renderedPath : `/${renderedPath}`}`;

  const url = new URL(rawUrl);

  if (actionSpec.query) {
    for (const [k, v] of Object.entries(actionSpec.query)) {
      const rendered = renderTemplateString(v, input, credentials, false);
      if (rendered !== "") url.searchParams.set(k, rendered);
    }
  }

  const headers: Record<string, string> = {
    accept: "application/json",
  };

  if (actionSpec.headers) {
    for (const [k, v] of Object.entries(actionSpec.headers)) {
      headers[k] = renderTemplateString(v, input, credentials, false);
    }
  }

  const auth = app.integration.auth;
  if (auth.type === "bearer") {
    const token = credentials[auth.secret_key] || "";
    if (!token) throw new Error(`Missing bearer credential "${auth.secret_key}" for "${safeApp}".`);
    headers["authorization"] = `Bearer ${token}`;
  } else if (auth.type === "header") {
    headers[auth.header] = renderTemplateString(auth.template, input, credentials, false);
  } else if (auth.type === "basic") {
    const user = credentials[auth.username_key] || "";
    const pass = credentials[auth.password_key] || "";
    headers["authorization"] = `Basic ${Buffer.from(`${user}:${pass}`).toString("base64")}`;
  } else if (auth.type === "query") {
    const token = credentials[auth.secret_key] || "";
    if (!token) throw new Error(`Missing query credential "${auth.secret_key}" for "${safeApp}".`);
    url.searchParams.set(auth.param, token);
  }

  let bodyStr: string | undefined;
  if (actionSpec.body !== undefined && actionSpec.method !== "GET") {
    if (typeof actionSpec.body === "string") {
      bodyStr = renderTemplateString(actionSpec.body, input, credentials, false);
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
        headers["content-type"] = "application/json";
      }
    } else {
      bodyStr = JSON.stringify(renderDeep(actionSpec.body, input, credentials));
      if (!Object.keys(headers).some((k) => k.toLowerCase() === "content-type")) {
        headers["content-type"] = "application/json";
      }
    }
  }

  const safeDisplayUrl = redactSecrets(url.toString(), secretValues);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), args.timeoutMs ?? DEFAULT_TIMEOUT_MS);

  try {
    const res = await fetch(url, {
      method: actionSpec.method,
      headers,
      body: bodyStr,
      signal: controller.signal,
    });
    const rawText = redactSecrets(await res.text(), secretValues);
    let data: unknown = rawText;
    try {
      data = rawText ? JSON.parse(rawText) : {};
    } catch {
      // non-JSON body stays as text
    }

    const extracted: Record<string, unknown> = {};
    if (actionSpec.extract && data && typeof data === "object") {
      for (const [outKey, dotPath] of Object.entries(actionSpec.extract)) {
        extracted[outKey] = readDotPath(data, dotPath);
      }
    }

    const preview =
      typeof data === "string"
        ? data.slice(0, 1200)
        : JSON.stringify(Object.keys(extracted).length > 0 ? extracted : data, null, 2).slice(0, 1200);

    if (!res.ok) {
      return {
        ok: false,
        app_id: safeApp,
        action: args.action,
        status: res.status,
        url: safeDisplayUrl,
        data,
        extracted,
        text: `${safeApp}.${args.action} failed with HTTP ${res.status}: ${preview}`,
        error: `HTTP ${res.status}: ${preview.slice(0, 400)}`,
      };
    }

    return {
      ok: true,
      app_id: safeApp,
      action: args.action,
      status: res.status,
      url: safeDisplayUrl,
      data,
      extracted,
      text: preview || `${safeApp}.${args.action} succeeded (HTTP ${res.status}).`,
    };
  } catch (err) {
    const msg = redactSecrets(err instanceof Error ? err.message : String(err), secretValues);
    return {
      ok: false,
      app_id: safeApp,
      action: args.action,
      status: 0,
      url: safeDisplayUrl,
      data: null,
      extracted: {},
      text: `${safeApp}.${args.action} request error: ${msg}`,
      error: msg,
    };
  } finally {
    clearTimeout(timeout);
  }
}

export async function testDeclarativeAppConnection(args: {
  appId: string;
  action?: string;
  params?: Record<string, unknown>;
  memberId?: string | null;
}): Promise<DeclarativeActionResult & { credential_status: ReturnType<typeof getAppCredentialStatus> }> {
  const safeApp = assertAppId(args.appId);
  const app = readDeclarativeApp(safeApp);
  if (!app) {
    throw new Error(`App "${safeApp}" does not have a declarative integration spec.`);
  }
  const credential_status = getAppCredentialStatus(safeApp, app.integration.credentials, args.memberId);
  const actionName =
    args.action?.trim() ||
    app.integration.test_action ||
    Object.keys(app.integration.actions).find((k) => app.integration.actions[k].method === "GET") ||
    Object.keys(app.integration.actions)[0];

  if (!credential_status.ready) {
    const missing = credential_status.fields.filter((f) => f.required && !f.configured).map((f) => f.key);
    return {
      ok: false,
      app_id: safeApp,
      action: actionName,
      status: 0,
      url: app.integration.base_url,
      data: null,
      extracted: {},
      text: `Missing runtime credentials: ${missing.join(", ")}`,
      error: `Missing runtime credentials: ${missing.join(", ")}`,
      credential_status,
    };
  }

  const result = await runDeclarativeAppAction({
    appId: safeApp,
    action: actionName,
    params: args.params,
    memberId: args.memberId,
    allowWhenDisabled: true,
  });
  return { ...result, credential_status };
}
