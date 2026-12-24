import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, it } from "node:test";
import { PlatformSettingsStore } from "../bot/lib/platform-settings.js";
import {
  loginUi,
  startUiServer,
  TEST_UI_PASSWORD,
  TEST_UI_USERNAME,
  waitForHealthy,
} from "./ui-server-support.js";

function tempDir(prefix: string): string {
  return mkdtempSync(join(tmpdir(), prefix));
}

describe("platform compliance settings store", () => {
  it("defaults to environment configuration and persists encrypted overrides", () => {
    const root = tempDir("teams-platform-settings-");
    try {
      const env = {
        TEAMS_REQUIRE_MFA_FOR_ADMINS: "1",
        TEAMS_SECURITY_ALERT_WEBHOOK: "https://env.example/hook",
        TEAMS_SECURITY_ALERT_MIN_SEVERITY: "critical",
        TEAMS_BACKUP_DIR: "/env/backups",
        TEAMS_BACKUP_INTERVAL_MS: String(6 * 3_600_000),
        TEAMS_BACKUP_KEEP: "7",
      };
      const store = new PlatformSettingsStore({ env, stateRootDir: root });
      const initial = store.load();
      assert.equal(initial.stored, false);
      assert.equal(initial.updated_at, null);
      assert.equal(initial.settings.admin_mfa_required, true);
      assert.equal(initial.settings.security_alert_webhook, "https://env.example/hook");
      assert.equal(initial.settings.security_alert_min_severity, "critical");
      assert.equal(initial.settings.backup_enabled, true);
      assert.equal(initial.settings.backup_directory, "/env/backups");
      assert.equal(initial.settings.backup_interval_hours, 6);
      assert.equal(initial.settings.backup_keep, 7);

      const customDir = join(root, "custom-backups");
      const updated = store.update({
        admin_mfa_required: false,
        security_alert_webhook: "https://ui.example/hook",
        security_alert_min_severity: "high",
        backup_enabled: true,
        backup_directory: customDir,
        backup_interval_hours: 12,
        backup_keep: 5,
      });
      assert.equal(updated.stored, true);
      assert.equal(updated.previous.admin_mfa_required, true);
      assert.equal(updated.settings.admin_mfa_required, false);
      assert.equal(updated.settings.security_alert_webhook, "https://ui.example/hook");
      assert.equal(updated.settings.backup_directory, customDir);
      assert.ok(updated.updated_at);

      const file = join(root, "platform-settings.json");
      assert.equal(existsSync(file), true);
      assert.equal(statSync(file).mode & 0o777, 0o600);
      const raw = readFileSync(file, "utf8");
      assert.equal(raw.includes("ui.example"), false);
      assert.match(raw, /"format":\s*"teams-app-secrets"/);

      // Persisted values override env defaults after reload.
      const reloaded = new PlatformSettingsStore({ env, stateRootDir: root }).load();
      assert.equal(reloaded.stored, true);
      assert.equal(reloaded.settings.admin_mfa_required, false);
      assert.equal(reloaded.settings.security_alert_webhook, "https://ui.example/hook");
      assert.equal(reloaded.settings.security_alert_min_severity, "high");
      assert.equal(reloaded.settings.backup_directory, customDir);
      assert.equal(reloaded.settings.backup_interval_hours, 12);
      assert.equal(reloaded.settings.backup_keep, 5);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("validates settings patches and rejects unsafe values", () => {
    const root = tempDir("teams-platform-settings-invalid-");
    try {
      const store = new PlatformSettingsStore({ env: {}, stateRootDir: root });
      const file = join(root, "platform-settings.json");

      assert.throws(() => store.update({ security_alert_webhook: "not-a-url" }), /http/i);
      assert.throws(() => store.update({ security_alert_webhook: "javascript:alert(1)" }), /http/i);
      assert.throws(
        () => store.update({ security_alert_min_severity: "loud" }),
        /info, medium, high, critical/,
      );
      assert.throws(
        () => store.update({ backup_enabled: true, backup_directory: "relative/backups" }),
        /absolute/i,
      );
      assert.throws(() => store.update({ backup_directory: "/" }), /filesystem root/i);
      assert.throws(() => store.update({ backup_directory: "/state/../etc" }), /relative path/i);
      assert.throws(
        () => store.update({ backup_enabled: true, backup_directory: "" }),
        /required/i,
      );
      assert.throws(() => store.update({ backup_interval_hours: 0 }), /backup_interval_hours/);
      assert.throws(() => store.update({ backup_interval_hours: 500 }), /backup_interval_hours/);
      assert.throws(() => store.update({ backup_keep: 1.5 }), /backup_keep/);
      assert.throws(() => store.update({ backup_keep: -1 }), /backup_keep/);
      assert.throws(() => store.update({ admin_mfa_required: "yes" }), /admin_mfa_required/);
      assert.throws(() => store.update({ unknown_field: true }), /Unknown compliance setting/);
      assert.throws(() => store.update(null), /JSON object/);
      assert.equal(existsSync(file), false);

      // Enabling backups without a directory falls back to the default directory.
      const enabled = store.update({ backup_enabled: true });
      assert.equal(enabled.settings.backup_enabled, true);
      assert.equal(enabled.settings.backup_directory, join(root, "backups"));
      assert.equal(enabled.settings.backup_interval_hours, 24);
      assert.equal(enabled.settings.backup_keep, 14);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe("SOC 2 compliance settings API", () => {
  it("persists settings, routes alerts, runs backups, and enforces admin MFA", async () => {
    const stateRoot = tempDir("teams-soc2-settings-api-");
    const key = randomBytes(32).toString("base64");
    const received: Array<Record<string, unknown>> = [];
    const webhook = createServer((req, res) => {
      let body = "";
      req.on("data", (chunk) => {
        body += String(chunk);
      });
      req.on("end", () => {
        try {
          received.push(JSON.parse(body) as Record<string, unknown>);
        } catch {
          received.push({ parse_error: body });
        }
        res.writeHead(200, { "content-type": "application/json" });
        res.end("{}");
      });
    });
    await new Promise<void>((resolve) => webhook.listen(0, "127.0.0.1", resolve));
    const address = webhook.address();
    assert.ok(address && typeof address === "object");
    const webhookUrl = `http://127.0.0.1:${address.port}/alert`;

    const server = await startUiServer({
      stateRoot,
      key,
      env: {
        TEAMS_REQUIRE_MFA_FOR_ADMINS: "",
        TEAMS_MFA_ENROLLMENT_BREAK_GLASS: "",
        TEAMS_SECURITY_ALERT_WEBHOOK: "",
        TEAMS_SECURITY_ALERT_MIN_SEVERITY: "",
        TEAMS_BACKUP_DIR: "",
        TEAMS_BACKUP_INTERVAL_MS: "",
        TEAMS_BACKUP_KEEP: "",
      },
    });
    let restarted: Awaited<ReturnType<typeof startUiServer>> | null = null;
    try {
      await waitForHealthy(server);
      const base = `http://127.0.0.1:${server.port}`;
      const cookie = await loginUi(server.port);

      const initialRes = await fetch(`${base}/api/soc2`, { headers: { cookie } });
      assert.equal(initialRes.status, 200);
      const initial = (await initialRes.json()) as {
        settings: {
          admin_mfa_required: boolean;
          backup_enabled: boolean;
          backup_directory: string;
          backup_count: number;
          stored: boolean;
          admins_total: number;
        };
      };
      assert.equal(initial.settings.stored, false);
      assert.equal(initial.settings.admin_mfa_required, false);
      assert.equal(initial.settings.backup_enabled, false);
      assert.equal(initial.settings.backup_count, 0);
      assert.equal(initial.settings.admins_total, 1);
      assert.equal(initial.settings.backup_directory, join(stateRoot, "backups"));

      const invalidRes = await fetch(`${base}/api/soc2/settings`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ security_alert_webhook: "ftp://invalid.example/hook" }),
      });
      assert.equal(invalidRes.status, 400);
      const invalidBody = (await invalidRes.json()) as { error: string };
      assert.match(invalidBody.error, /http/i);

      const backupDir = join(stateRoot, "ui-backups");
      const patchRes = await fetch(`${base}/api/soc2/settings`, {
        method: "PATCH",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({
          admin_mfa_required: true,
          security_alert_webhook: webhookUrl,
          security_alert_min_severity: "medium",
          backup_enabled: true,
          backup_directory: backupDir,
          backup_interval_hours: 12,
          backup_keep: 4,
        }),
      });
      assert.equal(patchRes.status, 200);
      const patched = (await patchRes.json()) as {
        ok: boolean;
        changed: string[];
        settings: {
          admin_mfa_required: boolean;
          security_alert_webhook: string;
          security_alert_min_severity: string;
          backup_enabled: boolean;
          backup_directory: string;
          backup_interval_hours: number;
          backup_keep: number;
          backup_count: number;
          stored: boolean;
          updated_at: string | null;
        };
        live_checks: Array<{ id: string; ok: boolean; detail: string }>;
      };
      assert.equal(patched.ok, true);
      assert.ok(patched.changed.includes("admin_mfa_required"));
      assert.ok(patched.changed.includes("security_alert_webhook"));
      assert.ok(patched.changed.includes("backup_enabled"));
      assert.equal(patched.settings.stored, true);
      assert.ok(patched.settings.updated_at);
      assert.equal(patched.settings.admin_mfa_required, true);
      assert.equal(patched.settings.security_alert_webhook, webhookUrl);
      assert.equal(patched.settings.security_alert_min_severity, "medium");
      assert.equal(patched.settings.backup_enabled, true);
      assert.equal(patched.settings.backup_directory, backupDir);
      assert.equal(patched.settings.backup_interval_hours, 12);
      assert.equal(patched.settings.backup_keep, 4);
      assert.equal(patched.settings.backup_count, 0);

      const checks = new Map(patched.live_checks.map((check) => [check.id, check]));
      assert.equal(checks.get("alert-routing")?.ok, true);
      assert.equal(checks.get("admin-mfa")?.ok, false);
      assert.match(checks.get("admin-mfa")?.detail ?? "", /MFA is required for admins/);
      assert.equal(checks.get("encrypted-backups")?.ok, false);

      // The settings audit event is routed to the newly configured webhook.
      const deadline = Date.now() + 2500;
      while (received.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(received.length >= 1, true);
      assert.equal(received[0].event, "security.compliance_settings_updated");
      assert.equal(received[0].severity, "medium");

      const backupRes = await fetch(`${base}/api/soc2/backups/run`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      });
      assert.equal(backupRes.status, 200);
      const backupBody = (await backupRes.json()) as {
        ok: boolean;
        backup: { file_name: string; size_bytes: number };
        settings: { backup_count: number };
        live_checks: Array<{ id: string; ok: boolean }>;
      };
      assert.equal(backupBody.ok, true);
      assert.match(backupBody.backup.file_name, /\.tmbak$/);
      assert.ok(backupBody.backup.size_bytes > 0);
      assert.equal(backupBody.settings.backup_count, 1);
      assert.equal(
        backupBody.live_checks.find((check) => check.id === "encrypted-backups")?.ok,
        true,
      );
      assert.equal(existsSync(join(backupDir, backupBody.backup.file_name)), true);

      // Password sign-in for the unenrolled admin is now blocked by MFA enforcement.
      const blockedLogin = await fetch(`${base}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      assert.equal(blockedLogin.status, 403);
      assert.match(await blockedLogin.text(), /Multi-factor authentication is required/i);

      // Settings persist and are re-applied after a server restart.
      await server.stop();
      restarted = await startUiServer({
        stateRoot,
        key,
        env: {
          TEAMS_REQUIRE_MFA_FOR_ADMINS: "",
          TEAMS_MFA_ENROLLMENT_BREAK_GLASS: "",
          TEAMS_SECURITY_ALERT_WEBHOOK: "",
          TEAMS_SECURITY_ALERT_MIN_SEVERITY: "",
          TEAMS_BACKUP_DIR: "",
          TEAMS_BACKUP_INTERVAL_MS: "",
          TEAMS_BACKUP_KEEP: "",
        },
      });
      await waitForHealthy(restarted);
      const restartedRes = await fetch(`http://127.0.0.1:${restarted.port}/api/soc2`, {
        headers: { cookie },
      });
      assert.equal(restartedRes.status, 200);
      const restartedPayload = (await restartedRes.json()) as {
        settings: {
          admin_mfa_required: boolean;
          security_alert_webhook: string;
          backup_directory: string;
          backup_enabled: boolean;
          stored: boolean;
        };
        live_checks: Array<{ id: string; ok: boolean }>;
      };
      assert.equal(restartedPayload.settings.stored, true);
      assert.equal(restartedPayload.settings.admin_mfa_required, true);
      assert.equal(restartedPayload.settings.security_alert_webhook, webhookUrl);
      assert.equal(restartedPayload.settings.backup_enabled, true);
      assert.equal(restartedPayload.settings.backup_directory, backupDir);
      assert.equal(
        restartedPayload.live_checks.find((check) => check.id === "alert-routing")?.ok,
        true,
      );
      assert.equal(
        restartedPayload.live_checks.find((check) => check.id === "encrypted-backups")?.ok,
        true,
      );
      const restartedBlocked = await fetch(`http://127.0.0.1:${restarted.port}/login`, {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
          username: TEST_UI_USERNAME,
          password: TEST_UI_PASSWORD,
        }).toString(),
      });
      assert.equal(restartedBlocked.status, 403);
    } finally {
      if (restarted) await restarted.stop();
      await server.stop();
      await new Promise<void>((resolve) => webhook.close(() => resolve()));
      rmSync(stateRoot, { recursive: true, force: true });
    }
  });
});
