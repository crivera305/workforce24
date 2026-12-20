#!/usr/bin/env node
import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, "..");
const HOST = process.env.WORKFORCE_UI_HOST ?? "127.0.0.1";
const OPEN_HOST = process.env.WORKFORCE_UI_OPEN_HOST ?? "workforce.localhost";
const PORT = Number(process.env.WORKFORCE_UI_PORT ?? 3924);
const URL = `http://${HOST}:${PORT}`;
const OPEN_URL = `http://${OPEN_HOST}:${PORT}`;

async function isUp() {
  try {
    const res = await fetch(`${URL}/api/health`, { signal: AbortSignal.timeout(800) });
    return res.ok;
  } catch {
    return false;
  }
}

function openBrowser(url) {
  const platform = process.platform;
  if (platform === "darwin") {
    spawn("open", [url], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  if (platform === "win32") {
    spawn("cmd", ["/c", "start", "", url], { detached: true, stdio: "ignore" }).unref();
    return;
  }
  spawn("xdg-open", [url], { detached: true, stdio: "ignore" }).unref();
}

async function main() {
  if (!(await isUp())) {
    const require = createRequire(join(projectRoot, "package.json"));
    let tsxLoader;
    try {
      tsxLoader = require.resolve("tsx/esm");
    } catch {
      console.error("tsx is required to run the UI server. Install with: npm install -D tsx");
      process.exit(1);
    }

    const child = spawn(
      process.execPath,
      ["--import", tsxLoader, join(__dirname, "server.ts")],
      {
        cwd: projectRoot,
        detached: true,
        stdio: "ignore",
        env: { ...process.env },
      },
    );
    child.unref();

    const deadline = Date.now() + 15000;
    while (Date.now() < deadline) {
      if (await isUp()) break;
      await new Promise((r) => setTimeout(r, 250));
    }
    if (!(await isUp())) {
      console.error(`Workforce UI failed to start at ${URL}`);
      process.exit(1);
    }
  }

  openBrowser(OPEN_URL);
  console.log(`Workforce UI ready: ${OPEN_URL}`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
