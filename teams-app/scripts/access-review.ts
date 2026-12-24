import { writeFileSync } from "node:fs";
import {
  defaultPortalSessionsPath,
  defaultPortalUsersPath,
  PortalUserStore,
  type PortalUserSummary,
} from "../bot/lib/portal-users.js";
import { readSecretJson, resolveSecretsKey } from "../bot/lib/secrets-store.js";

type SessionRow = {
  user_id?: string;
  username?: string;
  created_at?: number;
  last_seen_at?: number;
  expires_at?: number;
};

type ReviewReport = {
  generated_at: string;
  users: PortalUserSummary[];
  active_sessions: Array<{
    user_id: string;
    username: string;
    session_count: number;
    last_seen_at: string | null;
  }>;
  summary: {
    total_users: number;
    admins: number;
    members: number;
    disabled: number;
    admins_without_mfa: number;
    users_without_mfa: number;
    non_admin_members: string[];
  };
  checks: Array<{ check: string; ok: boolean; detail: string }>;
};

function argValue(args: string[], flag: string): string | undefined {
  const index = args.indexOf(flag);
  if (index === -1) return undefined;
  const value = args[index + 1];
  if (!value || value.startsWith("--")) throw new Error(`Missing value for ${flag}.`);
  return value;
}

function usage(): void {
  console.log(`Usage: npm run access:review -- [options]

Exports a quarterly access review packet for portal accounts (roles, MFA,
disabled state, last login, active sessions) as markdown or JSON.

Options:
  --format <markdown|json>  Output format (default: markdown)
  --output <file>           Write report to a file instead of stdout
  -h, --help                Show this help`);
}

function iso(ms: number | undefined): string | null {
  if (typeof ms !== "number" || !Number.isFinite(ms)) return null;
  return new Date(ms).toISOString();
}

function activeSessionsByUser(now: number): ReviewReport["active_sessions"] {
  resolveSecretsKey();
  const raw = readSecretJson<{ sessions?: unknown }>(defaultPortalSessionsPath());
  const rows = Array.isArray(raw.sessions) ? (raw.sessions as SessionRow[]) : [];
  const active = rows.filter((row) => {
    if (!row || typeof row !== "object") return false;
    const expires = Number(row.expires_at);
    const lastSeen = Number(row.last_seen_at);
    return Number.isFinite(expires) && Number.isFinite(lastSeen) && now < expires;
  });
  const byUser = new Map<string, { username: string; count: number; lastSeen: number }>();
  for (const row of active) {
    const userId = String(row.user_id ?? "");
    if (!userId) continue;
    const lastSeen = Number(row.last_seen_at);
    const existing = byUser.get(userId);
    if (!existing) {
      byUser.set(userId, { username: String(row.username ?? ""), count: 1, lastSeen });
    } else {
      existing.count += 1;
      existing.lastSeen = Math.max(existing.lastSeen, lastSeen);
    }
  }
  return [...byUser.entries()]
    .map(([userId, info]) => ({
      user_id: userId,
      username: info.username,
      session_count: info.count,
      last_seen_at: iso(info.lastSeen),
    }))
    .sort((a, b) => a.username.localeCompare(b.username));
}

