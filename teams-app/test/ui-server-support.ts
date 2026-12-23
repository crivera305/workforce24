import { spawn, type ChildProcess } from "node:child_process";
import { createServer } from "node:net";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TEAMS_APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

export const TEST_UI_USERNAME = "test-user";
export const TEST_UI_PASSWORD = "test-password";

export type SpawnedServer = {
  port: number;
  logs: () => string;
  exited: () => { code: number | null; signal: NodeJS.Signals | null } | null;
  exitPromise: Promise<{ code: number | null; signal: NodeJS.Signals | null }>;
  stop: () => Promise<void>;
};

export async function freePort(): Promise<number> {
  return await new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      if (!addr || typeof addr === "string") {
        srv.close();
        reject(new Error("Could not allocate a free TCP port."));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

export async function startUiServer(opts: {
  stateRoot: string;
  key: string | null;
  port?: number;
  env?: NodeJS.ProcessEnv;
}): Promise<SpawnedServer> {
  const port = opts.port ?? (await freePort());
  const overrides = opts.env ?? {};
  const env: NodeJS.ProcessEnv = { ...process.env, ...overrides };
  delete env.TEAMS_SECRETS_KEY;
  delete env.TEAMS_SECRETS_KEY_FILE;
  if (opts.key !== null) env.TEAMS_SECRETS_KEY = opts.key;
  // Give tests deterministic portal credentials unless the test overrides them
  // (pass empty strings to exercise the fail-closed startup path).
  if (!("TEAMS_UI_USERNAME" in overrides)) env.TEAMS_UI_USERNAME = TEST_UI_USERNAME;
  if (!("TEAMS_UI_PASSWORD" in overrides)) env.TEAMS_UI_PASSWORD = TEST_UI_PASSWORD;
  env.TEAMS_UI_HOST = "127.0.0.1";
  env.TEAMS_UI_PORT = String(port);
  env.TEAMS_STATE_ROOT = opts.stateRoot;
  env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";

  const child: ChildProcess = spawn(process.execPath, ["--import", "tsx", "ui/server.ts"], {
    cwd: TEAMS_APP_ROOT,
    env,
    stdio: ["ignore", "pipe", "pipe"],
  });
  let logs = "";
  child.stdout?.on("data", (chunk) => {
    logs += String(chunk);
  });
  child.stderr?.on("data", (chunk) => {
    logs += String(chunk);
  });
  let exited: { code: number | null; signal: NodeJS.Signals | null } | null = null;
  const exitPromise = new Promise<{ code: number | null; signal: NodeJS.Signals | null }>(
    (resolve) => {
      child.once("exit", (code, signal) => {
        exited = { code, signal };
        resolve({ code, signal });
      });
    },
  );
  return {
    port,
    logs: () => logs,
    exited: () => exited,
    exitPromise,
    stop: async () => {
      if (exited) return;
      child.kill("SIGTERM");
      const timer = setTimeout(() => {
        if (!exited) child.kill("SIGKILL");
      }, 3000);
      await exitPromise;
      clearTimeout(timer);
    },
  };
}

/** Sign in through the real portal route and return a `Cookie` request header. */
export async function loginUi(
  port: number,
  username = TEST_UI_USERNAME,
  password = TEST_UI_PASSWORD,
): Promise<string> {
  const res = await fetch(`http://127.0.0.1:${port}/login`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username, password, next: "/" }).toString(),
    redirect: "manual",
  });
  if (res.status !== 303) {
    throw new Error(`UI login failed (expected 303, got ${res.status})`);
  }
  const setCookies =
    typeof res.headers.getSetCookie === "function"
      ? res.headers.getSetCookie()
      : [res.headers.get("set-cookie") ?? ""];
  const cookie = setCookies
    .map((value) => value.split(";")[0].trim())
    .filter(Boolean)
    .join("; ");
  if (!cookie) throw new Error("UI login did not return a session cookie");
  return cookie;
}

export async function waitForHealthy(server: SpawnedServer, timeoutMs = 20_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "";
  while (Date.now() < deadline) {
    if (server.exited()) {
      throw new Error(
        `Server exited before becoming healthy: ${JSON.stringify(server.exited())}\n${server.logs()}`,
      );
    }
    try {
      const res = await fetch(`http://127.0.0.1:${server.port}/api/health`);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (err) {
      lastError = err instanceof Error ? err.message : String(err);
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Server did not become healthy (${lastError})\n${server.logs()}`);
}

export async function waitForExit(
  server: SpawnedServer,
  timeoutMs = 20_000,
): Promise<{ code: number | null; signal: NodeJS.Signals | null }> {
  const timeout = new Promise<never>((_, reject) => {
    const timer = setTimeout(() => reject(new Error(`Server did not exit\n${server.logs()}`)), timeoutMs);
    timer.unref();
  });
  return await Promise.race([server.exitPromise, timeout]);
}
