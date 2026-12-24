import { randomBytes } from "node:crypto";
import { readSecretJson, writeSecretJson } from "../bot/lib/secrets-store.js";

/**
 * Server-side portal session store. Sessions are opaque random identifiers
 * persisted (encrypted at rest with the secrets master key) under
 * `<state root>/auth/sessions.json`, so logout, disable, password change, and
 * admin revocation take effect immediately and survive process restarts.
 *
 * Each session enforces both an absolute TTL and an idle timeout; activity
 * slides the idle deadline forward without extending the absolute expiry.
 */

export type StoredPortalSession = {
  id: string;
  user_id: string;
  username: string;
  created_at: number;
  last_seen_at: number;
  expires_at: number;
  ip?: string;
  user_agent?: string;
};

export type PortalSessionStoreOptions = {
  filePath: string;
  ttlMs: number;
  idleTimeoutMs: number;
  now?: () => number;
};

const SESSION_ID_BYTES = 32;

export class PortalSessionStore {
  private readonly filePath: string;
  private readonly ttlMs: number;
  private readonly idleTimeoutMs: number;
  private readonly clock: () => number;
  private readonly sessions = new Map<string, StoredPortalSession>();
  private loaded = false;

  constructor(opts: PortalSessionStoreOptions) {
    this.filePath = opts.filePath;
    this.ttlMs = opts.ttlMs;
    this.idleTimeoutMs = opts.idleTimeoutMs;
    this.clock = opts.now ?? (() => Date.now());
  }

  private ensureLoaded(): void {
    if (this.loaded) return;
    this.loaded = true;
    const raw = readSecretJson<{ sessions?: unknown }>(this.filePath);
    const rows = Array.isArray(raw.sessions) ? raw.sessions : [];
    for (const row of rows) {
      if (!row || typeof row !== "object") continue;
      const s = row as Partial<StoredPortalSession>;
      if (
        typeof s.id !== "string" ||
        typeof s.user_id !== "string" ||
        typeof s.username !== "string" ||
        typeof s.created_at !== "number" ||
        typeof s.last_seen_at !== "number" ||
        typeof s.expires_at !== "number"
      ) {
        continue;
      }
      this.sessions.set(s.id, {
        id: s.id,
        user_id: s.user_id,
        username: s.username,
        created_at: s.created_at,
        last_seen_at: s.last_seen_at,
        expires_at: s.expires_at,
        ...(typeof s.ip === "string" ? { ip: s.ip } : {}),
        ...(typeof s.user_agent === "string" ? { user_agent: s.user_agent } : {}),
      });
    }
  }

  private persist(): void {
    writeSecretJson(this.filePath, {
      version: 1,
      sessions: [...this.sessions.values()],
    });
  }

  private isExpired(session: StoredPortalSession, now: number): boolean {
    return now >= session.expires_at || now - session.last_seen_at > this.idleTimeoutMs;
  }

  private pruneExpired(now: number): boolean {
    let changed = false;
    for (const [id, session] of this.sessions) {
      if (this.isExpired(session, now)) {
        this.sessions.delete(id);
        changed = true;
      }
    }
    return changed;
  }

  create(
    userId: string,
    username: string,
    meta: { ip?: string; userAgent?: string } = {},
    now = this.clock(),
  ): StoredPortalSession {
    this.ensureLoaded();
    this.pruneExpired(now);
    const session: StoredPortalSession = {
      id: randomBytes(SESSION_ID_BYTES).toString("base64url"),
      user_id: userId,
      username,
      created_at: now,
      last_seen_at: now,
      expires_at: now + this.ttlMs,
      ...(meta.ip ? { ip: meta.ip } : {}),
      ...(meta.userAgent ? { user_agent: meta.userAgent } : {}),
    };
    this.sessions.set(session.id, session);
    this.persist();
    return { ...session };
  }

  /** Validate a session, sliding its idle deadline forward. Returns null when invalid/expired. */
  get(sessionId: string, now = this.clock()): StoredPortalSession | null {
    this.ensureLoaded();
    const id = String(sessionId ?? "").trim();
    if (!id) return null;
    const session = this.sessions.get(id);
    if (!session) return null;
    if (this.isExpired(session, now)) {
      this.sessions.delete(id);
      this.persist();
      return null;
    }
    session.last_seen_at = now;
    this.persist();
    return { ...session };
  }

  revoke(sessionId: string, now = this.clock()): boolean {
    this.ensureLoaded();
    this.pruneExpired(now);
    const removed = this.sessions.delete(sessionId);
    if (removed) this.persist();
    return removed;
  }

  revokeUser(
    userId: string,
    opts: { exceptSessionId?: string; now?: number } = {},
  ): number {
    this.ensureLoaded();
    this.pruneExpired(opts.now ?? this.clock());
    let removed = 0;
    for (const [id, session] of this.sessions) {
      if (session.user_id !== userId) continue;
      if (opts.exceptSessionId && id === opts.exceptSessionId) continue;
      this.sessions.delete(id);
      removed += 1;
    }
    if (removed > 0) this.persist();
    return removed;
  }

  revokeAll(): void {
    this.ensureLoaded();
    if (this.sessions.size === 0) return;
    this.sessions.clear();
    this.persist();
  }

  listForUser(userId: string, now = this.clock()): StoredPortalSession[] {
    this.ensureLoaded();
    if (this.pruneExpired(now)) this.persist();
    return [...this.sessions.values()]
      .filter((session) => session.user_id === userId)
      .sort((a, b) => b.last_seen_at - a.last_seen_at)
      .map((session) => ({ ...session }));
  }

  prune(now = this.clock()): number {
    this.ensureLoaded();
    const before = this.sessions.size;
    if (this.pruneExpired(now)) this.persist();
    return before - this.sessions.size;
  }
}
