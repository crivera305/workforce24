import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { join } from "node:path";
import { DEFAULT_TEAM_ID, stateRoot } from "./paths.js";
import { readSecretJson, writeSecretJson } from "./secrets-store.js";
import {
  buildOtpauthUrl,
  DEFAULT_MFA_ISSUER,
  generateRecoveryCodes,
  generateTotpSecret,
  hashRecoveryCode,
  normalizeRecoveryCode,
  verifyTotp,
} from "./totp.js";

/**
 * Per-user portal accounts with salted scrypt password hashes, roles, disabled
 * state, and TOTP MFA. The store is encrypted at rest with the same master key
 * as team secrets (AES-256-GCM envelope, 0600 file in 0700 directories) and
 * lives outside the git checkout under `<state root>/auth/users.json`.
 */

export type PortalRole = "team_admin" | "member";

/**
 * A user's role inside one team. Portal accounts are global identities, but
 * authorization is granted per team through explicit memberships so that a
 * user created in one team cannot see or access any other team.
 */
export type PortalTeamMembership = {
  team_id: string;
  role: PortalRole;
};

export const MIN_PASSWORD_LENGTH = 12;
export const MAX_PASSWORD_LENGTH = 256;
export const MAX_PASSKEYS_PER_USER = 10;
const USERNAME_RE = /^[a-z0-9][a-z0-9._@-]{1,63}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const TEAM_ID_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SCRYPT_N = 16_384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const SCRYPT_KEYLEN = 64;

export type StoredPasskey = {
  /** WebAuthn credential ID (base64url). */
  id: string;
  /** COSE-encoded public key (base64url); the private key never leaves the device. */
  public_key: string;
  /** Signature counter for replay/cloning detection. */
  counter: number;
  transports?: string[];
  device_type?: "singleDevice" | "multiDevice";
  backed_up?: boolean;
  name: string;
  created_at: string;
  last_used_at?: string;
};

export type PortalPasskeySummary = {
  id: string;
  name: string;
  created_at: string;
  last_used_at: string | null;
  device_type: "singleDevice" | "multiDevice" | null;
  backed_up: boolean;
  transports: string[];
};

export type StoredPortalUser = {
  id: string;
  username: string;
  name: string;
  email: string;
  /** Legacy/global default role. Effective roles come from per-team memberships. */
  role: PortalRole;
  /** Platform super admin (bootstrap admin): manages teams and the shared library. */
  super_admin?: boolean;
  /** Explicit team memberships; each team's access is scoped to these entries. */
  teams?: PortalTeamMembership[];
  disabled: boolean;
  password_hash: string;
  created_at: string;
  updated_at: string;
  password_changed_at: string;
  last_login_at?: string;
  mfa_totp_secret?: string;
  mfa_pending_secret?: string;
  mfa_enabled_at?: string;
  mfa_recovery_hashes?: string[];
  passkey_credentials?: StoredPasskey[];
};

export type PortalUserSummary = {
  id: string;
  username: string;
  name: string;
  email: string;
  role: PortalRole;
  super_admin: boolean;
  teams: PortalTeamMembership[];
  disabled: boolean;
  mfa_enabled: boolean;
  mfa_pending: boolean;
  passkey_count: number;
  created_at: string;
  updated_at: string;
  last_login_at: string | null;
};

export type CreatePortalUserInput = {
  username: string;
  password: string;
  name?: string;
  email?: string;
  role?: string;
  allowWeakPassword?: boolean;
  /** When set, the new account is created as a member of this team only. */
  teamId?: string;
  /** Platform-level super admin flag (bootstrap admin only in normal use). */
  superAdmin?: boolean;
};

export type UpdatePortalUserPatch = {
  name?: string;
  email?: string;
  role?: string;
  disabled?: boolean;
};

export type UpdateTeamPortalUserPatch = {
  name?: string;
  email?: string;
  role?: string;
  disabled?: boolean;
};

export type PortalUserStoreOptions = {
  usersPath: string;
};

function nowIso(): string {
  return new Date().toISOString();
}

export function normalizePortalUsername(value: unknown): string {
  return String(value ?? "").trim().toLowerCase();
}

export function normalizePortalRole(value: unknown): PortalRole {
  return value === "team_admin" ? "team_admin" : "member";
}

function assertUsername(username: string): void {
  if (!USERNAME_RE.test(username)) {
    throw new Error(
      "Username must be 2-64 lowercase characters (letters, digits, dot, underscore, @, or hyphen).",
    );
  }
}

