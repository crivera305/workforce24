import assert from "node:assert/strict";
import { existsSync, readFileSync, statSync } from "node:fs";
import { createServer, type Server } from "node:http";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";
import {
  assertNoSecretsInConfig,
  getAppCredentialStatus,
  memberAppCredentialsPath,
  redactSecrets,
  resolveAppCredential,
  saveAppCredentials,
} from "../bot/lib/app-credentials.js";
import {
  createBuilderSession,
  deleteBuilderSession,
  getBuilderSession,
  listBuilderSessions,
  sendBuilderMessage,
} from "../bot/lib/builder-agent.js";
import {
  readDeclarativeApp,
  runDeclarativeAppAction,
  saveTeamDeclarativeApp,
  testDeclarativeAppConnection,
} from "../bot/lib/declarative-app.js";
import { createMember, createWorkflow } from "../bot/lib/org.js";
import {
  allProvidersCatalog,
  createOrganization,
  deleteOrganization,
  updateOrganization,
} from "../bot/lib/team-settings.js";
import { PROVIDER_IDS, PROVIDER_REGISTRY } from "../bot/lib/providers.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import { runWorkflowSteps } from "../bot/lib/workflow-steps.js";

const TEST_TEAM_ID = `test-builder-${Date.now()}`;
const TEAM_SECRET = "super_secret_team_token_987654321";
const MEMBER_SECRET = "super_secret_member_token_123456789";

let mockServer: Server;
let mockBaseUrl = "";
let lastAuthHeader = "";
let lastReceivedBody = "";

before(async () => {
  createOrganization({
    id: TEST_TEAM_ID,
    name: "Test Builder Org",
    description: "Temporary org for declarative app + runtime credential tests",
  });

  mockServer = createServer((req, res) => {
    lastAuthHeader = String(req.headers.authorization || "");
    const chunks: Buffer[] = [];
    req.on("data", (c) => chunks.push(Buffer.from(c)));
    req.on("end", () => {
      lastReceivedBody = Buffer.concat(chunks).toString("utf8");
      if (req.url === "/v1/me") {
        if (lastAuthHeader !== `Bearer ${TEAM_SECRET}` && lastAuthHeader !== `Bearer ${MEMBER_SECRET}`) {
          res.writeHead(401, { "content-type": "application/json" });
          res.end(JSON.stringify({ error: `bad token ${lastAuthHeader}` }));
          return;
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            account: {
              id: "acct_42",
              scope: lastAuthHeader.includes(MEMBER_SECRET) ? "member" : "team",
            },
          }),
        );
        return;
      }

      if (req.url === "/v1/items" && req.method === "POST") {
        const body = JSON.parse(lastReceivedBody || "{}") as { title?: string };
        res.writeHead(201, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            item: {
              id: "itm_99",
              title: body.title || "",
              used_scope: lastAuthHeader.includes(MEMBER_SECRET) ? "member" : "team",
            },
          }),
        );
        return;
      }

      if (req.url === "/v1/echo-error") {
        res.writeHead(500, { "content-type": "text/plain" });
        res.end(`upstream failed with secret ${TEAM_SECRET}`);
        return;
      }

      res.writeHead(404);
      res.end("not found");
    });
  });

  await new Promise<void>((resolve) => {
    mockServer.listen(0, "127.0.0.1", () => {
      const addr = mockServer.address();
      assert.ok(addr && typeof addr === "object");
      mockBaseUrl = `http://127.0.0.1:${addr.port}`;
      resolve();
    });
  });
});

after(async () => {
  await new Promise<void>((resolve) => mockServer.close(() => resolve()));
  try {
    deleteOrganization(TEST_TEAM_ID);
  } catch {
    // already removed
  }
});

