import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { authorizePortalRequest, requestTeamScope } from "../ui/rbac.js";

describe("portal RBAC policy", () => {
  it("allows platform super admins full access everywhere", () => {
    for (const [method, path] of [
      ["GET", "/api/team"],
      ["POST", "/api/team"],
      ["DELETE", "/api/team/1"],
      ["GET", "/api/team-settings"],
      ["PATCH", "/api/team-settings"],
      ["POST", "/api/auth/users"],
      ["DELETE", "/api/auth/users/admin"],
      ["GET", "/api/team/1/team-settings/files"],
      ["POST", "/api/team/1/catalog/apps"],
      ["PUT", "/api/team/1/team-settings/secrets"],
      ["POST", "/api/catalog/apps"],
      ["GET", "/api/platform/integrations"],
      ["POST", "/api/platform/integrations/composio"],
    ]) {
      assert.deepEqual(
        authorizePortalRequest("team_admin", method, path, { superAdmin: true }),
        { allowed: true },
        `${method} ${path} should be allowed for the super admin`,
      );
    }
  });

  it("allows team admins full access within their team", () => {
    for (const [method, path] of [
      ["GET", "/api/team/1/team-settings"],
      ["PATCH", "/api/team/1/team-settings"],
      ["GET", "/api/team/1/team-settings/users"],
      ["POST", "/api/team/1/team-settings/users"],
      ["PATCH", "/api/team/1/team-settings/users/u1"],
      ["DELETE", "/api/team/1/team-settings/users/u1"],
      ["GET", "/api/team/1/team-settings/files"],
      ["PUT", "/api/team/1/team-settings/secrets"],
      ["POST", "/api/team/1/catalog/apps"],
      ["POST", "/api/team/1/workflows"],
      ["DELETE", "/api/team/1/members/eng"],
      ["PATCH", "/api/team/1"],
      ["GET", "/api/team/1/data-protection/status"],
    ]) {
      assert.deepEqual(
        authorizePortalRequest("team_admin", method, path),
        { allowed: true },
        `${method} ${path} should be allowed for team admins`,
      );
    }
  });

  it("restricts platform-level actions to super admins", () => {
    for (const [method, path] of [
      ["POST", "/api/team"],
      ["DELETE", "/api/team/1"],
      ["POST", "/api/auth/users"],
      ["GET", "/api/auth/users"],
      ["DELETE", "/api/auth/users/u1"],
      ["PATCH", "/api/team/1/auth/users/u1"],
      ["POST", "/api/catalog/apps"],
      ["PATCH", "/api/catalog/apps/slack"],
      ["PUT", "/api/team-settings/secrets"],
      ["GET", "/api/platform/integrations"],
      ["POST", "/api/platform/integrations/composio"],
      ["GET", "/api/team/1/platform/integrations"],
    ]) {
      const decision = authorizePortalRequest("team_admin", method, path);
      assert.equal(decision.allowed, false, `${method} ${path} should be denied for team admins`);
      if (!decision.allowed) {
        assert.equal(decision.status, 403);
        assert.equal(decision.code, "forbidden");
      }
    }
  });

  it("lets members read workspace data and perform member actions", () => {
    for (const [method, path] of [
      ["GET", "/api/team/1/members"],
      ["GET", "/api/team/1/executions"],
      ["GET", "/api/team/1/team-settings"],
      ["GET", "/api/auth/me"],
      ["GET", "/api/auth/sessions"],
      ["POST", "/api/auth/password"],
      ["POST", "/api/auth/mfa/enroll"],
      ["GET", "/api/team"],
      ["GET", "/api/catalog"],
      ["POST", "/api/team/1/members/eng/chats"],
      ["POST", "/api/team/1/members/eng/chats/c1/messages"],
      ["POST", "/api/team/1/members/eng/chats/attachments"],
      ["POST", "/api/team/1/members/eng/schedules/sch_abc/run"],
      ["POST", "/api/team/1/workflows/wf/run"],
      ["POST", "/api/team/1/workflows/wf/assist"],
      ["POST", "/api/team/1/workflows/wf/steps/step-1/test"],
      ["POST", "/api/team/1/tts"],
      ["POST", "/api/team/1/memory"],
      ["DELETE", "/api/team/1/memory/entry"],
    ]) {
      assert.deepEqual(
        authorizePortalRequest("member", method, path),
        { allowed: true },
        `${method} ${path} should be allowed for members`,
      );
    }
  });

  it("blocks members from administrative routes, reads, and mutations", () => {
    for (const [method, path] of [
      ["PATCH", "/api/team/1/team-settings"],
      ["PUT", "/api/team/1/team-settings/secrets"],
      ["POST", "/api/team/1/team-settings/webhook-secret/rotate"],
      ["GET", "/api/team/1/team-settings/files"],
      ["GET", "/api/team/1/team-settings/export"],
      ["GET", "/api/team/1/team-settings/users"],
      ["GET", "/api/team/1/data-protection/status"],
      ["PUT", "/api/team/1/data-protection/retention"],
      ["POST", "/api/team/1/data-protection/retention/run"],
      ["GET", "/api/team/1/data-protection/audit"],
      ["POST", "/api/team/1/data-protection/dsar/export"],
      ["POST", "/api/team/1/data-protection/dsar/erase"],
      ["POST", "/api/team/1/team-settings/users"],
      ["GET", "/api/auth/users"],
      ["POST", "/api/auth/users"],
      ["PATCH", "/api/auth/users/u1"],
      ["POST", "/api/team/1/catalog/apps"],
      ["POST", "/api/team/1/marketplace/apps/slack/install"],
      ["POST", "/api/team/1/members"],
      ["PATCH", "/api/team/1/members/eng"],
      ["DELETE", "/api/team/1/members/eng"],
      ["POST", "/api/team/1/workflows"],
      ["PATCH", "/api/team/1/workflows/wf"],
      ["DELETE", "/api/team/1/workflows/wf"],
      ["POST", "/api/team/1/knowledge-base/upload"],
      ["DELETE", "/api/team/1/knowledge-base/file"],
      ["POST", "/api/team/1/builder/sessions"],
      ["POST", "/api/team/1/executions"],
      ["POST", "/api/team"],
      ["DELETE", "/api/team/1"],
      ["PATCH", "/api/team/1/team-settings"],
    ]) {
      const decision = authorizePortalRequest("member", method, path);
      assert.equal(decision.allowed, false, `${method} ${path} should be denied for members`);
      if (!decision.allowed) {
        assert.equal(decision.status, 403);
        assert.equal(decision.code, "forbidden");
      }
    }
  });

  it("ignores the team prefix when matching policy rules", () => {
    assert.equal(
      authorizePortalRequest("member", "GET", "/api/team/1/team-settings/export").allowed,
      false,
    );
    assert.equal(
      authorizePortalRequest("member", "POST", "/api/team/acme/workflows/wf/run").allowed,
      true,
    );
  });

  it("resolves the team scope targeted by an API path", () => {
    assert.deepEqual(requestTeamScope("/api/team/1/members"), {
      teamId: "1",
      teamScoped: true,
    });
    assert.deepEqual(requestTeamScope("/api/team/acme/team-settings/users"), {
      teamId: "acme",
      teamScoped: true,
    });
    assert.deepEqual(requestTeamScope("/api/team/1"), { teamId: "1", teamScoped: true });
    assert.deepEqual(requestTeamScope("/api/team"), { teamId: null, teamScoped: false });
    assert.deepEqual(requestTeamScope("/api/team-settings/users"), {
      teamId: "1",
      teamScoped: true,
    });
    assert.deepEqual(requestTeamScope("/api/auth/me"), { teamId: null, teamScoped: false });
  });
});
