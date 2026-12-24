import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { teamPaths, withTeam } from "../bot/lib/paths.js";
import {
  createWorkflow,
  duplicateMember,
  readMember,
  updateMember,
} from "../bot/lib/team.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";
import { loginUi, startUiServer, waitForHealthy } from "./ui-server-support.js";

function seedMember(teamId: string, id: string, name: string): void {
  const dir = join(teamPaths(teamId).membersRoot, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "member.yaml"),
    [
      `id: ${id}`,
      `name: ${name}`,
      "description: Webhook test member",
      "category: Support",
      "language: en",
      "provider: cursor",
      "model: auto",
      "apps: []",
      "skills: []",
      "",
    ].join("\n"),
    "utf8",
  );
  writeFileSync(
    join(dir, "permissions.yaml"),
    ["tools: []", "workflows: []", "members: []", "knowledge: []", ""].join("\n"),
    "utf8",
  );
}

describe("member webhook default-disabled toggle", () => {
  const TEAM = createMaterializedTempTeam("member-wh");
  const MEMBER = "gate-member";
  seedMember(TEAM, MEMBER, "Gate Member");
  let workflowId = "";
  withTeam(TEAM, () => {
    workflowId = createWorkflow({
      name: "Team: Webhook Probe",
      members: [MEMBER],
      steps: [],
    }).id;
  });

  after(() => {
    removeTempTeam(TEAM);
  });

  it("defaults disabled, persists an explicit enable, and resets on duplicate", async () => {
    const initial = withTeam(TEAM, () => readMember(MEMBER));
    assert.equal(initial.webhook_enabled, undefined);

    await withTeam(TEAM, () => updateMember(MEMBER, { webhook_enabled: true }));
    assert.equal(withTeam(TEAM, () => readMember(MEMBER)).webhook_enabled, true);

    const clone = await withTeam(TEAM, () => duplicateMember(MEMBER, { id: "gate-member-copy" }));
    assert.equal(clone.webhook_enabled, false);
    assert.equal(withTeam(TEAM, () => readMember("gate-member-copy")).webhook_enabled, false);

    await withTeam(TEAM, () => updateMember(MEMBER, { webhook_enabled: false }));
    assert.equal(withTeam(TEAM, () => readMember(MEMBER)).webhook_enabled, false);
  });

  it("fails closed until the toggle is enabled and webhook authentication is configured", async () => {
    // Leave the member webhook enabled so the startup audit must warn about
    // the missing secret, then verify requests are rejected until auth is set.
    await withTeam(TEAM, () => updateMember(MEMBER, { webhook_enabled: true }));
    const stateRoot = mkdtempSync(join(tmpdir(), "teams-member-webhook-"));
    const server = await startUiServer({
      stateRoot,
      key: randomBytes(32).toString("base64"),
    });
    const base = `http://127.0.0.1:${server.port}`;
    const workflowUrl = `${base}/api/webhooks/team/${TEAM}/members/${MEMBER}/workflows/${workflowId}`;
    try {
      await waitForHealthy(server);
      const cookie = await loginUi(server.port);
      assert.match(server.logs(), /webhook\.auth_unconfigured/);

      // Fail closed: no secret configured means every unauthenticated request
      // is rejected before member/workflow lookup.
      const chatNoAuth = await fetch(`${base}/api/webhooks/team/${TEAM}/members/${MEMBER}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ message: "ping" }),
      });
      assert.equal(chatNoAuth.status, 401);
      const chatNoAuthBody = (await chatNoAuth.json()) as { code?: string; error?: string };
      assert.equal(chatNoAuthBody.code, "webhook_auth_not_configured");
      assert.match(String(chatNoAuth.headers.get("www-authenticate") || ""), /Bearer/);

      // Provider webhook adapters also fail closed when no signing secret is set.
      const providerNoAuth = await fetch(workflowUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "elevenlabs-signature": "t=1,v0=deadbeef",
        },
        body: JSON.stringify({ type: "post_call_transcription", data: {} }),
      });
      assert.equal(providerNoAuth.status, 401);
      const providerNoAuthBody = (await providerNoAuth.json()) as { error?: string };
      assert.match(
        String(providerNoAuthBody.error || ""),
        /webhook authentication is not configured/i,
      );

      // Generate a team bearer secret through the portal admin API.
      const rotate = await fetch(`${base}/api/team/${TEAM}/team-settings/webhook-secret/rotate`, {
        method: "POST",
        headers: { cookie },
      });
      assert.equal(rotate.status, 200);
      const rotated = (await rotate.json()) as { secret?: string };
      const secret = String(rotated.secret || "");
      assert.ok(secret.length > 16);

      // Disabled target rejects even with a valid bearer token (generic 404).
      const disable = await fetch(`${base}/api/team/${TEAM}/members/${MEMBER}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ webhook_enabled: false }),
      });
      assert.equal(disable.status, 200);
      const workflowDisabled = await fetch(workflowUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({ ping: true }),
      });
      assert.equal(workflowDisabled.status, 404);
      assert.equal(((await workflowDisabled.json()) as { error?: string }).error, "Not found.");

      // Missing or wrong bearer tokens are rejected once a secret is configured.
      const missingBearer = await fetch(workflowUrl, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ ping: true }),
      });
      assert.equal(missingBearer.status, 401);
      const wrongBearer = await fetch(workflowUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: "Bearer wrong-token-value",
        },
        body: JSON.stringify({ ping: true }),
      });
      assert.equal(wrongBearer.status, 401);

      // Clicking the toggle calls PATCH /api/team/:teamId/members/:id with webhook_enabled: true.
      const toggle = await fetch(`${base}/api/team/${TEAM}/members/${MEMBER}`, {
        method: "PATCH",
        headers: { "content-type": "application/json", cookie },
        body: JSON.stringify({ webhook_enabled: true }),
      });
      assert.equal(toggle.status, 200);
      const toggleBody = (await toggle.json()) as { member?: { webhook_enabled?: boolean } };
      assert.equal(toggleBody.member?.webhook_enabled, true);

      const workflowEnabled = await fetch(workflowUrl, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({ ping: true }),
      });
      assert.equal(workflowEnabled.status, 200);
      const enabledBody = (await workflowEnabled.json()) as {
        ok?: boolean;
        workflow_id?: string;
      };
      assert.equal(enabledBody.ok, true);
      assert.equal(enabledBody.workflow_id, workflowId);

      // The member chat endpoint accepts the bearer token and reaches validation.
      const memberAuthed = await fetch(`${base}/api/webhooks/team/${TEAM}/members/${MEMBER}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${secret}`,
        },
        body: JSON.stringify({}),
      });
      assert.equal(memberAuthed.status, 400);
      assert.match(
        String(((await memberAuthed.json()) as { error?: string }).error || ""),
        /message/,
      );
    } finally {
      await server.stop();
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});
