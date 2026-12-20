import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { isAppEnabled, resolveSecret } from "../../../../bot/lib/team-settings.js";
import { ensureMemberLayout, memberWorkspaceDir } from "../../../../bot/lib/paths.js";

export const GITHUB_APP_ID = "github";

type StoredMemberGitHub = {
  token?: string;
  repo?: string;
};

export type MemberGitHubPublicSettings = {
  configured: boolean;
  tokenConfigured: boolean;
  repo: string;
  inheritedFromTeam: boolean;
};

function memberGitHubConfigPath(memberId: string): string {
  ensureMemberLayout(memberId);
  return join(dirname(memberWorkspaceDir(memberId)), "github.json");
}

function readMemberGitHubRecord(memberId?: string): StoredMemberGitHub | null {
  if (!memberId) return null;
  const path = memberGitHubConfigPath(memberId);
  if (!existsSync(path)) return null;
  try {
    const parsed = JSON.parse(readFileSync(path, "utf8")) as StoredMemberGitHub;
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function writeMemberGitHubRecord(memberId: string, rec: StoredMemberGitHub): void {
  const path = memberGitHubConfigPath(memberId);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(rec, null, 2) + "\n", { mode: 0o600 });
}

/** Copy team GitHub secrets onto this member once, so each member can diverge. */
export function seedMemberGitHubFromTeam(memberId: string): void {
  if (readMemberGitHubRecord(memberId)) return;
  const token = (resolveSecret("GITHUB_TOKEN") ?? "").trim();
  const repo = (resolveSecret("GITHUB_REPO") ?? "").trim();
  if (!token && !repo) return;
  writeMemberGitHubRecord(memberId, { token, repo });
}

export function readMemberGitHubPublicSettings(memberId: string): MemberGitHubPublicSettings {
  seedMemberGitHubFromTeam(memberId);
  const rec = readMemberGitHubRecord(memberId);
  const token = (rec?.token ?? "").trim();
  const repo = (rec?.repo ?? "").trim();
  return {
    tokenConfigured: Boolean(token),
    repo,
    configured: Boolean(token),
    inheritedFromTeam: false,
  };
}

export function saveMemberGitHubSettings(
  memberId: string,
  input: { token?: string; repo?: string },
): MemberGitHubPublicSettings {
  const existing = readMemberGitHubRecord(memberId) ?? {};
  const pasted = input.token !== undefined ? String(input.token).trim() : "";
  const next: StoredMemberGitHub = {
    token: pasted || existing.token || "",
    repo: input.repo !== undefined ? String(input.repo).trim() : (existing.repo ?? ""),
  };
  writeMemberGitHubRecord(memberId, next);
  return readMemberGitHubPublicSettings(memberId);
}

export function resolveMemberGitHubToken(memberId?: string): string {
  if (memberId) {
    seedMemberGitHubFromTeam(memberId);
    const rec = readMemberGitHubRecord(memberId);
    if (rec?.token?.trim()) return rec.token.trim();
  }
  return (resolveSecret("GITHUB_TOKEN") ?? "").trim();
}

export function resolveMemberGitHubRepo(memberId?: string, override?: string | null): string {
  const fromArg = (override ?? "").trim();
  if (fromArg) return fromArg;
  if (memberId) {
    seedMemberGitHubFromTeam(memberId);
    const rec = readMemberGitHubRecord(memberId);
    if (rec?.repo?.trim()) return rec.repo.trim();
  }
  return (resolveSecret("GITHUB_REPO") ?? "").trim();
}

export function requireMemberGitHubToken(memberId?: string): string {
  const token = resolveMemberGitHubToken(memberId);
  if (!token) {
    throw new Error(
      memberId
        ? "GitHub token is not configured for this member. Add GITHUB_TOKEN under Member → Apps → GitHub."
        : "GitHub token is not configured. Add it under Member → Apps → GitHub.",
    );
  }
  return token;
}

export function isGitHubConfigured(memberId?: string): boolean {
  return Boolean(resolveMemberGitHubToken(memberId));
}

export function isGitHubReady(memberId?: string): boolean {
  return isAppEnabled(GITHUB_APP_ID) && isGitHubConfigured(memberId);
}

/** Clone URL using the member's PAT when one is stored (private repos). */
export function githubCloneUrl(ownerRepo: string, memberId?: string): string {
  const token = resolveMemberGitHubToken(memberId);
  if (!token) return `https://github.com/${ownerRepo}.git`;
  return `https://x-access-token:${encodeURIComponent(token)}@github.com/${ownerRepo}.git`;
}
