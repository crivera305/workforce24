import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { PortalUserStore, verifyPortalPassword } from "../bot/lib/portal-users.js";
import { totpCode } from "../bot/lib/totp.js";

const KEY = randomBytes(32).toString("base64");
const originalKey = process.env.TEAMS_SECRETS_KEY;
process.env.TEAMS_SECRETS_KEY = KEY;

after(() => {
  if (originalKey === undefined) delete process.env.TEAMS_SECRETS_KEY;
  else process.env.TEAMS_SECRETS_KEY = originalKey;
});

function tempStore(): { store: PortalUserStore; dir: string; usersPath: string } {
  const dir = mkdtempSync(join(tmpdir(), "teams-portal-users-"));
  const usersPath = join(dir, "auth", "users.json");
  return { store: new PortalUserStore({ usersPath }), dir, usersPath };
}

describe("portal user store", () => {
  it("bootstraps a single admin from env credentials and stores it encrypted", () => {
    const { store, dir, usersPath } = tempStore();
    try {
      const created = store.ensureBootstrapAdmin("Admin", "test-password");
      assert.ok(created);
      assert.equal(created.username, "admin");
      assert.equal(created.role, "team_admin");
      assert.equal(created.disabled, false);
      assert.equal(created.mfa_enabled, false);

      // A second boot does not recreate or overwrite stored credentials.
      assert.equal(store.ensureBootstrapAdmin("Admin", "another-password"), null);
      const ok = store.authenticate("ADMIN", "test-password");
      assert.equal(ok?.id, created.id);
      assert.equal(store.authenticate("admin", "another-password"), null);
      assert.equal(store.authenticate("admin", "wrong-password"), null);
      assert.equal(store.authenticate("nobody", "test-password"), null);

      // Password hashes are salted, never plaintext, and the file is encrypted.
      const raw = store.getById(created.id);
      assert.ok(raw);
      assert.ok(raw.password_hash.startsWith("scrypt$"));
      assert.equal(raw.password_hash.includes("test-password"), false);
      assert.equal(verifyPortalPassword(raw.password_hash, "test-password"), true);
      assert.equal(verifyPortalPassword(raw.password_hash, "nope"), false);
      const disk = readFileSync(usersPath, "utf8");
      assert.equal(disk.includes("test-password"), false);
      assert.equal(disk.includes("admin"), false);
      assert.equal(disk.includes("scrypt$"), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("promotes a pre-isolation bootstrap admin to super admin without changing its password", () => {
    const { store, dir } = tempStore();
    try {
      const legacy = store.create({
        username: "admin",
        password: "legacy-password-123",
        name: "Legacy Admin",
        email: "admin@local.test",
        role: "team_admin",
        teamId: "1",
      });
      assert.equal(legacy.super_admin, false);

      const promoted = store.ensureBootstrapAdmin("admin", "ignored-bootstrap-password");
      assert.ok(promoted);
      assert.equal(promoted.super_admin, true);
      assert.equal(promoted.role, "team_admin");
      assert.ok(store.authenticate("admin", "legacy-password-123"));
      assert.equal(store.authenticate("admin", "ignored-bootstrap-password"), null);
      // A subsequent boot leaves the already-promoted account unchanged.
      assert.equal(store.ensureBootstrapAdmin("admin", "ignored-bootstrap-password"), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("supports explicit bootstrap reset for recovery", () => {
    const { store, dir } = tempStore();
    try {
      store.ensureBootstrapAdmin("admin", "first-password-123");
      const reset = store.ensureBootstrapAdmin("admin", "second-password-456", { reset: true });
      assert.ok(reset);
      assert.equal(reset.role, "team_admin");
      assert.equal(store.authenticate("admin", "first-password-123"), null);
      assert.ok(store.authenticate("admin", "second-password-456"));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("creates, updates, and removes users while protecting the last admin", () => {
    const { store, dir } = tempStore();
    try {
      const admin = store.ensureBootstrapAdmin("admin", "test-password")!;
      assert.throws(
        () => store.create({ username: "eng", password: "short", name: "Eng" }),
        /at least 12/i,
      );
      assert.throws(
        () => store.create({ username: "admin", password: "long-enough-pass", email: "x@y.co" }),
        /already exists/i,
      );

      const member = store.create({
        username: "engineer",
        password: "long-enough-pass",
        name: "Engineer",
        email: "engineer@example.com",
        role: "member",
      });
      assert.equal(member.username, "engineer");
      assert.equal(member.email, "engineer@example.com");
      assert.equal(store.create({
        username: "second",
        password: "long-enough-pass",
        email: "second@example.com",
      }).username, "second");
      // duplicate email is rejected regardless of case
      assert.throws(
        () => store.create({
          username: "third",
          password: "long-enough-pass",
          email: "Engineer@Example.com",
        }),
        /email/i,
      );

      const promoted = store.update(member.id, { role: "team_admin", name: "Principal" });
      assert.equal(promoted.role, "team_admin");
      assert.equal(promoted.name, "Principal");

      // The only remaining admin cannot be demoted, disabled, or deleted.
      store.update(member.id, { role: "member" });
      assert.throws(() => store.update(admin.id, { role: "member" }), /team_admin/);
      assert.throws(() => store.update(admin.id, { disabled: true }), /team_admin/);
      assert.throws(() => store.remove(admin.id), /team_admin/);
      assert.throws(() => store.setPassword("missing", "long-enough-pass"), /Unknown user/i);

      // With a second active admin, the first can be demoted.
      store.update(member.id, { role: "team_admin" });
      assert.equal(store.update(admin.id, { role: "member" }).role, "member");
      // The promoted member is now the only active admin and cannot be removed.
      assert.throws(() => store.remove(member.id), /team_admin/);
      store.update(admin.id, { role: "team_admin" });
      assert.equal(store.remove(member.id).id, member.id);
      assert.equal(store.getById(member.id), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("isolates team memberships per team and scopes summaries to one team", () => {
    const { store, dir } = tempStore();
    try {
      const admin = store.ensureBootstrapAdmin("admin", "test-password")!;
      assert.equal(admin.super_admin, true);
      assert.equal(store.isSuperAdmin(admin.id), true);
      // Super admins can administer any team even without an explicit membership.
      assert.equal(store.getTeamRole(admin.id, "any-team"), "team_admin");

      const member = store.create({
        username: "scoped-member",
        password: "long-enough-pass",
        name: "Scoped Member",
        email: "scoped-member@example.com",
        role: "member",
        teamId: "alpha",
      });
      assert.deepEqual(member.teams, [{ team_id: "alpha", role: "member" }]);
      assert.equal(store.getTeamRole(member.id, "alpha"), "member");
      assert.equal(store.getTeamRole(member.id, "beta"), null);

      const betaAdmin = store.create({
        username: "beta-admin",
        password: "long-enough-pass",
        name: "Beta Admin",
        email: "beta-admin@example.com",
        role: "team_admin",
        teamId: "beta",
      });

      assert.deepEqual(
        store.listTeamMembers("alpha").map((user) => user.username),
        ["scoped-member"],
      );
      assert.deepEqual(
        store.listTeamMembers("beta").map((user) => user.username),
        ["beta-admin"],
      );
      // Team-scoped summaries hide memberships in other teams.
      const alphaScoped = store.getTeamMemberSummary(betaAdmin.id, "alpha");
      assert.equal(alphaScoped, null);
      const betaScoped = store.getTeamMemberSummary(betaAdmin.id, "beta")!;
      assert.deepEqual(betaScoped.teams, [{ team_id: "beta", role: "team_admin" }]);
      assert.equal(betaScoped.role, "team_admin");

      // Role changes are scoped to one team only.
      const promoted = store.updateTeamUser(member.id, "alpha", { role: "team_admin" });
      assert.equal(promoted.role, "team_admin");
      assert.deepEqual(store.getSummary(member.id)?.teams, [
        { team_id: "alpha", role: "team_admin" },
      ]);

      // Removing a user from their only team deletes the orphaned account.
      const removed = store.removeTeamMembership(member.id, "alpha");
      assert.equal(removed.deleted, true);
      assert.equal(store.getById(member.id), null);
      assert.equal(store.authenticate("scoped-member", "long-enough-pass"), null);

      // Removing a team removes its memberships without deleting the super admin.
      store.removeTeamMemberships("beta");
      assert.deepEqual(store.listTeamMembers("beta"), []);
      assert.equal(store.getById(betaAdmin.id), null);
      assert.ok(store.getById(admin.id));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("persists across store instances and updates passwords", () => {
    const { store, dir, usersPath } = tempStore();
    try {
      const user = store.create({
        username: "alice",
        password: "initial-password-1",
        name: "Alice",
        email: "alice@example.com",
      });
      store.setPassword(user.id, "updated-password-2");
      const reopened = new PortalUserStore({ usersPath });
      assert.equal(reopened.authenticate("alice", "initial-password-1"), null);
      assert.equal(reopened.authenticate("alice", "updated-password-2")?.id, user.id);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("enrolls, confirms, verifies, and disables TOTP MFA with recovery codes", () => {
    const { store, dir } = tempStore();
    try {
      const user = store.create({
        username: "mfa-user",
        password: "long-enough-pass",
        name: "MFA User",
      });
      assert.equal(user.mfa_enabled, false);
      const enrollment = store.beginMfaEnrollment(user.id);
      assert.match(enrollment.secret, /^[A-Z2-7]{32}$/);
      assert.match(enrollment.otpauth_url, /^otpauth:\/\/totp\//);
      assert.equal(store.getSummary(user.id)?.mfa_enabled, false);
      assert.throws(() => store.confirmMfaEnrollment(user.id, "000000"), /Invalid/i);

      const code = totpCode(enrollment.secret, Date.now());
      const confirmed = store.confirmMfaEnrollment(user.id, code);
      assert.equal(confirmed.recovery_codes.length, 8);
      assert.equal(store.getSummary(user.id)?.mfa_enabled, true);

      assert.equal(store.verifyMfa(user.id, totpCode(enrollment.secret, Date.now())).ok, true);
      assert.equal(store.verifyMfa(user.id, "000000").ok, false);

      const recovery = confirmed.recovery_codes[0];
      const first = store.verifyMfa(user.id, recovery);
      assert.equal(first.ok, true);
      assert.equal(first.used_recovery, true);
      assert.equal(store.verifyMfa(user.id, recovery).ok, false);

      const disabled = store.disableMfa(user.id);
      assert.equal(disabled.mfa_enabled, false);
      assert.equal(store.verifyMfa(user.id, totpCode(enrollment.secret, Date.now())).ok, false);

      // Admin reset clears a pending enrollment too.
      store.beginMfaEnrollment(user.id);
      assert.equal(store.getSummary(user.id)?.mfa_pending, true);
      assert.equal(store.resetMfa(user.id).mfa_pending, false);
      assert.equal(store.resetMfa(user.id).mfa_enabled, false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