function assertPasswordPolicy(password: string, allowWeak: boolean): void {
  if (typeof password !== "string" || !password.trim()) {
    throw new Error("Password is required.");
  }
  if (password.length > MAX_PASSWORD_LENGTH) {
    throw new Error(`Password must be at most ${MAX_PASSWORD_LENGTH} characters.`);
  }
  if (!allowWeak && password.length < MIN_PASSWORD_LENGTH) {
    throw new Error(`Password must be at least ${MIN_PASSWORD_LENGTH} characters.`);
  }
}

function normalizeEmail(value: unknown, username: string): string {
  const raw = String(value ?? "").trim().toLowerCase();
  if (raw) {
    if (!EMAIL_RE.test(raw)) throw new Error("A valid email address is required.");
    return raw;
  }
  const fallbackLocal = username.split("@")[0].replace(/[^a-z0-9._-]/g, "") || "user";
  return `${fallbackLocal}@local`;
}

export function hashPortalPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${SCRYPT_N}$${SCRYPT_R}$${SCRYPT_P}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPortalPassword(storedHash: string, password: string): boolean {
  if (typeof storedHash !== "string" || typeof password !== "string") return false;
  const parts = storedHash.split("$");
  if (parts.length !== 6 || parts[0] !== "scrypt") return false;
  const n = Number(parts[1]);
  const r = Number(parts[2]);
  const p = Number(parts[3]);
  if (!Number.isFinite(n) || !Number.isFinite(r) || !Number.isFinite(p)) return false;
  if (n > 1_048_576 || r > 32 || p > 16) return false;
  try {
    const salt = Buffer.from(parts[4], "base64url");
    const expected = Buffer.from(parts[5], "base64url");
    if (!salt.length || !expected.length) return false;
    const actual = scryptSync(password, salt, expected.length, { N: n, r, p });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

// Fixed dummy hash so unknown usernames cost the same scrypt work as real ones.
const DUMMY_PASSWORD_HASH = hashPortalPassword(randomBytes(24).toString("base64url"));

export function normalizePortalTeamId(value: unknown): string {
  const teamId = String(value ?? "").trim();
  if (!TEAM_ID_RE.test(teamId)) {
    throw new Error(`Invalid team id "${String(value ?? "")}".`);
  }
  return teamId;
}

function normalizeTeamMemberships(value: unknown): PortalTeamMembership[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const byTeam = new Map<string, PortalRole>();
  for (const row of value) {
    if (!row || typeof row !== "object") continue;
    const teamId = String((row as { team_id?: unknown }).team_id ?? "").trim();
    if (!TEAM_ID_RE.test(teamId) || byTeam.has(teamId)) continue;
    byTeam.set(teamId, normalizePortalRole((row as { role?: unknown }).role));
  }
  return [...byTeam.entries()].map(([team_id, role]) => ({ team_id, role }));
}

export function portalTeamMemberships(user: StoredPortalUser): PortalTeamMembership[] {
  return normalizeTeamMemberships(user.teams) ?? [];
}

/** Role used for display/legacy purposes: super admins and any team admin rank as admin. */
function highestPortalRole(user: StoredPortalUser): PortalRole {
  if (user.super_admin) return "team_admin";
  const memberships = portalTeamMemberships(user);
  if (memberships.some((membership) => membership.role === "team_admin")) return "team_admin";
  if (memberships.length > 0) return "member";
  return normalizePortalRole(user.role);
}

function buildPortalUserSummary(
  user: StoredPortalUser,
  role: PortalRole,
  teams: PortalTeamMembership[],
): PortalUserSummary {
  return {
    id: user.id,
    username: user.username,
    name: user.name,
    email: user.email,
    role,
    super_admin: Boolean(user.super_admin),
    teams,
    disabled: Boolean(user.disabled),
    mfa_enabled: Boolean(user.mfa_totp_secret),
    mfa_pending: Boolean(user.mfa_pending_secret),
    passkey_count: Array.isArray(user.passkey_credentials) ? user.passkey_credentials.length : 0,
    created_at: user.created_at,
    updated_at: user.updated_at,
    last_login_at: user.last_login_at ?? null,
  };
}

export function summarizePortalUser(user: StoredPortalUser): PortalUserSummary {
  return buildPortalUserSummary(
    user,
    highestPortalRole(user),
    portalTeamMemberships(user).map((membership) => ({ ...membership })),
  );
}

/**
 * Team-scoped summary: reports only this team's membership role and never
 * exposes memberships the caller's team does not know about.
 */
export function summarizePortalUserForTeam(
  user: StoredPortalUser,
  teamId: string,
): PortalUserSummary | null {
  const membership = portalTeamMemberships(user).find((row) => row.team_id === teamId);
  if (!membership) return null;
  return buildPortalUserSummary(user, membership.role, [{ ...membership }]);
}

function isStoredPasskey(value: unknown): value is StoredPasskey {
  if (!value || typeof value !== "object") return false;
  const row = value as StoredPasskey;
  return (
    typeof row.id === "string" &&
    row.id.length > 0 &&
    typeof row.public_key === "string" &&
    row.public_key.length > 0 &&
    typeof row.counter === "number" &&
    Number.isFinite(row.counter) &&
    row.counter >= 0
  );
}

function normalizeStoredPasskey(row: StoredPasskey): StoredPasskey {
  const transports = Array.isArray(row.transports)
    ? row.transports.filter((t): t is string => typeof t === "string")
    : undefined;
  return {
    id: row.id,
    public_key: row.public_key,
    counter: Math.max(0, Math.floor(row.counter)),
    ...(transports && transports.length ? { transports } : {}),
    ...(row.device_type === "singleDevice" || row.device_type === "multiDevice"
      ? { device_type: row.device_type }
      : {}),
    ...(typeof row.backed_up === "boolean" ? { backed_up: row.backed_up } : {}),
    name: String(row.name ?? "").trim() || "Passkey",
    created_at: String(row.created_at ?? nowIso()),
    ...(row.last_used_at ? { last_used_at: String(row.last_used_at) } : {}),
  };
}

export function summarizePasskey(passkey: StoredPasskey): PortalPasskeySummary {
  return {
    id: passkey.id,
    name: passkey.name || "Passkey",
    created_at: passkey.created_at,
    last_used_at: passkey.last_used_at ?? null,
    device_type: passkey.device_type ?? null,
    backed_up: Boolean(passkey.backed_up),
    transports: Array.isArray(passkey.transports) ? passkey.transports : [],
  };
}

export class PortalUserStore {
  private readonly usersPath: string;

  constructor(opts: PortalUserStoreOptions) {
    this.usersPath = opts.usersPath;
  }

  private load(): StoredPortalUser[] {
    const raw = readSecretJson<{ users?: unknown }>(this.usersPath);
    const rows = Array.isArray(raw.users) ? raw.users : [];
    return rows
      .filter(
        (row): row is StoredPortalUser =>
          Boolean(row) &&
          typeof row === "object" &&
          typeof (row as StoredPortalUser).id === "string" &&
          typeof (row as StoredPortalUser).username === "string" &&
          typeof (row as StoredPortalUser).password_hash === "string",
      )
      .map((row) => {
        const passkeys = Array.isArray(row.passkey_credentials)
          ? row.passkey_credentials.filter(isStoredPasskey).map(normalizeStoredPasskey)
          : undefined;
        const superAdmin = Boolean(row.super_admin);
        const storedMemberships = normalizeTeamMemberships(row.teams);
        // Legacy records created before team isolation had a single global role.
        // Scope them to the default team (bootstrap super admins keep global access).
        const teams =
          storedMemberships ??
          (superAdmin
            ? []
            : [{ team_id: DEFAULT_TEAM_ID, role: normalizePortalRole(row.role) }]);
        return {
          ...row,
          username: normalizePortalUsername(row.username),
          email: String(row.email ?? "").trim().toLowerCase(),
          name: String(row.name ?? row.username),
          role: normalizePortalRole(row.role),
          ...(superAdmin ? { super_admin: true } : { super_admin: undefined }),
          teams,
          disabled: Boolean(row.disabled),
          ...(passkeys && passkeys.length ? { passkey_credentials: passkeys } : {}),
          created_at: String(row.created_at ?? nowIso()),
          updated_at: String(row.updated_at ?? row.created_at ?? nowIso()),
          password_changed_at: String(row.password_changed_at ?? row.created_at ?? nowIso()),
        };
      });
  }

  private save(users: StoredPortalUser[]): void {
    writeSecretJson(this.usersPath, { version: 1, users });
  }

  private uniqueId(users: StoredPortalUser[], username: string): string {
    const base =
      username
        .split("@")[0]
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-")
        .replace(/^-|-$/g, "") || "user";
    const taken = new Set(users.map((u) => u.id));
    let id = base;
    let n = 2;
    while (taken.has(id)) id = `${base}-${n++}`;
    return id;
  }

  private findOrThrow(users: StoredPortalUser[], id: string): StoredPortalUser {
    const user = users.find((u) => u.id === id);
    if (!user) throw new Error(`Unknown user "${id}".`);
    return user;
  }

  private activeAdminCount(users: StoredPortalUser[]): number {
    return users.filter((u) => highestPortalRole(u) === "team_admin" && !u.disabled).length;
  }

  private activeTeamAdminCount(users: StoredPortalUser[], teamId: string, excludeUserId?: string): number {
    return users.filter(
      (u) =>
        u.id !== excludeUserId &&
        !u.disabled &&
        (u.super_admin ||
          (u.teams ?? []).some(
            (membership) => membership.team_id === teamId && membership.role === "team_admin",
          )),
    ).length;
  }

  list(): PortalUserSummary[] {
    return this.load()
      .slice()
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.username.localeCompare(b.username))
      .map(summarizePortalUser);
  }

  getById(id: string): StoredPortalUser | null {
    return this.load().find((u) => u.id === id) ?? null;
  }

  getSummary(id: string): PortalUserSummary | null {
    const user = this.getById(id);
    return user ? summarizePortalUser(user) : null;
  }

  /** Whether the account is a platform super admin. */
  isSuperAdmin(id: string): boolean {
    return Boolean(this.getById(id)?.super_admin);
  }

  /** Effective role of a user inside a specific team, or null when not a member. */
  getTeamRole(userId: string, teamId: string): PortalRole | null {
    const user = this.getById(userId);
    if (!user) return null;
    if (user.super_admin) return "team_admin";
    return (user.teams ?? []).find((membership) => membership.team_id === teamId)?.role ?? null;
  }

  /** Team-scoped summary that hides memberships in other teams, or null if not a member. */
  getTeamMemberSummary(userId: string, teamId: string): PortalUserSummary | null {
    const user = this.getById(userId);
    if (!user) return null;
    const scoped = summarizePortalUserForTeam(user, teamId);
    if (scoped) return scoped;
    if (user.super_admin) return summarizePortalUser(user);
    return null;
  }

  /** Members of one team only, with role resolved for that team. */
  listTeamMembers(teamId: string): PortalUserSummary[] {
    return this.load()
      .filter((u) => (u.teams ?? []).some((membership) => membership.team_id === teamId))
      .sort((a, b) => a.created_at.localeCompare(b.created_at) || a.username.localeCompare(b.username))
      .map((u) => summarizePortalUserForTeam(u, teamId))
      .filter((summary): summary is PortalUserSummary => summary !== null);
  }

  /** Explicit team IDs for a user (empty when super admin without memberships). */
  teamIdsForUser(userId: string): string[] {
    const user = this.getById(userId);
    return user ? (user.teams ?? []).map((membership) => membership.team_id) : [];
  }

  /**
   * Team-scoped update: only this team's membership role, account name/email,
   * or disabled flag can change. Protects the last active admin of the team.
   */
  updateTeamUser(userId: string, teamId: string, patch: UpdateTeamPortalUserPatch): PortalUserSummary {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx < 0) throw new Error(`Unknown user "${userId}".`);
    const current = users[idx];
    const memberships = (current.teams ?? []).map((membership) => ({ ...membership }));
    const mIdx = memberships.findIndex((membership) => membership.team_id === teamId);
    if (mIdx < 0) throw new Error(`Unknown user "${userId}".`);
    const next: StoredPortalUser = { ...current };

    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name) throw new Error("Name is required.");
      next.name = name;
    }
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email, current.username);
      if (users.some((u) => u.id !== userId && u.email === email)) {
        throw new Error(`Email "${email}" is already in use.`);
      }
      next.email = email;
    }
    if (patch.role !== undefined) {
      const role = normalizePortalRole(patch.role);
      const wasAdmin = memberships[mIdx].role === "team_admin";
      memberships[mIdx] = { ...memberships[mIdx], role };
      if (wasAdmin && role !== "team_admin" && !current.disabled) {
        if (this.activeTeamAdminCount(users, teamId, userId) === 0) {
          throw new Error("At least one active team_admin is required for this team.");
        }
      }
    }
    if (patch.disabled !== undefined) {
      const nextDisabled = Boolean(patch.disabled);
      if (nextDisabled && !current.disabled && memberships[mIdx].role === "team_admin") {
        if (this.activeTeamAdminCount(users, teamId, userId) === 0) {
          throw new Error("At least one active team_admin is required for this team.");
        }
      }
      next.disabled = nextDisabled;
    }
    next.teams = memberships;
    next.updated_at = nowIso();
    users[idx] = next;
    this.save(users);
    return summarizePortalUserForTeam(next, teamId) ?? summarizePortalUser(next);
  }

  /**
   * Remove a user from a team. If that was their only team (and they are not a
   * super admin), the global account is deleted as well. Protects the team's
   * last active admin.
   */
  removeTeamMembership(
    userId: string,
    teamId: string,
  ): { deleted: boolean; user: PortalUserSummary | null } {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === userId);
    if (idx < 0) throw new Error(`Unknown user "${userId}".`);
    const current = users[idx];
    const memberships = current.teams ?? [];
    const membership = memberships.find((row) => row.team_id === teamId);
    if (!membership) throw new Error(`Unknown user "${userId}".`);
    if (membership.role === "team_admin" && !current.disabled) {
      if (this.activeTeamAdminCount(users, teamId, userId) === 0) {
        throw new Error("At least one active team_admin is required for this team.");
      }
    }
    const remaining = memberships.filter((row) => row.team_id !== teamId);
    if (remaining.length === 0 && !current.super_admin) {
      users.splice(idx, 1);
      this.save(users);
      return { deleted: true, user: summarizePortalUser(current) };
    }
    const scoped = summarizePortalUserForTeam(current, teamId) ?? summarizePortalUser(current);
    const next: StoredPortalUser = { ...current, teams: remaining, updated_at: nowIso() };
    users[idx] = next;
    this.save(users);
    return { deleted: false, user: scoped };
  }

  /**
   * Remove every membership for a deleted team. Non-super accounts left with no
   * teams are deleted; super admins keep their platform account.
   */
  removeTeamMemberships(teamId: string): number {
    const users = this.load();
    let changed = 0;
    const next: StoredPortalUser[] = [];
    for (const user of users) {
      const memberships = user.teams ?? [];
      if (!memberships.some((row) => row.team_id === teamId)) {
        next.push(user);
        continue;
      }
      changed += 1;
      const remaining = memberships.filter((row) => row.team_id !== teamId);
      if (remaining.length === 0 && !user.super_admin) continue;
      next.push({ ...user, teams: remaining, updated_at: nowIso() });
    }
    if (changed > 0) this.save(next);
    return changed;
  }

  getByUsername(username: string): StoredPortalUser | null {
    const normalized = normalizePortalUsername(username);
    if (!normalized) return null;
    return this.load().find((u) => u.username === normalized) ?? null;
  }

  getByEmail(email: string): StoredPortalUser | null {
    const normalized = String(email ?? "").trim().toLowerCase();
    if (!normalized) return null;
    return this.load().find((u) => u.email === normalized) ?? null;
  }

  /** Return the stored record for session validation (including disabled state). */
  getSessionUser(id: string): StoredPortalUser | null {
    return this.getById(id);
  }

  /** Check username/password/disabled without recording a login (before a possible MFA step). */
  verifyCredentials(username: string, password: string): PortalUserSummary | null {
    const normalized = normalizePortalUsername(username);
    const user = normalized ? this.load().find((u) => u.username === normalized) : undefined;
    // Always perform the expensive hash comparison to avoid user enumeration by timing.
    const valid = verifyPortalPassword(user?.password_hash ?? DUMMY_PASSWORD_HASH, password ?? "");
    if (!user || !valid || user.disabled) return null;
    return summarizePortalUser(user);
  }

  authenticate(username: string, password: string): PortalUserSummary | null {
    const verified = this.verifyCredentials(username, password);
    if (!verified) return null;
    return this.recordLogin(verified.id);
  }

  verifyPasswordById(id: string, password: string): boolean {
    const user = this.getById(id);
    if (!user) {
      verifyPortalPassword(DUMMY_PASSWORD_HASH, password ?? "");
      return false;
    }
    return verifyPortalPassword(user.password_hash, password ?? "");
  }

  recordLogin(id: string): PortalUserSummary | null {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return null;
    const stamp = nowIso();
    users[idx] = { ...users[idx], last_login_at: stamp, updated_at: stamp };
    this.save(users);
    return summarizePortalUser(users[idx]);
  }

  create(input: CreatePortalUserInput): PortalUserSummary {
    const username = normalizePortalUsername(input.username);
    assertUsername(username);
    const allowWeak = Boolean(input.allowWeakPassword);
    assertPasswordPolicy(input.password, allowWeak);
    const email = normalizeEmail(input.email, username);
    const users = this.load();
    if (users.some((u) => u.username === username)) {
      throw new Error(`User "${username}" already exists.`);
    }
    if (users.some((u) => u.email === email)) {
      throw new Error(`Email "${email}" is already in use.`);
    }
    const stamp = nowIso();
    const role = normalizePortalRole(input.role);
    const teamId = input.teamId !== undefined ? normalizePortalTeamId(input.teamId) : null;
    const user: StoredPortalUser = {
      id: this.uniqueId(users, username),
      username,
      name: String(input.name ?? "").trim() || username,
      email,
      role,
      ...(input.superAdmin ? { super_admin: true } : {}),
      teams: teamId ? [{ team_id: teamId, role }] : [],
      disabled: false,
      password_hash: hashPortalPassword(input.password),
      created_at: stamp,
      updated_at: stamp,
      password_changed_at: stamp,
    };
    users.push(user);
    this.save(users);
    return summarizePortalUser(user);
  }

  update(id: string, patch: UpdatePortalUserPatch): PortalUserSummary {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const current = users[idx];
    const next: StoredPortalUser = { ...current };

    if (patch.name !== undefined) {
      const name = String(patch.name).trim();
      if (!name) throw new Error("Name is required.");
      next.name = name;
    }
    if (patch.email !== undefined) {
      const email = normalizeEmail(patch.email, current.username);
      if (users.some((u) => u.id !== id && u.email === email)) {
        throw new Error(`Email "${email}" is already in use.`);
      }
      next.email = email;
    }
    if (patch.role !== undefined) {
      const role = normalizePortalRole(patch.role);
      next.role = role;
      // A global (platform admin) role change applies to every team membership
      // so role changes made by a super admin take effect consistently.
      if (next.teams?.length) {
        next.teams = next.teams.map((membership) => ({ ...membership, role }));
      }
    }
    // Demoting or disabling the super admin revokes the platform super-admin
    // flag as well so there is never a hidden privilege behind a demoted role.
    if (
      current.super_admin &&
      ((next.role !== "team_admin") || next.disabled)
    ) {
      next.super_admin = undefined;
    }
    if (patch.disabled !== undefined) {
      next.disabled = Boolean(patch.disabled);
    }
    const losesAdmin =
      highestPortalRole(current) === "team_admin" &&
      !current.disabled &&
      (highestPortalRole(next) !== "team_admin" || next.disabled);
    if (losesAdmin) {
      const otherAdmins = users.filter(
        (u) => u.id !== id && highestPortalRole(u) === "team_admin" && !u.disabled,
      ).length;
      if (otherAdmins === 0) {
        throw new Error("At least one active team_admin is required.");
      }
    }
    next.updated_at = nowIso();
    users[idx] = next;
    this.save(users);
    return summarizePortalUser(next);
  }

  remove(id: string): PortalUserSummary {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const target = users[idx];
    if (highestPortalRole(target) === "team_admin" && !target.disabled && this.activeAdminCount(users) <= 1) {
      throw new Error("At least one active team_admin is required.");
    }
    const [removed] = users.splice(idx, 1);
    this.save(users);
    return summarizePortalUser(removed);
  }

  setPassword(id: string, password: string, opts: { allowWeakPassword?: boolean } = {}): PortalUserSummary {
    assertPasswordPolicy(password, Boolean(opts.allowWeakPassword));
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const stamp = nowIso();
    users[idx] = {
      ...users[idx],
      password_hash: hashPortalPassword(password),
      password_changed_at: stamp,
      updated_at: stamp,
    };
    this.save(users);
    return summarizePortalUser(users[idx]);
  }

  /**
   * Create the initial team_admin from bootstrap env credentials when the store
   * is empty. With `reset`, re-apply those credentials for recovery.
   */
  ensureBootstrapAdmin(
    username: string,
    password: string,
    opts: { reset?: boolean; allowWeakPassword?: boolean } = {},
  ): PortalUserSummary | null {
    const normalized = normalizePortalUsername(username);
    assertUsername(normalized);
    const users = this.load();
    const allowWeak = opts.allowWeakPassword ?? true;
    const existingIdx = users.findIndex((u) => u.username === normalized);
    if (users.length > 0 && !opts.reset) {
      // Upgrade a pre-team-isolation bootstrap account to platform super admin
      // without touching its stored password. Without this, an existing deploy
      // would boot with its configured admin unable to manage teams.
      const existing = existingIdx >= 0 ? users[existingIdx] : null;
      if (existing && !existing.super_admin) {
        users[existingIdx] = {
          ...existing,
          role: "team_admin",
          super_admin: true,
          updated_at: nowIso(),
        };
        this.save(users);
        return summarizePortalUser(users[existingIdx]);
      }
      return null;
    }

    if (existingIdx >= 0) {
      assertPasswordPolicy(password, true);
      const stamp = nowIso();
      users[existingIdx] = {
        ...users[existingIdx],
        role: "team_admin",
        super_admin: true,
        disabled: false,
        password_hash: hashPortalPassword(password),
        password_changed_at: stamp,
        updated_at: stamp,
      };
      this.save(users);
      return summarizePortalUser(users[existingIdx]);
    }

    assertPasswordPolicy(password, allowWeak);
    const email = normalizeEmail(undefined, normalized);
    if (users.some((u) => u.email === email)) {
      throw new Error(`Email "${email}" is already in use.`);
    }
    const stamp = nowIso();
    const user: StoredPortalUser = {
      id: this.uniqueId(users, normalized),
      username: normalized,
      name: normalized,
      email,
      role: "team_admin",
      super_admin: true,
      teams: [],
      disabled: false,
      password_hash: hashPortalPassword(password),
      created_at: stamp,
      updated_at: stamp,
      password_changed_at: stamp,
    };
    users.push(user);
    this.save(users);
    return summarizePortalUser(user);
  }

  // --- Passkeys (WebAuthn) ------------------------------------------------

  listPasskeys(id: string): PortalPasskeySummary[] {
    const user = this.getById(id);
    if (!user || !Array.isArray(user.passkey_credentials)) return [];
    return user.passkey_credentials.map(summarizePasskey);
  }

  getPasskeys(id: string): StoredPasskey[] {
    const user = this.getById(id);
    return user && Array.isArray(user.passkey_credentials) ? user.passkey_credentials : [];
  }

  getPasskey(id: string, credentialId: string): StoredPasskey | null {
    return (
      this.getPasskeys(id).find((passkey) => passkey.id === credentialId) ?? null
    );
  }

  findPasskeyByCredentialId(
    credentialId: string,
  ): { user: StoredPortalUser; passkey: StoredPasskey } | null {
    if (!credentialId) return null;
    for (const user of this.load()) {
      const passkey = (user.passkey_credentials ?? []).find((row) => row.id === credentialId);
      if (passkey) return { user, passkey };
    }
    return null;
  }

  addPasskey(
    id: string,
    input: {
      id: string;
      public_key: string;
      counter?: number;
      transports?: string[];
      device_type?: "singleDevice" | "multiDevice";
      backed_up?: boolean;
      name?: string;
    },
  ): PortalPasskeySummary {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const existing = users[idx].passkey_credentials ?? [];
    if (existing.some((passkey) => passkey.id === input.id)) {
      throw new Error("This passkey is already registered.");
    }
    if (existing.length >= MAX_PASSKEYS_PER_USER) {
      throw new Error(
        `At most ${MAX_PASSKEYS_PER_USER} passkeys can be registered per account.`,
      );
    }
    const stamp = nowIso();
    const passkey = normalizeStoredPasskey({
      id: input.id,
      public_key: input.public_key,
      counter: input.counter ?? 0,
      transports: input.transports,
      device_type: input.device_type,
      backed_up: input.backed_up,
      name: String(input.name ?? "").trim().slice(0, 80) || "Passkey",
      created_at: stamp,
    });
    users[idx] = {
      ...users[idx],
      passkey_credentials: [...existing, passkey],
      updated_at: stamp,
    };
    this.save(users);
    return summarizePasskey(passkey);
  }

  recordPasskeyUse(
    id: string,
    credentialId: string,
    patch: {
      counter: number;
      device_type?: "singleDevice" | "multiDevice";
      backed_up?: boolean;
    },
  ): PortalPasskeySummary | null {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return null;
    const passkeys = users[idx].passkey_credentials ?? [];
    const pkIdx = passkeys.findIndex((passkey) => passkey.id === credentialId);
    if (pkIdx < 0) return null;
    const stamp = nowIso();
    const updated: StoredPasskey = {
      ...passkeys[pkIdx],
      counter: Math.max(passkeys[pkIdx].counter, Math.floor(patch.counter)),
      ...(patch.device_type ? { device_type: patch.device_type } : {}),
      ...(typeof patch.backed_up === "boolean" ? { backed_up: patch.backed_up } : {}),
      last_used_at: stamp,
    };
    const nextPasskeys = passkeys.slice();
    nextPasskeys[pkIdx] = updated;
    users[idx] = { ...users[idx], passkey_credentials: nextPasskeys, updated_at: stamp };
    this.save(users);
    return summarizePasskey(updated);
  }

  removePasskey(id: string, credentialId: string): PortalPasskeySummary {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const passkeys = users[idx].passkey_credentials ?? [];
    const match = passkeys.find((passkey) => passkey.id === credentialId);
    if (!match) throw new Error("Passkey not found.");
    const remaining = passkeys.filter((passkey) => passkey.id !== credentialId);
    const next: StoredPortalUser = { ...users[idx], updated_at: nowIso() };
    if (remaining.length) next.passkey_credentials = remaining;
    else delete next.passkey_credentials;
    users[idx] = next;
    this.save(users);
    return summarizePasskey(match);
  }

  // --- TOTP MFA -----------------------------------------------------------

  beginMfaEnrollment(id: string): { secret: string; otpauth_url: string } {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    if (users[idx].mfa_totp_secret) {
      throw new Error("MFA is already enabled for this account.");
    }
    const secret = generateTotpSecret();
    users[idx] = { ...users[idx], mfa_pending_secret: secret, updated_at: nowIso() };
    this.save(users);
    return {
      secret,
      otpauth_url: buildOtpauthUrl({
        secret,
        issuer: DEFAULT_MFA_ISSUER,
        account: users[idx].username,
      }),
    };
  }

  confirmMfaEnrollment(id: string, code: string): { recovery_codes: string[] } {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const pending = users[idx].mfa_pending_secret;
    if (!pending) throw new Error("Start MFA enrollment before confirming a code.");
    if (!verifyTotp(pending, code)) {
      throw new Error("Invalid authentication code.");
    }
    const recoveryCodes = generateRecoveryCodes(8);
    const stamp = nowIso();
    users[idx] = {
      ...users[idx],
      mfa_totp_secret: pending,
      mfa_pending_secret: undefined,
      mfa_enabled_at: stamp,
      mfa_recovery_hashes: recoveryCodes.map(hashRecoveryCode),
      updated_at: stamp,
    };
    this.save(users);
    return { recovery_codes: recoveryCodes };
  }

  verifyMfa(id: string, code: string): { ok: boolean; used_recovery: boolean } {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) return { ok: false, used_recovery: false };
    const user = users[idx];
    if (!user.mfa_totp_secret) return { ok: false, used_recovery: false };
    const supplied = String(code ?? "").trim();
    if (!supplied) return { ok: false, used_recovery: false };
    if (/^\d{6}$/.test(supplied) && verifyTotp(user.mfa_totp_secret, supplied)) {
      return { ok: true, used_recovery: false };
    }
    // Recovery codes are one-time: remove the matching hash on success.
    const lookup = hashRecoveryCode(normalizeRecoveryCode(supplied));
    const hashes = user.mfa_recovery_hashes ?? [];
    const matchIndex = hashes.findIndex((hash) => hash === lookup);
    if (matchIndex >= 0) {
      const remaining = hashes.slice();
      remaining.splice(matchIndex, 1);
      users[idx] = { ...user, mfa_recovery_hashes: remaining, updated_at: nowIso() };
      this.save(users);
      return { ok: true, used_recovery: true };
    }
    return { ok: false, used_recovery: false };
  }

  disableMfa(id: string): PortalUserSummary {
    return this.resetMfa(id);
  }

  resetMfa(id: string): PortalUserSummary {
    const users = this.load();
    const idx = users.findIndex((u) => u.id === id);
    if (idx < 0) throw new Error(`Unknown user "${id}".`);
    const next: StoredPortalUser = { ...users[idx] };
    delete next.mfa_totp_secret;
    delete next.mfa_pending_secret;
    delete next.mfa_enabled_at;
    delete next.mfa_recovery_hashes;
    delete next.passkey_credentials;
    next.updated_at = nowIso();
    users[idx] = next;
    this.save(users);
    return summarizePortalUser(next);
  }
}

export function defaultPortalUsersPath(): string {
  return join(stateRoot, "auth", "users.json");
}

export function defaultPortalSessionsPath(): string {
  return join(stateRoot, "auth", "sessions.json");
}
