import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { PortalSessionStore } from "../ui/sessions.js";

const originalKey = process.env.TEAMS_SECRETS_KEY;
process.env.TEAMS_SECRETS_KEY = randomBytes(32).toString("base64");

after(() => {
  if (originalKey === undefined) delete process.env.TEAMS_SECRETS_KEY;
  else process.env.TEAMS_SECRETS_KEY = originalKey;
});

function tempStore(opts: { ttlMs?: number; idleTimeoutMs?: number } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "teams-sessions-"));
  const file = join(dir, "auth", "sessions.json");
  return {
    dir,
    file,
    store: new PortalSessionStore({
      filePath: file,
      ttlMs: opts.ttlMs ?? 60_000,
      idleTimeoutMs: opts.idleTimeoutMs ?? 10_000,
    }),
  };
}

describe("portal session store", () => {
  it("creates, validates, and persists sessions server-side", () => {
    const { store, dir, file } = tempStore();
    try {
      const now = 1_700_000_000_000;
      const session = store.create("user-1", "admin", { ip: "127.0.0.1", userAgent: "test" }, now);
      assert.ok(session.id.length >= 32);
      assert.equal(session.expires_at, now + 60_000);
      assert.equal(store.get(session.id, now + 1_000)?.user_id, "user-1");
      assert.equal(store.get("unknown-session", now), null);
      assert.equal(store.get("", now), null);

      // Sessions survive a restart (new store instance on the same file).
      const reopened = new PortalSessionStore({ filePath: file, ttlMs: 60_000, idleTimeoutMs: 10_000 });
      assert.equal(reopened.get(session.id, now + 2_000)?.user_id, "user-1");
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("expires sessions after the idle timeout and after the absolute TTL", () => {
    const { store, dir } = tempStore({ ttlMs: 100_000, idleTimeoutMs: 10_000 });
    try {
      const start = 1_700_000_000_000;
      const session = store.create("u1", "alice", {}, start);
      // Activity slides the idle window forward...
      assert.equal(store.get(session.id, start + 8_000)?.id, session.id);
      assert.equal(store.get(session.id, start + 15_000)?.id, session.id);
      // ...but not past the absolute expiry.
      assert.equal(store.get(session.id, start + 100_001), null);
      // Expired sessions are removed, not resurrected.
      assert.equal(store.get(session.id, start + 20_000), null);

      const idle = store.create("u2", "bob", {}, start);
      assert.equal(store.get(idle.id, start + 10_001), null);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("revokes a single session, all sessions for a user, or everything", () => {
    const { store, dir } = tempStore();
    try {
      const now = 1_700_000_000_000;
      const a1 = store.create("u1", "alice", {}, now);
      const a2 = store.create("u1", "alice", {}, now);
      const b1 = store.create("u2", "bob", {}, now);

      assert.equal(store.listForUser("u1", now + 1).length, 2);
      assert.equal(store.revoke(a1.id, now + 1), true);
      assert.equal(store.revoke(a1.id, now + 1), false);
      assert.equal(store.get(a1.id, now + 1), null);

      assert.equal(store.revokeUser("u1", { now: now + 1 }), 1);
      assert.equal(store.get(a2.id, now + 1), null);
      assert.equal(store.listForUser("u1", now + 1).length, 0);
      assert.ok(store.get(b1.id, now + 1));

      const b2 = store.create("u2", "bob", {}, now);
      assert.equal(store.revokeUser("u2", { exceptSessionId: b1.id, now: now + 1 }), 1);
      assert.ok(store.get(b1.id, now + 1));
      assert.equal(store.get(b2.id, now + 1), null);

      store.revokeAll();
      assert.equal(store.get(b1.id, now + 1), null);
      assert.equal(store.listForUser("u2", now + 1).length, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
