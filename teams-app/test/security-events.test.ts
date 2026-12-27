import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

const STATE_ROOT = mkdtempSync(join(tmpdir(), "teams-security-events-test-"));
const TEST_KEY = randomBytes(32).toString("base64");
process.env.TEAMS_STATE_ROOT = STATE_ROOT;
process.env.TEAMS_SECRETS_KEY = TEST_KEY;
process.env.TEAMS_SECRETS_KEY_FILE = "";
process.env.TEAMS_SECURITY_ALERT_WEBHOOK = "";
process.env.TEAMS_SECURITY_ALERT_MIN_SEVERITY = "";
process.env.TEAMS_SECURITY_EVENT_RETENTION_DAYS = "";

const securityEvents = await import("../bot/lib/security-events.js");
const loggerModule = await import("../bot/lib/observability/logger.js");

after(() => {
  rmSync(STATE_ROOT, { recursive: true, force: true });
});

describe("centralized tamper-evident security events", () => {
  it("stores events encrypted, hash-chained, and 0600", () => {
    const first = securityEvents.recordSecurityEvent({
      event: "auth.login_succeeded",
      level: "info",
      source: "ui.auth",
      message: "Login succeeded",
      actor: { id: "user-u1", username: "alice", role: "team_admin" },
      ip: "203.0.113.9",
      details: { method: "password" },
    });
    const second = securityEvents.recordSecurityEvent({
      event: "auth.login_failed",
      level: "warn",
      source: "ui.auth",
      message: "Login failed",
      actor: { username: "mallory" },
      ip: "203.0.113.10",
    });
    assert.equal(first.seq, 1);
    assert.equal(second.seq, 2);
    assert.equal(first.severity, "info");
    assert.equal(second.severity, "medium");
    assert.equal(first.prev_hash, "0".repeat(64));
    assert.equal(second.prev_hash, first.hash);

    const path = securityEvents.securityEventLogPath();
    assert.equal(existsSync(path), true);
    assert.equal(statSync(path).mode & 0o777, 0o600);
    const raw = readFileSync(path, "utf8");
    // Whole entries are field-enveloped and contain no plaintext event/user data.
    assert.equal(raw.includes("auth.login_failed"), false);
    assert.equal(raw.includes("mallory"), false);
    assert.equal(raw.includes("203.0.113.9"), false);
    assert.equal(raw.includes("user-u1"), false);
    for (const line of raw.split("\n").filter(Boolean)) {
      assert.match(line, /^teams-data:v1:[0-9a-f]{16}:/);
    }

    const verification = securityEvents.verifySecurityEventChain();
    assert.equal(verification.ok, true);
    assert.equal(verification.count, 2);
    assert.deepEqual(verification.errors, []);

    const listed = securityEvents.listSecurityEvents({ limit: 10 });
    assert.equal(listed.length, 2);
    assert.equal(listed[0].event, "auth.login_failed");
    assert.equal(listed[1].event, "auth.login_succeeded");
    assert.equal(securityEvents.listSecurityEvents({ event: "auth.login_failed" }).length, 1);
    assert.equal(securityEvents.listSecurityEvents({ severity: "medium" }).length, 1);
  });

  it("detects tampering (modified, reordered, or removed entries)", () => {
    const path = securityEvents.securityEventLogPath();
    const original = readFileSync(path, "utf8");
    const lines = original.split("\n").filter(Boolean);

    // Reorder lines -> chain verification must fail.
    writeFileSync(path, `${[lines[1], lines[0]].join("\n")}\n`, "utf8");
    const reordered = securityEvents.verifySecurityEventChain();
    assert.equal(reordered.ok, false);
    assert.equal(reordered.errors.length > 0, true);

    // Corrupt line -> must fail closed with errors.
    writeFileSync(path, `${lines[0]}\nnot-an-envelope\n`, "utf8");
    const corrupt = securityEvents.verifySecurityEventChain();
    assert.equal(corrupt.ok, false);
    assert.equal(corrupt.errors.some((e) => /not encrypted|cannot decode/i.test(e)), true);

    // Truncate a leading entry -> sequence/chain mismatch.
    writeFileSync(path, `${[lines[1]].join("\n")}\n`, "utf8");
    assert.equal(securityEvents.verifySecurityEventChain().ok, false);

    // Restore valid original.
    writeFileSync(path, original, "utf8");
    assert.equal(securityEvents.verifySecurityEventChain().ok, true);
  });

  it("prunes expired events and re-chains the retained window", async () => {
    const path = securityEvents.securityEventLogPath();
    writeFileSync(path, "", "utf8");
    const first = securityEvents.recordSecurityEvent({ event: "auth.login_failed", level: "warn" });
    await new Promise((resolve) => setTimeout(resolve, 30));
    const second = securityEvents.recordSecurityEvent({
      event: "auth.login_succeeded",
      level: "info",
    });
    const firstAt = Date.parse(first.at);
    const secondAt = Date.parse(second.at);
    assert.equal(secondAt > firstAt, true);
    // Choose a cutoff strictly between the two events (retention window is in days).
    const cutoff = firstAt + 10;
    const retentionDays = (secondAt - cutoff) / (24 * 60 * 60 * 1000);
    const result = securityEvents.pruneSecurityEvents({ retentionDays, now: secondAt });
    assert.equal(result.removed, 1);
    assert.equal(result.remaining, 1);
    assert.equal(result.rechained, true);

    const afterPrune = securityEvents.listSecurityEvents({ limit: 10 });
    assert.equal(afterPrune.length, 2);
    assert.equal(afterPrune[0].event, "security.retention_pruned");
    assert.equal(afterPrune[1].event, "auth.login_succeeded");
    const verification = securityEvents.verifySecurityEventChain();
    assert.equal(verification.ok, true);
    assert.equal(verification.count, 2);
  });

  it("mirrors structured security logs through the logger observer and redacts fields", () => {
    const uninstall = securityEvents.installSecurityEventLogObserver();
    try {
      loggerModule.logger.warn("auth.login_failed", {
        component: "ui.auth",
        event: "auth.login_failed",
        username: "observer-user",
        ip: "198.51.100.7",
        password: "super-secret-password",
      });
    } finally {
      uninstall();
    }
    const events = securityEvents.listSecurityEvents({ limit: 5 });
    const captured = events.find(
      (entry) => entry.event === "auth.login_failed" && entry.actor?.username === "observer-user",
    );
    assert.ok(captured);
    assert.equal(captured.severity, "medium");
    assert.equal(captured.ip, "198.51.100.7");
    assert.equal(JSON.stringify(captured).includes("super-secret-password"), false);
    assert.equal(securityEvents.verifySecurityEventChain().ok, true);
  });

  it("routes high-severity events to the configured alert webhook", async () => {
    const received: Array<Record<string, unknown>> = [];
    const server = createServer((req, res) => {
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
    await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
    const address = server.address();
    assert.ok(address && typeof address === "object");
    process.env.TEAMS_SECURITY_ALERT_WEBHOOK = `http://127.0.0.1:${address.port}/alert`;
    process.env.TEAMS_SECURITY_ALERT_MIN_SEVERITY = "high";
    try {
      securityEvents.recordSecurityEvent({
        event: "auth.login_succeeded",
        level: "info",
        actor: { username: "info-user" },
      });
      securityEvents.recordSecurityEvent({
        event: "webhook.auth_failed",
        level: "warn",
        source: "ui.webhooks",
        actor: { username: "attacker" },
        ip: "192.0.2.4",
      });
      const deadline = Date.now() + 2000;
      while (received.length === 0 && Date.now() < deadline) {
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      assert.equal(received.length, 1);
      assert.equal(received[0].event, "webhook.auth_failed");
      assert.equal(received[0].severity, "high");
      assert.match(String(received[0].text), /HIGH/);
      assert.match(String(received[0].text), /webhook\.auth_failed/);
      const status = securityEvents.getSecurityAlertStatus();
      assert.equal(status.configured, true);
      assert.equal(status.attempts >= 1, true);
    } finally {
      process.env.TEAMS_SECURITY_ALERT_WEBHOOK = "";
      process.env.TEAMS_SECURITY_ALERT_MIN_SEVERITY = "";
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});
