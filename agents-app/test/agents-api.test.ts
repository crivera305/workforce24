import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const teamsRoot = join(import.meta.dirname, "..", "..", "teams-app");
const serverEntry = join(import.meta.dirname, "..", "lib", "server.ts");
const PORT = 4300 + Math.floor(Math.random() * 500);
const BASE = `http://127.0.0.1:${PORT}`;
const SECRETS_KEY = randomBytes(32).toString("base64");

let child: ChildProcess | null = null;
let stateDir = "";
let cookie = "";

async function waitForHealth(timeoutMs = 30_000): Promise<void> {
  const started = Date.now();
  while (Date.now() - started < timeoutMs) {
    try {
      const res = await fetch(`${BASE}/api/health`);
      if (res.ok) return;
    } catch {
      // not up yet
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error("agents server did not become healthy in time");
}

async function api(
  path: string,
  opts: { method?: string; body?: unknown; useCookie?: boolean } = {},
): Promise<{ status: number; json: any }> {
  const headers: Record<string, string> = {};
  if (opts.body !== undefined) headers["content-type"] = "application/json";
  if (opts.useCookie !== false && cookie) headers.cookie = cookie;
  const res = await fetch(`${BASE}${path}`, {
    method: opts.method ?? (opts.body !== undefined ? "POST" : "GET"),
    headers,
    body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
  });
  const setCookie = res.headers.get("set-cookie");
  if (setCookie) cookie = setCookie.split(";")[0]!;
  let json: any = null;
  try {
    json = await res.json();
  } catch {
    json = null;
  }
  return { status: res.status, json };
}

describe("Workforce24 Agents API", () => {
  before(async () => {
    stateDir = mkdtempSync(join(tmpdir(), "wf24-agents-test-"));
    // Keep in-process module imports pointed at the same state root as the server.
    process.env.AGENTS_STATE_ROOT = stateDir;
    process.env.TEAMS_SECRETS_KEY = SECRETS_KEY;
    // The platform admin configures DeepSeek once in the platform team; every
    // Agents workspace must inherit it without users entering provider keys.
    const { encryptSecretValuesWithKey, parseSecretsKeyMaterial } = await import(
      "../../teams-app/bot/lib/secrets-store.js"
    );
    mkdirSync(join(stateDir, "team", "1"), { recursive: true });
    writeFileSync(
      join(stateDir, "team", "1", "secrets.json"),
      JSON.stringify(
        encryptSecretValuesWithKey(
          { DEEPSEEK_API_KEY: "sk-test-platform-deepseek-key" },
          parseSecretsKeyMaterial(SECRETS_KEY),
        ),
      ),
      { mode: 0o600 },
    );
    child = spawn(
      process.execPath,
      ["--import", "tsx", serverEntry],
      {
        cwd: teamsRoot,
        env: {
          ...process.env,
          AGENTS_UI_PORT: String(PORT),
          AGENTS_UI_HOST: "127.0.0.1",
          AGENTS_STATE_ROOT: stateDir,
          // Agents must ignore Teams' state root even when it is present.
          TEAMS_STATE_ROOT: join(stateDir, "teams-state-unused"),
          TEAMS_SECRETS_KEY: SECRETS_KEY,
          // Keep the standalone test workspace independent of host provider keys.
          OPENAI_API_KEY: "",
          ANTHROPIC_API_KEY: "",
          DEEPSEEK_API_KEY: "",
          CURSOR_API_KEY: "",
          LOCAL_API_KEY: "",
          AGENTS_SCHEDULER_INTERVAL_MS: "3600000",
          AGENTS_COOKIE_SECURE: "false",
          NODE_ENV: "test",
        },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    child.stderr?.on("data", (chunk) => {
      const text = String(chunk);
      if (/error/i.test(text)) process.stderr.write(`[agents-test] ${text}`);
    });
    await waitForHealth();
  });

  after(() => {
    if (child && !child.killed) child.kill("SIGTERM");
    if (stateDir) rmSync(stateDir, { recursive: true, force: true });
  });

  it("requires auth for workspace APIs", async () => {
    const res = await api("/api/bootstrap", { useCookie: false });
    assert.equal(res.status, 401);
  });

  it("exposes the cloud-hosted Teams URL for signed-out screens", async () => {
    const res = await api("/api/config", { useCookie: false });
    assert.equal(res.status, 200);
    assert.equal(typeof res.json.teamsUrl, "string");
    assert.ok(res.json.teamsUrl.length > 0);
    assert.match(res.json.teamsUrl, /^https:\/\//);
    assert.doesNotMatch(res.json.teamsUrl, /localhost|127\.0\.0\.1/);
  });

  it("serves a product landing page at / for signed-out visitors and the app shell for auth routes", async () => {
    const landing = await fetch(`${BASE}/`);
    assert.equal(landing.status, 200);
    assert.match(landing.headers.get("content-type") || "", /text\/html/);
    const html = await landing.text();
    assert.match(html, /Hire your first AI employee/);
    assert.match(html, /href="\/login"/);
    assert.match(html, /href="\/signup"/);
    assert.match(html, /\/landing\.css/);
    assert.doesNotMatch(html, /<div id="app">/, "signed-out / must not be the bare login SPA");
    assert.doesNotMatch(html, /\{\{TEAMS_URL\}\}/, "Teams URL placeholder should be filled server-side");
    const cfg = await api("/api/config", { useCookie: false });
    assert.ok(html.includes(`href="${cfg.json.teamsUrl}"`), "landing links to the configured Teams app");
    const switcher = html.match(/<nav class="product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.match(switcher, /href="\/"[^>]*aria-current="page"[^>]*>Agents</);
    assert.ok(switcher.includes(`href="${cfg.json.teamsUrl}"`), "top bar switch links to Teams");

    const landingAlias = await fetch(`${BASE}/landing`);
    assert.equal(landingAlias.status, 200);
    assert.match(await landingAlias.text(), /Hire your first AI employee/);

    const css = await fetch(`${BASE}/landing.css`);
    assert.equal(css.status, 200);
    assert.match(css.headers.get("content-type") || "", /text\/css/);

    for (const path of ["/login", "/signup"]) {
      const auth = await fetch(`${BASE}${path}`);
      assert.equal(auth.status, 200, path);
      const authHtml = await auth.text();
      assert.match(authHtml, /<div id="app">/, `${path} should serve the SPA shell`);
      assert.match(authHtml, /\/app\.js/);
    }
  });

  it("registers an account with a seeded workspace and Brain", async () => {
    const res = await api("/api/auth/register", {
      body: { username: "founder", password: "supersecret123", name: "Founder", workspaceName: "Acme Labs" },
      useCookie: false,
    });
    assert.equal(res.status, 201, JSON.stringify(res.json));
    assert.equal(res.json.user.username, "founder");
    assert.equal(res.json.workspace.name, "Acme Labs");
    assert.equal(res.json.workspace.onboarded, false);
    assert.equal(res.json.workspace.plan, "agents");
    assert.equal(res.json.workspace.credits, 250);
    assert.ok(res.json.workspace.brain.length >= 3);
    assert.ok(res.json.workspace.roster.length >= 20);
    assert.ok(res.json.workspace.apps.some((a: any) => a.id === "hubspot"));
    assert.equal(res.json.workspace.model.provider, "deepseek");
    assert.equal(res.json.workspace.model.needsSetup, false);
    assert.ok(res.json.workspace.model.configuredProviders.includes("deepseek"));
    assert.ok(res.json.workspace.model.providers.length >= 4);
    assert.ok(res.json.workspace.model.providers.some((p: any) => p.id === "deepseek" && p.configured === true && p.selected === true));
    assert.ok(cookie.startsWith("wf24_agents_session="));
  });

  it("serves the workspace shell at / once signed in", async () => {
    const res = await fetch(`${BASE}/`, { headers: { cookie } });
    assert.equal(res.status, 200);
    const html = await res.text();
    assert.match(html, /<div id="app">/);
    assert.match(html, /\/app\.js/);
    assert.doesNotMatch(html, /\/landing\.css/);
  });

  it("rejects duplicate registration and bad logins", async () => {
    const dup = await api("/api/auth/register", {
      body: { username: "founder", password: "supersecret123" },
      useCookie: false,
    });
    assert.equal(dup.status, 409);
    const bad = await api("/api/auth/login", {
      body: { username: "founder", password: "wrong-password" },
      useCookie: false,
    });
    assert.equal(bad.status, 401);
  });

  it("completes onboarding with real provisioned members and starter automations", async () => {
    const res = await api("/api/workspace/onboarding", {
      body: { agents: ["content-strategist", "customer-support-specialist"] },
    });
    assert.equal(res.status, 200, JSON.stringify(res.json));
    const ws = res.json.workspace;
    assert.equal(ws.onboarded, true);
    assert.equal(ws.agents.length, 2);
    assert.equal(ws.automations.length, 2);
    assert.ok(ws.automations.every((a: any) => a.nextRunAt));

    const members = await api("/api/members");
    assert.equal(members.status, 200);
    const ids = members.json.members.map((m: any) => m.id);
    assert.ok(ids.includes("content-strategist"));
    assert.ok(ids.includes("customer-support-specialist"));
    // Agents plan = separate individual agents; Teams collaboration lives in the Teams app.
    assert.ok(!ids.includes("team-leader"));
  });

  it("runs workspace agents on the platform DeepSeek key and rejects user provider setup", async () => {
    const boot = await api("/api/bootstrap");
    assert.equal(boot.status, 200, JSON.stringify(boot.json));
    const ws = boot.json.workspace;
    assert.equal(ws.model.provider, "deepseek");
    assert.equal(ws.model.needsSetup, false);
    assert.ok(ws.model.configuredProviders.includes("deepseek"));
    const deepseek = ws.model.providers.find((p: any) => p.id === "deepseek");
    assert.equal(deepseek.configured, true);
    assert.equal(deepseek.enabled, true);
    assert.equal(deepseek.selected, true);
    for (const agent of ws.agents) {
      assert.equal(agent.provider, "deepseek");
      assert.equal(agent.model, "deepseek-flash");
    }

    const members = await api("/api/members");
    assert.equal(members.status, 200);
    for (const member of members.json.members) {
      assert.equal(member.provider, "deepseek");
      assert.equal(member.model, "deepseek-flash");
    }

    // The platform key is synced into the workspace's encrypted secrets store.
    const secrets = await api("/api/workspace/app-secrets");
    assert.equal(secrets.status, 200);
    assert.equal(secrets.json.secrets.DEEPSEEK_API_KEY, true);

    // Users spend credits and cannot overwrite the platform provider or keys.
    const blocked = await api("/api/workspace/ai-provider", {
      method: "PUT",
      body: { provider: "openai", apiKey: "sk-user-supplied-key" },
    });
    assert.equal(blocked.status, 404);
  });

  it("ships agency playbook helpers for personal brand, outreach, decks, SOPs, and lead magnets", async () => {
    const boot = await api("/api/bootstrap");
    const roster = boot.json.workspace.roster;
    const expected = [
      "personal-brand-assistant",
      "email-outreach-writer",
      "social-media-captioner",
      "ai-deck-builder",
      "sop-builder",
      "lead-magnet-helper",
      "blog-writer",
    ];
    for (const id of expected) {
      const role = roster.find((r: any) => r.id === id);
      assert.ok(role, `expected helper role ${id} in roster`);
      assert.ok(role.prompts.length >= 3, `${id} should ship starter prompts`);
      assert.ok(role.instructions.length > 40, `${id} should ship a real briefing`);
      assert.ok(role.skills.length >= 2, `${id} should list focused skills`);
    }
  });

  it("lets the owner edit a catalog agent's briefing (per-helper context memory)", async () => {
    const before = await api("/api/bootstrap");
    const original = before.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(original, "content-strategist should be onboarded");
    const updated = await api("/api/workspace/agents/content-strategist", {
      method: "PATCH",
      body: { instructions: "You are our content lead. Always write in short, punchy sentences." },
    });
    assert.equal(updated.status, 200, JSON.stringify(updated.json));
    const agent = updated.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.match(agent.instructions, /short, punchy sentences/);
    // Restore the template briefing so later tests see the shipped role.
    const restored = await api("/api/workspace/agents/content-strategist", {
      method: "PATCH",
      body: { instructions: original.instructions },
    });
    assert.equal(restored.status, 200, JSON.stringify(restored.json));
    const after = restored.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.equal(after.instructions, original.instructions);
  });

  it("has no Teams plan or in-app Teams collaboration endpoints", async () => {
    const boot = await api("/api/bootstrap");
    assert.equal(boot.json.workspace.plan, "agents");
    assert.equal(boot.json.workspace.teamChatAvailable, undefined);
    assert.equal(boot.json.workspace.workflows, undefined);
    assert.equal(boot.json.workspace.executions, undefined);
    assert.equal(typeof boot.json.teamsUrl, "string");
    assert.match(boot.json.teamsUrl, /^https:\/\//);
    assert.doesNotMatch(boot.json.teamsUrl, /localhost|127\.0\.0\.1/);

    const upgrade = await api("/api/workspace/upgrade", { body: {} });
    assert.equal(upgrade.status, 404);
    const plan = await api("/api/workspace/plan", { body: { plan: "teams" } });
    assert.equal(plan.status, 404);
    const teamChat = await api("/api/teamchat");
    assert.equal(teamChat.status, 404);
    const workflows = await api("/api/workflows");
    assert.equal(workflows.status, 404);
    const executions = await api("/api/executions");
    assert.equal(executions.status, 404);
  });

  it("creates, edits, and deletes a custom standalone agent", async () => {
    const created = await api("/api/workspace/agents/custom", {
      body: {
        name: "Atlas Researcher",
        category: "Operations",
        description: "Researches competitors and summarizes findings.",
        instructions: "You are Atlas. Always cite 3 sources and keep summaries under 120 words.",
        apps: ["github", "hubspot"],
        skills: ["Research", "Briefs"],
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const ws = created.json.workspace;
    assert.equal(ws.agents.length, 3);
    const agent = ws.agents.find((a: any) => a.name === "Atlas Researcher");
    assert.ok(agent, "custom agent should be listed");
    assert.equal(agent.custom, true);
    assert.equal(agent.provider, "deepseek");
    assert.equal(agent.id, "custom-atlas-researcher");
    assert.match(agent.instructions, /Always cite 3 sources/);
    assert.deepEqual(agent.skills, ["Research", "Briefs"]);
    assert.ok(agent.apps.includes("github"));
    assert.ok(agent.apps.includes("hubspot"));
    assert.ok(ws.roster.some((r: any) => r.id === agent.id && r.custom));

    const chat = await api(`/api/agents/${agent.id}/chat`);
    assert.equal(chat.status, 200, JSON.stringify(chat.json));
    assert.equal(chat.json.chat.memberId, agent.id);

    const edited = await api(`/api/workspace/agents/${agent.id}`, {
      method: "PATCH",
      body: {
        name: "Atlas",
        instructions: "You are Atlas. Always cite 5 sources.",
        apps: ["github"],
      },
    });
    assert.equal(edited.status, 200, JSON.stringify(edited.json));
    const editedAgent = edited.json.workspace.agents.find((a: any) => a.id === agent.id);
    assert.equal(editedAgent.name, "Atlas");
    assert.match(editedAgent.instructions, /cite 5 sources/);
    assert.ok(editedAgent.apps.includes("github"));
    assert.ok(!editedAgent.apps.includes("hubspot"));

    const members = await api("/api/members");
    const customMember = members.json.members.find((m: any) => m.id === agent.id);
    assert.ok(customMember, "custom agent should be provisioned as a real member");
    assert.equal(customMember.name, "Atlas");

    const removed = await api(`/api/workspace/agents/${agent.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200, JSON.stringify(removed.json));
    assert.equal(removed.json.workspace.agents.length, 2);
    assert.ok(!removed.json.workspace.roster.some((r: any) => r.id === agent.id));
  });

  it("creates agent chats and returns chat history", async () => {
    const res = await api("/api/agents/content-strategist/chat");
    assert.equal(res.status, 200);
    assert.equal(res.json.chat.memberId, "content-strategist");
    assert.deepEqual(res.json.chat.messages, []);

    const boot = await api("/api/bootstrap");
    const agent = boot.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.equal(agent.chatId, res.json.chat.id);
  });

  it("supports Brain CRUD against the real memory store", async () => {
    const created = await api("/api/brain", {
      body: { title: "Pricing", content: "Pro plan is $49/seat.", tags: "pricing, plans" },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    assert.ok(created.json.brain.some((b: any) => b.title === "Pricing"));

    const searched = await api("/api/brain?q=Pricing");
    assert.equal(searched.status, 200);
    assert.ok(searched.json.items.some((b: any) => b.title === "Pricing"));

    const item = created.json.brain.find((b: any) => b.title === "Pricing");
    const deleted = await api(`/api/brain/${item.scope}/${item.id}`, { method: "DELETE" });
    assert.equal(deleted.status, 200);
    assert.ok(!deleted.json.brain.some((b: any) => b.id === item.id));
  });

  it("toggles app connections and agent app access", async () => {
    const disconnected = await api("/api/workspace/apps/hubspot", {
      method: "PATCH",
      body: { connected: false },
    });
    assert.equal(disconnected.status, 200);
    const hubspot = disconnected.json.workspace.apps.find((a: any) => a.id === "hubspot");
    assert.equal(hubspot.connected, false);
    const agent = disconnected.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(!agent.apps.includes("hubspot"));

    const reconnected = await api("/api/workspace/apps/hubspot", {
      method: "PATCH",
      body: { connected: true },
    });
    const restored = reconnected.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(restored.apps.includes("hubspot"));

    const removed = await api("/api/workspace/agents/content-strategist/apps", {
      method: "PATCH",
      body: { appId: "hubspot", allowed: false },
    });
    assert.equal(removed.status, 200);
    const afterRemove = removed.json.workspace.agents.find((a: any) => a.id === "content-strategist");
    assert.ok(!afterRemove.apps.includes("hubspot"));
  });

  it("serves app configuration metadata, assets, and workspace secrets", async () => {
    const manifest = await api("/api/integrations/manifest");
    assert.equal(manifest.status, 200, JSON.stringify(manifest.json));
    const ids = manifest.json.integrations.map((item: any) => item.id);
    for (const appId of ["hubspot", "slack", "github", "ftp", "openai", "twilio", "elevenlabs", "runway", "browser"]) {
      assert.ok(ids.includes(appId), `manifest missing ${appId}`);
    }
    const hubspotItem = manifest.json.integrations.find((item: any) => item.id === "hubspot");
    assert.match(hubspotItem.module, /^\/integrations\/hubspot\//);

    const moduleRes = await fetch(`${BASE}${hubspotItem.module}`);
    assert.equal(moduleRes.status, 200);
    assert.match(await moduleRes.text(), /teamSettings/);

    for (const [appId, fieldKey] of [["ftp", "FTP_HOST"], ["github", "GITHUB_TOKEN"]]) {
      const item = manifest.json.integrations.find((entry: any) => entry.id === appId);
      const res = await fetch(`${BASE}${item.module}`);
      assert.equal(res.status, 200);
      assert.match(await res.text(), new RegExp(fieldKey));
    }

    const registryRes = await fetch(`${BASE}/core/integration-registry.js`);
    assert.equal(registryRes.status, 200);
    assert.match(await registryRes.text(), /renderTeamAppConfigHtml/);

    const before = await api("/api/workspace/app-secrets");
    assert.equal(before.status, 200, JSON.stringify(before.json));
    assert.equal(before.json.secrets.HUBSPOT_ACCESS_TOKEN, false);
    assert.equal(before.json.secrets.GITHUB_TOKEN, false);
    assert.equal(before.json.secrets.FTP_HOST, false);

    const saved = await api("/api/team-settings/secrets", {
      method: "PUT",
      body: { HUBSPOT_ACCESS_TOKEN: "pat-test-token-123" },
    });
    assert.equal(saved.status, 200, JSON.stringify(saved.json));
    assert.equal(saved.json.configured.HUBSPOT_ACCESS_TOKEN, true);

    const afterSave = await api("/api/workspace/app-secrets");
    assert.equal(afterSave.status, 200);
    assert.equal(afterSave.json.secrets.HUBSPOT_ACCESS_TOKEN, true);
  });

  it("creates, updates, and deletes automations", async () => {
    const created = await api("/api/automations", {
      body: {
        name: "Weekly blog ideas",
        agent: "content-strategist",
        schedule: "Every Monday at 8:00",
        prompt: "List five blog ideas from the Brain.",
      },
    });
    assert.equal(created.status, 201, JSON.stringify(created.json));
    const aut = created.json.automation;
    assert.equal(aut.schedule, "Every Monday at 8:00");
    assert.ok(aut.next_run_at);

    const paused = await api(`/api/automations/${aut.id}`, {
      method: "PATCH",
      body: { enabled: false },
    });
    assert.equal(paused.status, 200);
    assert.equal(paused.json.automation.enabled, false);
    assert.equal(paused.json.automation.next_run_at, null);

    const removed = await api(`/api/automations/${aut.id}`, { method: "DELETE" });
    assert.equal(removed.status, 200);
    assert.ok(!removed.json.workspace.automations.some((a: any) => a.id === aut.id));
  });

  it("fires event automations through the events endpoint", async () => {
    const created = await api("/api/automations", {
      body: {
        name: "Dependabot triage",
        agent: "content-strategist",
        schedule: "On new GitHub Dependabot alert",
        prompt: "Summarize the alert.",
        enabled: false,
      },
    });
    assert.equal(created.status, 201);
    const noMatch = await api("/api/automations/events", {
      body: { event: "github.dependabot.alert" },
    });
    assert.equal(noMatch.status, 200);
    assert.equal(noMatch.json.matched, 0);
  });

  it("enforces the Agents plan agent limit", async () => {
    const third = await api("/api/workspace/agents", { body: { roleId: "sales-representative" } });
    assert.equal(third.status, 201, JSON.stringify(third.json));
    assert.equal(third.json.workspace.agents.length, 3);

    const fourth = await api("/api/workspace/agents", { body: { roleId: "software-engineer" } });
    assert.equal(fourth.status, 400);
    assert.equal(fourth.json.code, "agent_limit");

    const custom = await api("/api/workspace/agents/custom", {
      body: { name: "Overflow Agent", category: "Operations", description: "Should not be created." },
    });
    assert.equal(custom.status, 400);
    assert.equal(custom.json.code, "agent_limit");
  });

  it("enforces the agent limit when two hires race concurrently", async () => {
    const drop = await api("/api/workspace/agents/sales-representative", { method: "DELETE" });
    assert.equal(drop.status, 200, JSON.stringify(drop.json));
    assert.equal(drop.json.workspace.agents.length, 2);

    const [a, b] = await Promise.all([
      api("/api/workspace/agents", { body: { roleId: "sales-representative" } }),
      api("/api/workspace/agents", { body: { roleId: "software-engineer" } }),
    ]);
    assert.deepEqual([a.status, b.status].sort(), [201, 400]);
    const limited = a.status === 400 ? a : b;
    assert.equal(limited.json.code, "agent_limit");

    const boot = await api("/api/bootstrap");
    assert.equal(boot.json.workspace.agents.length, 3);
  });

  it("repairs legacy workspaces that were stored with more than 3 agents", async () => {
    const boot = await api("/api/bootstrap");
    const wsId = boot.json.workspace.id;
    assert.ok(wsId);
    // Simulate a workspace created by an older build (Teams upgrade era).
    process.env.AGENTS_STATE_ROOT = stateDir;
    process.env.TEAMS_SECRETS_KEY = SECRETS_KEY;
    const store = await import("../lib/store.js");
    const legacy = store.readWorkspace(wsId);
    assert.ok(legacy);
    legacy.agents.push("product-manager");
    store.writeWorkspace(legacy);
    assert.equal(store.readWorkspace(wsId)!.agents.length, 4);

    const repaired = await api("/api/bootstrap");
    assert.equal(repaired.status, 200);
    assert.equal(repaired.json.workspace.agents.length, 3);
    assert.ok(!repaired.json.workspace.agents.some((a: any) => a.id === "product-manager"));
    assert.equal(store.readWorkspace(wsId)!.agents.length, 3);
    assert.ok(
      store.readWorkspace(wsId)!.activity.some((entry) => /over the 3-agent limit/.test(entry.text)),
    );

    const again = await api("/api/workspace/agents", { body: { roleId: "product-manager" } });
    assert.equal(again.status, 400);
    assert.equal(again.json.code, "agent_limit");
  });

  it("logs out and revokes the session", async () => {
    const out = await api("/api/auth/logout", { method: "POST", body: {} });
    assert.equal(out.status, 200);
    const after = await api("/api/bootstrap");
    assert.equal(after.status, 401);
  });

  it("onboards a new account with a Sintra-style custom agent from scratch", async () => {
    const reg = await api("/api/auth/register", {
      body: { username: "solo", password: "supersecret123", name: "Solo", workspaceName: "Solo Studio" },
      useCookie: false,
    });
    assert.equal(reg.status, 201, JSON.stringify(reg.json));
    const onboarded = await api("/api/workspace/onboarding", {
      body: {
        agents: ["__custom_0"],
        customAgents: [
          {
            name: "Nova Writer",
            category: "Marketing",
            description: "Writes sharp B2B copy.",
            instructions: "You are Nova. Write in short, punchy sentences.",
            apps: ["hubspot"],
          },
        ],
      },
    });
    assert.equal(onboarded.status, 200, JSON.stringify(onboarded.json));
    const ws = onboarded.json.workspace;
    assert.equal(ws.agents.length, 1);
    assert.equal(ws.agents[0].name, "Nova Writer");
    assert.equal(ws.agents[0].custom, true);
    assert.equal(ws.automations.length, 1);
    assert.equal(ws.plan, "agents");
    assert.equal(ws.teamChatAvailable, undefined);

    const chat = await api(`/api/agents/${ws.agents[0].id}/chat`);
    assert.equal(chat.status, 200, JSON.stringify(chat.json));
  });
});
