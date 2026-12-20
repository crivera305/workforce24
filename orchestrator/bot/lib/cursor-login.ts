import { hostname } from "node:os";
import { Cursor } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import { getSecretStatus, updateTeamSecrets } from "./team-settings.js";
import { currentTeamId, withTeam } from "./paths.js";

export type CursorLoginStatus = {
  status: "idle" | "pending" | "completed" | "failed";
  teamId: string;
  loginUrl?: string;
  email?: string;
  error?: string;
  configured: boolean;
};

type LoginJob = {
  teamId: string;
  status: "idle" | "pending" | "completed" | "failed";
  loginUrl?: string;
  email?: string;
  error?: string;
  startedAt: number;
};

/** One login job per team so a mid-login team switch cannot steal the key. */
const jobs = new Map<string, LoginJob>();

function jobFor(teamId: string = currentTeamId()): LoginJob {
  return jobs.get(teamId) ?? { teamId, status: "idle", startedAt: 0 };
}

function setJob(job: LoginJob): void {
  jobs.set(job.teamId, job);
}

function configured(teamId: string = currentTeamId()): boolean {
  return withTeam(teamId, () => Boolean(getSecretStatus().CURSOR_API_KEY));
}

export function getCursorLoginStatus(): CursorLoginStatus {
  const teamId = currentTeamId();
  const job = jobFor(teamId);
  return {
    status: job.status,
    teamId,
    loginUrl: job.loginUrl,
    email: job.email,
    error: job.error,
    configured: configured(teamId),
  };
}

/**
 * If a Cursor login/API key is already available on this host, copy it into
 * the current team's secrets without opening a browser.
 */
export function importExistingCursorCredential(): {
  imported: boolean;
  source?: string;
  configured: boolean;
  teamId: string;
} {
  const teamId = currentTeamId();
  const resolved = resolveApiKeySync({});
  if (!resolved?.apiKey) {
    return { imported: false, configured: configured(teamId), teamId };
  }
  withTeam(teamId, () => updateTeamSecrets({ CURSOR_API_KEY: resolved.apiKey }));
  setJob({
    teamId,
    status: "completed",
    email: undefined,
    startedAt: Date.now(),
  });
  return { imported: true, source: resolved.source, configured: true, teamId };
}

/**
 * Start browser Cursor login, mint an API key, and store it in the current
 * team's secrets. Returns the login URL immediately so the UI can
 * show/open it.
 */
export async function startCursorLogin(): Promise<CursorLoginStatus> {
  const teamId = currentTeamId();
  const existingJob = jobFor(teamId);
  if (existingJob.status === "pending" && existingJob.loginUrl) {
    return getCursorLoginStatus();
  }

  // Prefer an already-signed-in host credential when present.
  const existing = importExistingCursorCredential();
  if (existing.imported) {
    return {
      status: "completed",
      teamId,
      configured: true,
    };
  }

  let resolveUrl: ((url: string) => void) | null = null;
  const urlReady = new Promise<string>((resolve) => {
    resolveUrl = resolve;
  });

  setJob({ teamId, status: "pending", startedAt: Date.now() });

  void Cursor.auth
    .login({
      openBrowser: true,
      apiKeyName: `workforce-ui team=${teamId} (${hostname()})`,
      onLoginUrl: (url) => {
        const job = jobFor(teamId);
        setJob({ ...job, loginUrl: url });
        resolveUrl?.(url);
      },
    })
    .then((result) => {
      // Always write to the team that started this login, even if the user
      // switched teams in the UI while the browser flow was open.
      withTeam(teamId, () => updateTeamSecrets({ CURSOR_API_KEY: result.apiKey }));
      const job = jobFor(teamId);
      setJob({
        teamId,
        status: "completed",
        loginUrl: job.loginUrl,
        email: result.email,
        startedAt: job.startedAt,
      });
    })
    .catch((error) => {
      const job = jobFor(teamId);
      setJob({
        teamId,
        status: "failed",
        loginUrl: job.loginUrl,
        error: error instanceof Error ? error.message : String(error),
        startedAt: job.startedAt,
      });
    });

  try {
    const loginUrl = await Promise.race([
      urlReady,
      new Promise<string>((_, reject) =>
        setTimeout(() => reject(new Error("Timed out waiting for Cursor login URL")), 8000),
      ),
    ]);
    setJob({ ...jobFor(teamId), loginUrl });
  } catch (error) {
    const job = jobFor(teamId);
    if (!job.loginUrl) {
      setJob({
        teamId,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        startedAt: job.startedAt,
      });
    }
  }

  return getCursorLoginStatus();
}