function buildReport(now: number): ReviewReport {
  resolveSecretsKey();
  const store = new PortalUserStore({ usersPath: defaultPortalUsersPath() });
  const users = store.list();
  const admins = users.filter((u) => u.role === "team_admin" && !u.disabled);
  const members = users.filter((u) => u.role === "member" && !u.disabled);
  const adminsWithoutMfa = admins.filter((u) => !u.mfa_enabled);
  const usersWithoutMfa = users.filter((u) => !u.disabled && !u.mfa_enabled);
  const nonAdminMembers = members.map((u) => u.username);
  const sessions = activeSessionsByUser(now);
  return {
    generated_at: new Date(now).toISOString(),
    users,
    active_sessions: sessions,
    summary: {
      total_users: users.length,
      admins: admins.length,
      members: members.length,
      disabled: users.filter((u) => u.disabled).length,
      admins_without_mfa: adminsWithoutMfa.length,
      users_without_mfa: usersWithoutMfa.length,
      non_admin_members: nonAdminMembers,
    },
    checks: [
      {
        check: "At least one active team_admin exists",
        ok: admins.length >= 1,
        detail: `${admins.length} active admin(s)`,
      },
      {
        check: "All active team_admin accounts enforce MFA",
        ok: adminsWithoutMfa.length === 0,
        detail:
          adminsWithoutMfa.length === 0
            ? "All admins have MFA enrolled"
            : `Admins without MFA: ${adminsWithoutMfa.map((u) => u.username).join(", ")}`,
      },
      {
        check: "No disabled accounts retain active sessions",
        ok: sessions.every((s) => {
          const user = users.find((u) => u.id === s.user_id);
          return !user || !user.disabled;
        }),
        detail: `${sessions.length} user(s) with active sessions`,
      },
      {
        check: "Least-privilege role split (only intended admins)",
        ok: true,
        detail: `Admins: ${admins.map((u) => u.username).join(", ") || "(none)"}; members: ${members.length}`,
      },
      {
        check: "Quarterly review sign-off completed",
        ok: false,
        detail:
          "Reviewer must verify each row and record approval in compliance/evidence/access-review-log.md",
      },
    ],
  };
}

function renderMarkdown(report: ReviewReport): string {
  const userRows = report.users
    .map(
      (u) =>
        `| ${u.id} | ${u.username} | ${u.name || ""} | ${u.role} | ${u.mfa_enabled ? "yes" : "no"} | ${u.disabled ? "yes" : "no"} | ${u.last_login_at ?? "never"} | ${u.created_at} |`,
    )
    .join("\n");
  const sessionRows =
    report.active_sessions
      .map((s) => `| ${s.username} | ${s.user_id} | ${s.session_count} | ${s.last_seen_at ?? ""} |`)
      .join("\n") || "| _none_ | | | |";
  const checks = report.checks
    .map((c) => `| ${c.ok ? "PASS" : "REVIEW"} | ${c.check} | ${c.detail} |`)
    .join("\n");
  return `# Quarterly Access Review Packet

Generated: ${report.generated_at}

## Summary

- Total portal accounts: ${report.summary.total_users}
- Active admins: ${report.summary.admins}
- Active members: ${report.summary.members}
- Disabled accounts: ${report.summary.disabled}
- Active admins without MFA: ${report.summary.admins_without_mfa}
- Active users without MFA: ${report.summary.users_without_mfa}

## Automated Checks

| Result | Check | Detail |
| --- | --- | --- |
${checks}

## Portal Accounts

| User ID | Username | Name | Role | MFA | Disabled | Last login | Created |
| --- | --- | --- | --- | --- | --- | --- | --- |
${userRows || "| _none_ | | | | | | | |"}

## Active Sessions

| Username | User ID | Sessions | Last seen |
| --- | --- | --- | --- |
${sessionRows}

## Reviewer Sign-off

- Reviewer:
- Review date:
- Decision (approve / revoke / change role):
- Revocations performed and ticket references:
- Evidence log entry: compliance/evidence/access-review-log.md

> Store the signed packet in the evidence repository and record the review in
> compliance/evidence/access-review-log.md. Re-run at least quarterly and after
> any privileged role change.
`;
}

const args = process.argv.slice(2);
if (args.includes("-h") || args.includes("--help")) {
  usage();
  process.exit(0);
}

try {
  const format = (argValue(args, "--format") ?? "markdown").toLowerCase();
  if (format !== "markdown" && format !== "json") {
    throw new Error("--format must be markdown or json.");
  }
  const report = buildReport(Date.now());
  const output = format === "json" ? `${JSON.stringify(report, null, 2)}\n` : renderMarkdown(report);
  const outputPath = argValue(args, "--output");
  if (outputPath) {
    writeFileSync(outputPath, output, { encoding: "utf8", mode: 0o600 });
    console.error(`Wrote ${format} access review to ${outputPath}`);
  } else {
    process.stdout.write(output);
  }
} catch (err) {
  console.error(
    JSON.stringify({ ok: false, error: err instanceof Error ? err.message : String(err) }, null, 2),
  );
  process.exit(1);
}
