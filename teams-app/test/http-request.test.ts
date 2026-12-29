import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, describe, it } from "node:test";
import { isKnownWorkflowStepType } from "../bot/lib/app-metadata.js";
import { withTeam } from "../bot/lib/paths.js";
import { createWorkflow } from "../bot/lib/team.js";
import { createTeam, deleteTeam, updateTeamSecrets } from "../bot/lib/team-settings.js";
import { runWorkflowSteps, workflowStepTypes } from "../bot/lib/workflow-steps.js";

type MockServer = {
  url: string;
  close: () => Promise<void>;
};

async function readBody(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of req) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString("utf8");
}

async function startMockServer(): Promise<MockServer> {
  const sendJson = (res: ServerResponse, status: number, body: unknown) => {
    res.writeHead(status, { "Content-Type": "application/json", "X-Mock": "yes" });
    res.end(JSON.stringify(body));
  };
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    if (url.pathname === "/status/404") {
      sendJson(res, 404, { error: "not found" });
      return;
    }
    if (url.pathname === "/slow") {
      await new Promise((resolve) => setTimeout(resolve, 400));
      sendJson(res, 200, { slow: true });
      return;
    }
    const rawBody = await readBody(req);
    let parsedBody: unknown = rawBody;
    if (rawBody) {
      try {
        parsedBody = JSON.parse(rawBody);
      } catch {
        parsedBody = rawBody;
      }
    }
    const queryAll = Object.fromEntries(
      [...new Set(url.searchParams.keys())].map((key) => [key, url.searchParams.getAll(key)]),
    );
    sendJson(res, 200, {
      ok: true,
      method: req.method,
      path: url.pathname,
      query: Object.fromEntries(url.searchParams.entries()),
      query_all: queryAll,
      headers: req.headers,
      body: parsedBody,
      items: [{ id: "first", name: "Alpha" }],
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections?.();
        server.close(() => resolve());
      }),
  };
}

