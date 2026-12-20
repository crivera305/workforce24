import { hostname } from "node:os";
import { Cursor } from "@cursor/sdk";
import { resolveApiKeySync } from "@grok/agent-sdk";
import { getSecretStatus, updateOrgSecrets } from "./team-settings.js";
import { currentTeamId, withTeam } from "./paths.js";

export type CursorLoginStatus = {
  status: "idle" | "pending" | "completed" | "failed";
  orgId: string;
  loginUrl?: string;
  email?: string;
  error?: string;
  configured: boolean;
};

type LoginJob = {
  orgId: string;
  status: "idle" | "pending" | "completed" | "failed";
  loginUrl?: string;
  email?: string;
  error?: string;
  startedAt: number;
};

/** One login job per organization so a mid-login org switch cannot steal the key. */
const jobs = new Map<string, LoginJob>();

function jobFor(orgId: string = currentTeamId()): LoginJob {
  return jobs.get(orgId) ?? { orgId, status: "idle", startedAt: 0 };
}

function setJob(job: LoginJob): void {
  jobs.set(job.orgId, job);
}

function configured(orgId: string = currentTeamId()): boolean {
  return withTeam(orgId, () => Boolean(getSecretStatus().CURSOR_API_KEY));
}

export function getCursorLoginStatus(): CursorLoginStatus {
  const orgId = currentTeamId();
  const job = jobFor(orgId);
  return {
    status: job.status,
    orgId,
    loginUrl: job.loginUrl,
    email: job.email,
    error: job.error,
    configured: configured(orgId),
  };
}

/**
 * If a Cursor login/API key is already available on this host, copy it into
 * the current organization's secrets without opening a browser.
 */
export function importExistingCursorCredential(): {
  imported: boolean;
  source?: string;
  configured: boolean;
  orgId: string;
} {
  const orgId = currentTeamId();
  const resolved = resolveApiKeySync({});
  if (!resolved?.apiKey) {
    return { imported: false, configured: configured(orgId), orgId };
  }
  withTeam(orgId, () => updateOrgSecrets({ CURSOR_API_KEY: resolved.apiKey }));
  setJob({
    orgId,
    status: "completed",
    email: undefined,
    startedAt: Date.now(),
  });
  return { imported: true, source: resolved.source, configured: true, orgId };
}

/**
 * Start browser Cursor login, mint an API key, and store it in the current
 * organization's secrets. Returns the login URL immediately so the UI can
 * show/open it.
 */
export async function startCursorLogin(): Promise<CursorLoginStatus> {
  const orgId = currentTeamId();
  const existingJob = jobFor(orgId);
  if (existingJob.status === "pending" && existingJob.loginUrl) {
    return getCursorLoginStatus();
  }

  // Prefer an already-signed-in host credential when present.
  const existing = importExistingCursorCredential();
  if (existing.imported) {
    return {
      status: "completed",
      orgId,
      configured: true,
    };
  }

  let resolveUrl: ((url: string) => void) | null = null;
  const urlReady = new Promise<string>((resolve) => {
    resolveUrl = resolve;
  });

  setJob({ orgId, status: "pending", startedAt: Date.now() });

  void Cursor.auth
    .login({
      openBrowser: true,
      apiKeyName: `workforce-ui org=${orgId} (${hostname()})`,
      onLoginUrl: (url) => {
        const job = jobFor(orgId);
        setJob({ ...job, loginUrl: url });
        resolveUrl?.(url);
      },
    })
    .then((result) => {
      // Always write to the org that started this login, even if the user
      // switched orgs in the UI while the browser flow was open.
      withTeam(orgId, () => updateOrgSecrets({ CURSOR_API_KEY: result.apiKey }));
      const job = jobFor(orgId);
      setJob({
        orgId,
        status: "completed",
        loginUrl: job.loginUrl,
        email: result.email,
        startedAt: job.startedAt,
      });
    })
    .catch((error) => {
      const job = jobFor(orgId);
      setJob({
        orgId,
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
    setJob({ ...jobFor(orgId), loginUrl });
  } catch (error) {
    const job = jobFor(orgId);
    if (!job.loginUrl) {
      setJob({
        orgId,
        status: "failed",
        error: error instanceof Error ? error.message : String(error),
        startedAt: job.startedAt,
      });
    }
  }

  return getCursorLoginStatus();
}