describe("declarative integrations and runtime credential separation", () => {
  it("stores shareable app config in team/ with zero secrets and credentials strictly in runtime/", async () => {
    await withTeam(TEST_TEAM_ID, async () => {
      const saved = saveTeamDeclarativeApp({
        id: "mock-crm",
        name: "Mock CRM",
        description: "Test declarative REST app",
        integration: {
          kind: "rest",
          base_url: mockBaseUrl,
          credentials: [
            { key: "api_key", label: "API Key", secret: true, scope: "team", required: true },
            { key: "region", label: "Region", secret: false, scope: "team", required: false },
          ],
          auth: { type: "bearer", secret_key: "api_key" },
          test_action: "who_am_i",
          actions: {
            who_am_i: {
              label: "Who am I",
              method: "GET",
              path: "/v1/me",
              extract: { account_id: "account.id", auth_scope: "account.scope" },
            },
            create_item: {
              label: "Create Item",
              method: "POST",
              path: "/v1/items",
              inputs: [{ key: "title", label: "Title", required: true }],
              body: { title: "{{input.title}}" },
              extract: { item_id: "item.id", used_scope: "item.used_scope" },
            },
            trigger_error: {
              label: "Trigger Error",
              method: "GET",
              path: "/v1/echo-error",
            },
          },
        },
      });

      assert.equal(saved.id, "mock-crm");
      const configPath = join(teamPaths().appsRoot, "mock-crm", "app.yaml");
      assert.equal(existsSync(configPath), true);

      // Save credentials strictly into runtime/
      saveAppCredentials({
        appId: "mock-crm",
        values: { api_key: TEAM_SECRET, region: "us-east" },
        scope: "team",
      });

      // Verify config file never contains the secret
      const configYaml = readFileSync(configPath, "utf8");
      assert.equal(configYaml.includes(TEAM_SECRET), false);

      // Verify secrets file lives under runtime/ with 0600 permissions
      const secretsFile = teamPaths().secretsPath;
      assert.equal(existsSync(secretsFile), true);
      assert.equal(statSync(secretsFile).mode & 0o777, 0o600);

      // Verify public status masks secret values but exposes non-secret display values
      const status = getAppCredentialStatus("mock-crm", saved.integration.credentials);
      assert.equal(status.ready, true);
      const apiKeyField = status.fields.find((f) => f.key === "api_key");
      const regionField = status.fields.find((f) => f.key === "region");
      assert.equal(apiKeyField?.configured, true);
      assert.equal(apiKeyField?.value, undefined);
      assert.equal(regionField?.configured, true);
      assert.equal(regionField?.value, "us-east");

      // Connection test uses runtime credentials
      const testRes = await testDeclarativeAppConnection({ appId: "mock-crm" });
      assert.equal(testRes.ok, true);
      assert.equal(testRes.status, 200);
      assert.equal(testRes.extracted.account_id, "acct_42");
      assert.equal(testRes.extracted.auth_scope, "team");

      // Error responses are redacted so secrets never leak to UI/LLM
      const errRes = await runDeclarativeAppAction({
        appId: "mock-crm",
        action: "trigger_error",
      });
      assert.equal(errRes.ok, false);
      assert.equal(errRes.text.includes(TEAM_SECRET), false);
      assert.equal(errRes.text.includes("[REDACTED]"), true);
    });
  });

  it("supports per-member runtime credentials overriding team defaults and executes app.action workflow steps", async () => {
    await withTeam(TEST_TEAM_ID, async () => {
      await createMember({
        id: "triage-bot",
        name: "Triage Bot",
        description: "Test member",
        provider: "openai",
        model: "gpt-4.1-mini",
        apps: ["mock-crm"],
      });

      saveAppCredentials({
        appId: "mock-crm",
        values: { api_key: MEMBER_SECRET },
        scope: "member",
        memberId: "triage-bot",
      });

      const memberCredPath = memberAppCredentialsPath("triage-bot", "mock-crm");
      assert.equal(existsSync(memberCredPath), true);
      assert.equal(statSync(memberCredPath).mode & 0o777, 0o600);

      const resolved = resolveAppCredential("mock-crm", "api_key", "triage-bot");
      assert.equal(resolved?.source, "member");
      assert.equal(resolved?.value, MEMBER_SECRET);

      const wf = createWorkflow({
        name: "Create CRM Item",
        description: "Calls declarative app.action",
        members: ["triage-bot"],
        inputs: [{ key: "subject", label: "Subject", required: true }],
        steps: [
          {
            name: "Create item in Mock CRM",
            type: "app.action",
            config: {
              app_id: "mock-crm",
              action: "create_item",
              params_json: '{"title": "{{input.subject}}"}',
            },
          },
          {
            name: "Format summary",
            type: "set_value",
            config: {
              value: "Created {{steps.1.output.item_id}} via {{steps.1.output.used_scope}}",
            },
          },
        ],
      });

      const run = await runWorkflowSteps({
        workflowId: wf.id,
        input: { subject: "Fix billing webhook" },
        executingMemberId: "triage-bot",
      });

      assert.equal(run.ok, true);
      assert.equal(run.results.length, 2);
      assert.equal((run.results[1].output as { value?: string }).value, "Created itm_99 via member");
    });
  });

  it("blocks literal secrets from being written into shareable app or workflow configs", async () => {
    await withTeam(TEST_TEAM_ID, async () => {
      // Literal known token prefix rejected
      assert.throws(
        () =>
          saveTeamDeclarativeApp({
            id: "bad-app",
            name: "Bad App",
            integration: {
              kind: "rest",
              base_url: "https://api.example.com",
              credentials: [],
              auth: { type: "none" },
              actions: {
                ping: {
                  method: "GET",
                  path: "/ping",
                  headers: { Authorization: "Bearer sk-proj-abcdefghijklmnopqrstuvwxyz123456" },
                },
              },
            },
          }),
        /Refusing to save/,
      );

      // Existing runtime secret value rejected if embedded in workflow config
      assert.throws(
        () =>
          createWorkflow({
            name: "Leaky Workflow",
            steps: [
              {
                name: "Bad step",
                type: "set_value",
                config: { value: `leaked ${TEAM_SECRET}` },
              },
            ],
          }),
        /Refusing to save a runtime secret value/,
      );

      assert.equal(readDeclarativeApp("bad-app"), null);
      assert.equal(redactSecrets(`token=${TEAM_SECRET}`), "token=[REDACTED]");
      assert.throws(
        () => assertNoSecretsInConfig({ headers: { "x-api-key": "literal-key-123" } }),
        /Refusing to save literal credential/,
      );
    });
  });

  it("manages builder sessions strictly in runtime/ and blocks secrets pasted into builder chat", async () => {
    await withTeam(TEST_TEAM_ID, async () => {
      const session = createBuilderSession({ title: "Support Triage Build" });
      assert.ok(session.id.startsWith("bld-"));
      assert.equal(listBuilderSessions().some((s) => s.id === session.id), true);
      assert.equal(getBuilderSession(session.id).title, "Support Triage Build");

      await assert.rejects(
        () =>
          sendBuilderMessage({
            sessionId: session.id,
            message: "Here is my key: ghp_1234567890abcdefghij1234567890",
          }),
        /Refusing to save GitHub token/,
      );

      deleteBuilderSession(session.id);
      assert.equal(listBuilderSessions().some((s) => s.id === session.id), false);

      // Restrict team to only "local" and confirm disabled providers are rejected.
      updateOrganization({
        settings: {
          default_provider: "local",
          enabled_providers: ["local"],
        },
      });
      assert.throws(
        () => createBuilderSession({ title: "Disallowed Provider", provider: "openai" }),
        /disabled in Team Settings/,
      );
      const localSession = createBuilderSession({ title: "Allowed Local", provider: "local" });
      assert.equal(localSession.provider, "local");
      deleteBuilderSession(localSession.id);

      // Single provider registry matches the exported API catalog 1-to-1.
      const apiProviders = allProvidersCatalog();
      assert.deepEqual(
        apiProviders.map((p) => p.id),
        [...PROVIDER_IDS],
      );
      assert.equal(apiProviders.length, PROVIDER_REGISTRY.length);
    });
  });
});