const TEAM_ID = `test-http-request-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;

function stepOutput(run: Awaited<ReturnType<typeof runWorkflowSteps>>, index: number) {
  return (run.results[index]?.output ?? {}) as Record<string, unknown>;
}

describe("built-in http.request workflow step", { concurrency: 1 }, () => {
  let server: MockServer;

  before(async () => {
    createTeam({ id: TEAM_ID, name: "HTTP Request Test Team" });
    server = await startMockServer();
  });

  after(async () => {
    await server.close();
    try {
      deleteTeam(TEAM_ID);
    } catch {
      // Already cleaned up.
    }
  });

  it("is a built-in core workflow step with request, auth, and response fields", () => {
    assert.equal(isKnownWorkflowStepType("http.request"), true);
    const def = workflowStepTypes().find((item) => item.type === "http.request");
    assert.ok(def, "missing http.request step type");
    for (const key of [
      "method",
      "url",
      "headers",
      "query",
      "body",
      "auth",
      "auth_secret",
      "auth_header",
      "auth_username",
      "response_path",
      "timeout_ms",
      "fail_on_error",
      "when",
    ]) {
      assert.ok(def.fields.some((field) => field.key === key), `missing field ${key}`);
    }
    const outputs = (def.outputs ?? []).map((output) => output.key);
    for (const key of [
      "status",
      "ok",
      "headers",
      "body",
      "text",
      "value",
      "url",
      "method",
      "duration_ms",
    ]) {
      assert.ok(outputs.includes(key), `missing output ${key}`);
    }
  });

  it("sends a templated GET with query parameters and extracts response_path", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: HTTP GET",
        steps: [
          {
            name: "Fetch item",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/echo?base=1`,
              query: '{"limit":"{{input.limit}}"}',
              headers: '{"X-Test":"{{input.tag}}"}',
              response_path: "items[0].id",
            },
          },
        ],
      });
      const run = await runWorkflowSteps({
        workflowId: workflow.id,
        input: { limit: "5", tag: "alpha" },
      });
      assert.equal(run.ok, true);
      const out = stepOutput(run, 0);
      assert.equal(out.status, 200);
      assert.equal(out.ok, true);
      assert.equal(out.method, "GET");
      assert.equal(out.value, "first");
      const body = out.body as Record<string, unknown>;
      assert.equal((body.query as Record<string, string>).base, "1");
      assert.equal((body.query as Record<string, string>).limit, "5");
      assert.equal((body.headers as Record<string, string>)["x-test"], "alpha");
    });
  });

  it("POSTs a JSON body built from workflow input and prior step output", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: HTTP POST",
        steps: [
          {
            name: "Prepare event",
            type: "set_value",
            config: { value: "deploy-{{input.ticket}}" },
          },
          {
            name: "Send event",
            type: "http.request",
            config: {
              method: "POST",
              url: `${server.url}/echo`,
              headers: '{"Content-Type":"application/json"}',
              body: '{"event":"deploy","ticket":"{{input.ticket}}","ref":"{{steps.1.output.value}}"}',
            },
          },
        ],
      });
      const run = await runWorkflowSteps({
        workflowId: workflow.id,
        input: { ticket: "T-42" },
      });
      assert.equal(run.ok, true);
      const out = stepOutput(run, 1);
      assert.equal(out.status, 200);
      const received = out.body as Record<string, unknown>;
      assert.equal(received.method, "POST");
      assert.equal((received.headers as Record<string, string>)["content-type"], "application/json");
      assert.deepEqual(received.body, {
        event: "deploy",
        ticket: "T-42",
        ref: "deploy-T-42",
      });
    });
  });

  it("supports multiple endpoints and per-step secret names (bearer, API key, basic) without logging secrets", async () => {
    await withTeam(TEAM_ID, async () => {
      updateTeamSecrets({
        ALPHA_TOKEN: "alpha-secret-token",
        BETA_KEY: "beta-secret-key",
        BASIC_PASS: "hunter2",
      });
      const workflow = createWorkflow({
        name: "Team: HTTP Multiple Auth",
        steps: [
          {
            name: "Call alpha",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/echo`,
              auth: "bearer",
              auth_secret: "ALPHA_TOKEN",
            },
          },
          {
            name: "Call beta",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/echo`,
              auth: "api_key",
              auth_secret: "BETA_KEY",
              auth_header: "X-Custom-Key",
            },
          },
          {
            name: "Call basic",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/echo`,
              auth: "basic",
              auth_username: "svc-user",
              auth_secret: "BASIC_PASS",
            },
          },
        ],
      });
      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, true);

      const alphaHeaders = (stepOutput(run, 0).body as Record<string, unknown>).headers as Record<
        string,
        string
      >;
      const betaHeaders = (stepOutput(run, 1).body as Record<string, unknown>).headers as Record<
        string,
        string
      >;
      const basicHeaders = (stepOutput(run, 2).body as Record<string, unknown>).headers as Record<
        string,
        string
      >;
      assert.equal(alphaHeaders.authorization, "Bearer alpha-secret-token");
      assert.equal(betaHeaders["x-custom-key"], "beta-secret-key");
      assert.equal(
        basicHeaders.authorization,
        `Basic ${Buffer.from("svc-user:hunter2").toString("base64")}`,
      );

      const serializedLogs = JSON.stringify(run.results.map((result) => result.logs));
      for (const secret of ["alpha-secret-token", "beta-secret-key", "hunter2"]) {
        assert.equal(serializedLogs.includes(secret), false, `log leaked ${secret}`);
      }
    });
  });

  it("resolves a secret name from an environment variable when not stored in team secrets", async () => {
    const envName = "TEAMS_TEST_HTTP_ENV_TOKEN";
    const previous = process.env[envName];
    process.env[envName] = "env-secret-token";
    try {
      await withTeam(TEAM_ID, async () => {
        const workflow = createWorkflow({
          name: "Team: HTTP Env Secret",
          steps: [
            {
              name: "Call with env secret",
              type: "http.request",
              config: {
                method: "GET",
                url: `${server.url}/echo`,
                auth: "bearer",
                auth_secret: envName,
              },
            },
          ],
        });
        const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
        assert.equal(run.ok, true);
        const headers = (stepOutput(run, 0).body as Record<string, unknown>).headers as Record<
          string,
          string
        >;
        assert.equal(headers.authorization, "Bearer env-secret-token");
      });
    } finally {
      if (previous === undefined) delete process.env[envName];
      else process.env[envName] = previous;
    }
  });

  it("fails clearly when the named auth secret is not configured", async () => {
    await withTeam(TEAM_ID, async () => {
      const workflow = createWorkflow({
        name: "Team: HTTP Missing Secret",
        steps: [
          {
            name: "Call with missing secret",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/echo`,
              auth: "bearer",
              auth_secret: "MISSING_HTTP_STEP_SECRET",
            },
          },
        ],
      });
      const run = await runWorkflowSteps({ workflowId: workflow.id, input: {} });
      assert.equal(run.ok, false);
      assert.equal(run.results[0].ok, false);
      assert.match(
        run.results[0].error ?? "",
        /Secret "MISSING_HTTP_STEP_SECRET" is not configured/,
      );
    });
  });

  it("honors fail_on_error and timeout_ms", async () => {
    await withTeam(TEAM_ID, async () => {
      const tolerant = createWorkflow({
        name: "Team: HTTP Tolerant 404",
        steps: [
          {
            name: "Allow 404",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/status/404`,
              fail_on_error: false,
            },
          },
        ],
      });
      const tolerantRun = await runWorkflowSteps({ workflowId: tolerant.id, input: {} });
      assert.equal(tolerantRun.ok, true);
      assert.equal(stepOutput(tolerantRun, 0).status, 404);
      assert.equal(stepOutput(tolerantRun, 0).ok, false);

      const strict = createWorkflow({
        name: "Team: HTTP Strict 404",
        steps: [
          {
            name: "Fail on 404",
            type: "http.request",
            config: { method: "GET", url: `${server.url}/status/404` },
          },
        ],
      });
      const strictRun = await runWorkflowSteps({ workflowId: strict.id, input: {} });
      assert.equal(strictRun.ok, false);
      assert.match(strictRun.results[0].error ?? "", /HTTP 404/);

      const slow = createWorkflow({
        name: "Team: HTTP Timeout",
        steps: [
          {
            name: "Timed request",
            type: "http.request",
            config: {
              method: "GET",
              url: `${server.url}/slow`,
              timeout_ms: "100",
            },
          },
        ],
      });
      const slowRun = await runWorkflowSteps({ workflowId: slow.id, input: {} });
      assert.equal(slowRun.ok, false);
      assert.match(slowRun.results[0].error ?? "", /timed out after 100 ms/);
    });
  });
});
