import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, it } from "node:test";

// Isolate every data-protection store (encrypted runtime data, audit log,
// retention policy) under a throwaway state root before importing app modules.
const STATE_ROOT = mkdtempSync(join(tmpdir(), "teams-data-protection-test-"));
const TEST_KEY = randomBytes(32).toString("base64");
process.env.TEAMS_STATE_ROOT = STATE_ROOT;
process.env.TEAMS_SECRETS_KEY = TEST_KEY;
process.env.TEAMS_SECRETS_KEY_FILE = "";

const paths = await import("../bot/lib/paths.js");
const crypto = await import("../bot/lib/data-crypto.js");
const retention = await import("../bot/lib/data-retention.js");
const audit = await import("../bot/lib/data-protection-audit.js");
const dsar = await import("../bot/lib/member-dsar.js");
const stateEncryption = await import("../bot/lib/state-encryption.js");
const chatStore = await import("../bot/lib/member-chat-store.js");
const logsMod = await import("../bot/lib/member-logs.js");
const memoryMod = await import("../bot/lib/memory.js");
const knowledgeMod = await import("../bot/lib/knowledge-base.js");
const schedulesMod = await import("../bot/lib/schedules.js");
const teamMod = await import("../bot/lib/team.js");
const teamSettingsMod = await import("../bot/lib/team-settings.js");
const runtimeDb = await import("../bot/lib/runtime-db.js");
const yamlMod = await import("../bot/lib/yaml.js");
const rbac = await import("../ui/rbac.js");
const uiSupport = await import("./ui-server-support.js");

const createdTeams: string[] = [];

function newTeam(prefix: string): string {
  const id = `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  teamSettingsMod.createTeam({ id, name: `Data Protection ${prefix}` });
  createdTeams.push(id);
  return id;
}

async function seedMember(teamId: string, id: string, name: string): Promise<void> {
  await paths.withTeam(teamId, async () => {
    await teamMod.createMember({
      id,
      name,
      description: "Data protection test member",
      model: "auto",
      apps: [],
      skills: [],
    });
  });
}

function writeLegacyChat(memberId: string, chatId: string, title: string, at: string): void {
  const dir = paths.memberChatsDir(memberId);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, `${chatId}.json`),
    JSON.stringify({
      id: chatId,
      member_id: memberId,
      agent_id: null,
      title,
      created_at: at,
      updated_at: at,
      messages: [{ role: "user", content: `legacy secret message ${title}`, at }],
      source: "chat",
    }),
    "utf8",
  );
}

after(() => {
  for (const teamId of createdTeams) {
    try {
      runtimeDb.closeTeamRuntimeDb(teamId);
      teamSettingsMod.deleteTeam(teamId);
    } catch {
      // Best-effort cleanup.
    }
  }
  rmSync(STATE_ROOT, { recursive: true, force: true });
});

describe("data-at-rest crypto envelopes", () => {
  const dir = join(STATE_ROOT, "crypto-unit");
  mkdirSync(dir, { recursive: true });

  it("round-trips encrypted files and fields without leaking plaintext", () => {
    const secret = "super-secret-customer-payload-42";
    const file = join(dir, "sample.json");
    crypto.writeEncryptedJsonFile(file, { title: secret });
    const raw = readFileSync(file);
    assert.equal(raw.subarray(0, 8).toString("ascii"), "TMDATA01");
    assert.equal(raw.includes(Buffer.from(secret)), false);
    assert.deepEqual(crypto.readEncryptedJsonFile(file), { title: secret });

    const field = crypto.encryptField(secret);
    assert.match(field, /^teams-data:v1:[a-f0-9]{16}:/);
    assert.equal(field.includes(secret), false);
    assert.equal(crypto.decryptField(field), secret);
    assert.equal(crypto.readField("legacy-plaintext"), "legacy-plaintext");
  });

  it("supports legacy plaintext reads and rejects tampering", () => {
    const legacy = join(dir, "legacy.json");
    writeFileSync(legacy, JSON.stringify({ ok: true }), "utf8");
    assert.deepEqual(crypto.readEncryptedJsonFile(legacy), { ok: true });
    assert.deepEqual(JSON.parse(crypto.readEncryptedFileBuffer(legacy).toString("utf8")), {
      ok: true,
    });

    const plain = Buffer.from("immutable audit payload", "utf8");
    const encrypted = crypto.encryptDataBuffer(plain);
    const tampered = Buffer.from(encrypted);
    tampered[tampered.length - 1] ^= 0xff;
    assert.throws(() => crypto.decryptDataBuffer(tampered), /Cannot decrypt data/);
    assert.equal(crypto.decryptDataBuffer(encrypted).toString("utf8"), "immutable audit payload");
  });

  it("encrypts state YAML on write and still reads legacy plaintext YAML", () => {
    const yamlFile = join(dir, "state.yaml");
    yamlMod.writeStateYamlFile(yamlFile, { id: "ex-1", secret: "yaml-secret" });
    assert.equal(readFileSync(yamlFile).includes(Buffer.from("yaml-secret")), false);
    assert.deepEqual(yamlMod.readStateYamlFile(yamlFile), { id: "ex-1", secret: "yaml-secret" });

    const legacyYaml = join(dir, "legacy-state.yaml");
    writeFileSync(legacyYaml, "id: ex-legacy\nstatus: completed\n", "utf8");
    assert.deepEqual(yamlMod.readStateYamlFile(legacyYaml), {
      id: "ex-legacy",
      status: "completed",
    });
  });
});

describe("legacy state encryption migration", () => {
  it("encrypts plaintext chats, logs, and SQLite fields in place and is idempotent", async () => {
    const teamId = newTeam("dp-migrate");
    await seedMember(teamId, "alice", "Alice Migration");

    await paths.withTeam(teamId, async () => {
      const oldIso = new Date(Date.now() - 10 * 86400000).toISOString();
      writeLegacyChat("alice", "chat-legacy-1", "Legacy Secrets", oldIso);
      const logFile = paths.memberLogsPath("alice");
      mkdirSync(join(logFile, ".."), { recursive: true });
      writeFileSync(
        logFile,
        `${JSON.stringify({
          id: "log-legacy-1",
          at: new Date().toISOString(),
          level: "info",
          source: "legacy",
          message: "legacy plaintext log entry",
        })}\n`,
        "utf8",
      );

      // Legacy plaintext KV row in SQLite.
      const db = runtimeDb.getRuntimeDb(teamId);
      db.prepare("INSERT OR REPLACE INTO kv (key, value, updated_at) VALUES (?, ?, ?)").run(
        "legacy-kv-key",
        JSON.stringify({ secret: "legacy-kv-value" }),
        new Date().toISOString(),
      );

      // Host-disk boundary workspace scratch file must remain untouched.
      const workspace = paths.memberWorkspaceDir("alice");
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, "scratch.txt"), "workspace plaintext", "utf8");

      const migrated = stateEncryption.encryptLegacyStateAtRest();
      assert.equal(migrated.teams_scanned >= 1, true);
      assert.equal(migrated.files_encrypted >= 1, true);
      assert.equal(migrated.log_lines_encrypted, 1);
      assert.equal(migrated.db_rows_encrypted >= 1, true);
      assert.deepEqual(migrated.errors, []);

      const chatRaw = readFileSync(join(paths.memberChatsDir("alice"), "chat-legacy-1.json"));
      assert.equal(chatRaw.subarray(0, 8).toString("ascii"), "TMDATA01");
      assert.equal(chatRaw.includes(Buffer.from("Legacy Secrets")), false);
      assert.equal(chatStore.getChat("alice", "chat-legacy-1").title, "Legacy Secrets");

      const logRaw = readFileSync(paths.memberLogsPath("alice"), "utf8");
      assert.match(logRaw.trim(), /^teams-data:v1:/);
      assert.equal(logRaw.includes("legacy plaintext log entry"), false);
      assert.equal(logsMod.listMemberLogs("alice")[0]?.message, "legacy plaintext log entry");

      const kvRaw = db
        .prepare("SELECT value FROM kv WHERE key = ?")
        .get("legacy-kv-key") as { value: string };
      assert.equal(crypto.isEncryptedField(kvRaw.value), true);
      assert.equal(kvRaw.value.includes("legacy-kv-value"), false);
      assert.deepEqual(runtimeDb.runtimeKvGet("legacy-kv-key"), {
        secret: "legacy-kv-value",
      });

      // Workspace scratch files stay within the documented host-disk boundary.
      assert.equal(
        readFileSync(join(workspace, "scratch.txt"), "utf8"),
        "workspace plaintext",
      );

      const second = stateEncryption.encryptLegacyStateAtRest();
      assert.equal(second.files_encrypted, 0);
      assert.equal(second.log_lines_encrypted, 0);
      assert.equal(second.db_rows_encrypted, 0);
    });
  });
});

describe("retention policy and purge", () => {
  it("validates and stores policy per team", async () => {
    const teamA = newTeam("dp-policy-a");
    const teamB = newTeam("dp-policy-b");
    const defaults = retention.retentionPolicyDefaultsFromEnv({});

    assert.deepEqual(retention.loadRetentionPolicy(teamA), defaults);
    assert.throws(
      () => retention.normalizeRetentionPolicyPatch({ chats_days: -1 }, defaults),
      /Invalid chats_days/,
    );
    assert.throws(
      () => retention.normalizeRetentionPolicyPatch({ bogus_days: 5 }, defaults),
      /Unknown retention policy field/,
    );
    assert.throws(
      () => retention.normalizeRetentionPolicyPatch({ logs_days: 1.5 }, defaults),
      /Invalid logs_days/,
    );

    const saved = retention.saveRetentionPolicy({ chats_days: 14, logs_days: 0 }, teamA);
    assert.equal(saved.chats_days, 14);
    assert.equal(saved.logs_days, 0);
    assert.equal(saved.executions_days, defaults.executions_days);
    assert.equal(retention.loadRetentionPolicy(teamA).chats_days, 14);
    assert.equal(retention.loadRetentionPolicy(teamB).chats_days, defaults.chats_days);

    const policyPath = paths.teamPaths(teamA).retentionPolicyPath;
    assert.equal(policyPath, join(paths.teamPaths(teamA).policiesRoot, "retention.yaml"));
    assert.equal(existsSync(policyPath), true);
    const stored = yamlMod.readYamlFile<{ version: number; policy: Record<string, unknown> }>(
      policyPath,
    );
    assert.equal(stored.version, 1);
    assert.equal(stored.policy.chats_days, 14);
    assert.equal(stored.policy.logs_days, 0);
    assert.equal(
      existsSync(join(audit.dataProtectionDir(), "teams", teamA, "retention-policy.json")),
      false,
      "policy must not remain in runtime state",
    );
  });

  it("migrates a legacy encrypted retention policy into team config", () => {
    const teamId = newTeam("dp-policy-legacy");
    const legacyPath = join(
      audit.dataProtectionDir(),
      "teams",
      teamId,
      "retention-policy.json",
    );
    crypto.writeEncryptedJsonFile(legacyPath, {
      policy: {
        chats_days: 11,
        executions_days: 22,
        logs_days: 33,
        builder_sessions_days: 44,
        usage_analytics_days: 55,
      },
    });

    assert.equal(retention.migrateLegacyRetentionPolicyForTeam(teamId), true);
    assert.equal(existsSync(legacyPath), false, "legacy file is removed after migration");
    const policy = retention.loadRetentionPolicy(teamId);
    assert.deepEqual(policy, {
      chats_days: 11,
      executions_days: 22,
      logs_days: 33,
      builder_sessions_days: 44,
      usage_analytics_days: 55,
    });
    const stored = yamlMod.readYamlFile<{ version: number; policy: Record<string, unknown> }>(
      paths.teamPaths(teamId).retentionPolicyPath,
    );
    assert.equal(stored.version, 1);
    assert.equal(stored.policy.chats_days, 11);
    assert.equal(retention.migrateLegacyRetentionPolicyForTeam(teamId), false, "idempotent");
  });

  it("purges expired chats, logs, and usage analytics while preserving fresh and durable data", async () => {
    const teamId = newTeam("dp-retention");
    await seedMember(teamId, "alice", "Alice Retention");
    const nowMs = Date.UTC(2026, 11, 24, 12, 0, 0);
    const oldIso = new Date(nowMs - 120 * 86400000).toISOString();
    const freshIso = new Date(nowMs - 2 * 86400000).toISOString();

    let oldChatId = "";
    let freshChatId = "";
    let memoryId = "";

    await paths.withTeam(teamId, async () => {
      const oldChat = chatStore.createChat("alice");
      oldChat.title = "Old chat";
      oldChat.updated_at = oldIso;
      chatStore.saveChat("alice", oldChat);
      oldChatId = oldChat.id;

      const freshChat = chatStore.createChat("alice");
      freshChat.title = "Fresh chat";
      freshChat.updated_at = freshIso;
      chatStore.saveChat("alice", freshChat);
      freshChatId = freshChat.id;

      const oldLog = {
        id: "log-old",
        at: oldIso,
        level: "info",
        source: "test",
        message: "old log entry",
      };
      const freshLog = {
        id: "log-fresh",
        at: freshIso,
        level: "info",
        source: "test",
        message: "fresh log entry",
      };
      writeFileSync(
        paths.memberLogsPath("alice"),
        `${crypto.encryptField(JSON.stringify(oldLog))}\n${crypto.encryptField(
          JSON.stringify(freshLog),
        )}\n`,
        "utf8",
      );

      memoryId = memoryMod.saveMemory({
        scope: "member",
        memberId: "alice",
        title: "Durable memory",
        content: "Durable memory content must survive retention purges",
      }).id;
      knowledgeMod.saveKnowledgeDocument({
        scope: "member",
        memberId: "alice",
        fileName: "durable.md",
        content: "# Durable knowledge",
      });

      const db = runtimeDb.getRuntimeDb(teamId);
      db.prepare(
        "INSERT INTO usage_searches (at, resource_type, source, actor_member_id, query) VALUES (?, ?, ?, ?, ?)",
      ).run(oldIso, "knowledge", "agent", "alice", crypto.encryptField("old query"));
      const oldSearchId = Number(
        (db.prepare("SELECT last_insert_rowid() AS id").get() as { id: number }).id,
      );
      db.prepare(
        "INSERT INTO usage_search_hits (search_id, rank, resource_type, target_scope, target_name) VALUES (?, ?, ?, ?, ?)",
      ).run(oldSearchId, 1, "knowledge", "member", crypto.encryptField("old target"));
      db.prepare(
        "INSERT INTO usage_references (at, resource_type, source, actor_member_id, target_scope, target_name) VALUES (?, ?, ?, ?, ?, ?)",
      ).run(oldIso, "knowledge", "agent", "alice", "member", crypto.encryptField("old ref"));
      db.prepare(
        "INSERT INTO usage_searches (at, resource_type, source, actor_member_id, query) VALUES (?, ?, ?, ?, ?)",
      ).run(freshIso, "knowledge", "agent", "alice", crypto.encryptField("fresh query"));

      const policy = {
        chats_days: 30,
        executions_days: 30,
        logs_days: 30,
        builder_sessions_days: 30,
        usage_analytics_days: 90,
      };

      const dry = retention.runRetentionPurge({ teamId, now: nowMs, dryRun: true, policy });
      assert.equal(dry.dry_run, true);
      assert.equal(dry.totals.chats_deleted, 1);
      assert.equal(dry.totals.log_entries_deleted, 1);
      assert.equal(dry.totals.usage_searches_deleted, 1);
      assert.equal(dry.totals.usage_hits_deleted, 1);
      assert.equal(dry.totals.usage_references_deleted, 1);
      // Dry-run must not remove anything.
      assert.equal(existsSync(join(paths.memberChatsDir("alice"), `${oldChatId}.json`)), true);
      assert.equal(logsMod.listMemberLogs("alice").length, 2);

      const result = retention.runRetentionPurge({ teamId, now: nowMs, policy });
      assert.equal(result.totals.chats_deleted, 1);
      assert.equal(result.totals.log_entries_deleted, 1);
      assert.equal(result.totals.usage_searches_deleted, 1);
      assert.equal(result.totals.usage_hits_deleted, 1);
      assert.equal(result.totals.usage_references_deleted, 1);

      assert.equal(existsSync(join(paths.memberChatsDir("alice"), `${oldChatId}.json`)), false);
      assert.equal(existsSync(join(paths.memberChatsDir("alice"), `${freshChatId}.json`)), true);
      const remainingLogs = logsMod.readAllMemberLogs("alice");
      assert.deepEqual(
        remainingLogs.map((e) => e.id),
        ["log-fresh"],
      );
      assert.ok(memoryMod.getMemory({ scope: "member", memberId: "alice", id: memoryId }));
      assert.equal(knowledgeMod.listKnowledge({ scope: "member", memberId: "alice" }).documents.length, 1);

      const dbAfter = runtimeDb.getRuntimeDb(teamId);
      const searches = dbAfter.prepare("SELECT COUNT(*) AS c FROM usage_searches").get() as {
        c: number;
      };
      const hits = dbAfter.prepare("SELECT COUNT(*) AS c FROM usage_search_hits").get() as {
        c: number;
      };
      const refs = dbAfter.prepare("SELECT COUNT(*) AS c FROM usage_references").get() as {
        c: number;
      };
      assert.equal(searches.c, 1);
      assert.equal(hits.c, 0);
      assert.equal(refs.c, 0);

      const last = retention.readLastRetentionPurge(teamId);
      assert.equal(last?.chats_deleted, 1);
      const entries = audit.listDataProtectionAudit(50, { teamId });
      assert.equal(entries.some((e) => e.action === "retention.purge"), true);
    });
  });
});

describe("member DSAR export and erasure", () => {
  it("exports all subject data and erases it without affecting other members", async () => {
    const teamId = newTeam("dp-dsar");
    await seedMember(teamId, "alice", "Alice DSAR");
    await seedMember(teamId, "bob", "Bob Control");

    await paths.withTeam(teamId, async () => {
      const chat = chatStore.createChat("alice");
      chat.title = "Alice private chat";
      chat.messages = [
        { role: "user", content: "my personal data request", at: new Date().toISOString() },
      ];
      chatStore.saveChat("alice", chat);
      logsMod.appendMemberLog("alice", {
        source: "test",
        message: "alice log line for dsar",
      });
      const memberMemory = memoryMod.saveMemory({
        scope: "member",
        memberId: "alice",
        title: "Alice memory",
        content: "alice memory content",
      });
      const teamMemory = memoryMod.saveMemory({
        scope: "team",
        title: "Alice authored team note",
        content: "authored by alice",
        authorMemberId: "alice",
      });
      knowledgeMod.saveKnowledgeDocument({
        scope: "member",
        memberId: "alice",
        fileName: "alice-doc.md",
        content: "alice knowledge base content",
      });
      schedulesMod.createSchedule({
        member_id: "alice",
        workflow_id: "wf-dsar",
        mode: "once",
        run_at: new Date(Date.now() + 86400000).toISOString(),
        name: "Alice schedule",
      });

      // Control member data must survive Alice's erasure.
      const bobChat = chatStore.createChat("bob");
      bobChat.title = "Bob chat";
      chatStore.saveChat("bob", bobChat);
      memoryMod.saveMemory({
        scope: "member",
        memberId: "bob",
        title: "Bob memory",
        content: "bob content",
      });

      // Seed runtime DB rows for Alice.
      const db = runtimeDb.getRuntimeDb(teamId);
      const now = new Date().toISOString();
      db.prepare(
        `INSERT INTO executions (id, workflow_id, status, created_at, updated_at, member_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run("exec-alice-1", "wf-dsar", "completed", now, now, "alice");
      db.prepare(
        `INSERT INTO execution_events (execution_id, event_id, type, at, payload_json)
         VALUES (?, ?, ?, ?, ?)`,
      ).run("exec-alice-1", "ev-1", "step", now, crypto.encryptField('{"secret":"alice event"}'));
      db.prepare(
        `INSERT INTO tasks (id, execution_id, member_id, title, status, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run("task-alice-1", "exec-alice-1", "alice", crypto.encryptField("Alice task"), "done", now);
      db.prepare(
        `INSERT INTO ai_turns (member_id, turn_id, chat_id, chat_title, at, provider, model, total_tokens)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run("alice", "turn-1", chat.id, crypto.encryptField("Alice private chat"), now, "cursor", "auto", 10);
      db.prepare(
        `INSERT INTO usage_searches (at, resource_type, source, actor_member_id, query)
         VALUES (?, ?, ?, ?, ?)`,
      ).run(now, "knowledge", "agent", "alice", crypto.encryptField("alice query"));
      db.prepare(
        `INSERT INTO executions (id, workflow_id, status, created_at, updated_at, member_id)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run("exec-bob-1", "wf-dsar", "completed", now, now, "bob");

      // Workspace scratch file.
      const workspace = paths.memberWorkspaceDir("alice");
      mkdirSync(workspace, { recursive: true });
      writeFileSync(join(workspace, "notes.txt"), "alice workspace note", "utf8");

      const exported = dsar.exportMemberData("alice", { teamId });
      assert.equal(exported.format, "teams-app/member-dsar-export");
      assert.equal(exported.subject.id, "alice");
      assert.equal("paths" in exported.member, false);
      assert.equal(exported.chats.length, 1);
      assert.equal(exported.chats[0]?.title, "Alice private chat");
      assert.equal(exported.logs.some((l) => l.message === "alice log line for dsar"), true);
      assert.equal(exported.memories.some((m) => m.id === memberMemory.id), true);
      assert.equal(exported.knowledge.length, 1);
      assert.equal(exported.knowledge[0]?.text.includes("alice knowledge base content"), true);
      assert.equal(exported.schedules.length, 1);
      assert.equal(exported.executions.some((e) => e.id === "exec-alice-1"), true);
      assert.equal(exported.execution_events.some((e) => e.id === "ev-1"), true);
      assert.equal(exported.tasks.some((t) => t.id === "task-alice-1"), true);
      assert.equal(exported.ai_turns.some((t) => t.turn_id === "turn-1"), true);

      const erased = dsar.eraseMemberData("alice", { teamId });
      assert.equal(erased.config_deleted, true);
      assert.equal(erased.runtime_dir_deleted, true);
      assert.equal(erased.db.executions >= 1, true);
      assert.equal(erased.db.events >= 1, true);
      assert.equal(erased.db.tasks >= 1, true);
      assert.equal(erased.db.ai_turns >= 1, true);
      assert.equal(erased.schedules_deleted, 1);
      assert.equal(erased.team_memories_deleted, 1);

      assert.throws(() => teamMod.getMemberDetail("alice"), /Unknown member/);
      assert.equal(existsSync(paths.memberRuntimeRoot("alice", teamId)), false);
      assert.deepEqual(chatStore.listChats("alice"), []);
      assert.deepEqual(logsMod.readAllMemberLogs("alice"), []);
      assert.throws(
        () => memoryMod.listMemories({ scope: "member", memberId: "alice" }),
        /Unknown member/,
      );
      assert.equal(
        memoryMod.listMemories({ scope: "team" }).entries.some((e) => e.id === teamMemory.id),
        false,
      );
      assert.equal(schedulesMod.listMemberSchedules("alice").length, 0);
      const dbAfter = runtimeDb.getRuntimeDb(teamId);
      const aliceExecs = dbAfter
        .prepare("SELECT COUNT(*) AS c FROM executions WHERE member_id = ?")
        .get("alice") as { c: number };
      const aliceTurns = dbAfter
        .prepare("SELECT COUNT(*) AS c FROM ai_turns WHERE member_id = ?")
        .get("alice") as { c: number };
      const aliceUsage = dbAfter
        .prepare("SELECT COUNT(*) AS c FROM usage_searches WHERE actor_member_id = ?")
        .get("alice") as { c: number };
      assert.equal(aliceExecs.c, 0);
      assert.equal(aliceTurns.c, 0);
      assert.equal(aliceUsage.c, 0);

      // Control member retained.
      assert.equal(teamMod.getMemberDetail("bob").member.id, "bob");
      assert.equal(chatStore.listChats("bob").length, 1);
      assert.equal(
        memoryMod.listMemories({ scope: "member", memberId: "bob" }).entries.length,
        1,
      );
      const bobExecs = dbAfter
        .prepare("SELECT COUNT(*) AS c FROM executions WHERE member_id = 'bob'")
        .get() as { c: number };
      assert.equal(bobExecs.c, 1);
    });
  });
});

describe("data protection RBAC and UI routes", () => {
  it("reserves data protection endpoints for team admins", () => {
    for (const [method, path] of [
      ["GET", "/api/team/1/data-protection/status"],
      ["PUT", "/api/team/1/data-protection/retention"],
      ["POST", "/api/team/1/data-protection/retention/run"],
      ["GET", "/api/team/1/data-protection/audit"],
      ["POST", "/api/team/1/data-protection/dsar/export"],
      ["POST", "/api/team/1/data-protection/dsar/erase"],
    ]) {
      assert.deepEqual(
        rbac.authorizePortalRequest("member", method, path),
        {
          allowed: false,
          status: 403,
          code: "forbidden",
          error: "Insufficient permissions for this action.",
        },
        `${method} ${path} should be admin-only`,
      );
      assert.deepEqual(rbac.authorizePortalRequest("team_admin", method, path), {
        allowed: true,
      });
    }
  });

  it("serves status, retention, DSAR, and audit endpoints through the authenticated portal", async () => {
    const teamId = newTeam("dp-routes");
    await seedMember(teamId, "ruth", "Ruth Route");

    await paths.withTeam(teamId, async () => {
      const chat = chatStore.createChat("ruth");
      chat.title = "Ruth route chat";
      chatStore.saveChat("ruth", chat);
      memoryMod.saveMemory({
        scope: "member",
        memberId: "ruth",
        title: "Ruth route memory",
        content: "route test content",
      });
    });
    runtimeDb.closeTeamRuntimeDb(teamId);

    const server = await uiSupport.startUiServer({
      stateRoot: STATE_ROOT,
      key: TEST_KEY,
      env: { TEAMS_LOG_LEVEL: "warn" },
    });
    try {
      await uiSupport.waitForHealthy(server);
      const cookie = await uiSupport.loginUi(server.port);
      const base = `http://127.0.0.1:${server.port}/api/team/${teamId}/data-protection`;
      const headers = { cookie };

      const statusRes = await fetch(`${base}/status`, { headers });
      assert.equal(statusRes.status, 200);
      const status = (await statusRes.json()) as {
        team_id: string;
        encryption: { algorithm: string; encrypted_stores: string[] };
        retention: { policy: RetentionPolicyShape };
      };
      assert.equal(statusRes.status, 200);
      assert.equal(status.team_id, teamId);
      assert.equal(status.encryption.algorithm, "aes-256-gcm");
      assert.equal(status.encryption.encrypted_stores.length > 0, true);

      const putRes = await fetch(`${base}/retention`, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ chats_days: 15, logs_days: 7 }),
      });
      assert.equal(putRes.status, 200);
      const { policy } = (await putRes.json()) as { policy: RetentionPolicyShape };
      assert.equal(policy.chats_days, 15);
      assert.equal(policy.logs_days, 7);

      const badRes = await fetch(`${base}/retention`, {
        method: "PUT",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ chats_days: -5 }),
      });
      assert.equal(badRes.status, 400);

      const runRes = await fetch(`${base}/retention/run`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ dry_run: false }),
      });
      assert.equal(runRes.status, 200);
      const runBody = (await runRes.json()) as {
        dry_run: boolean;
        teams: Array<{ team_id: string }>;
      };
      assert.equal(runBody.dry_run, false);
      assert.deepEqual(
        runBody.teams.map((t) => t.team_id),
        [teamId],
      );

      const exportRes = await fetch(`${base}/dsar/export`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ member_id: "ruth" }),
      });
      assert.equal(exportRes.status, 200);
      assert.match(
        exportRes.headers.get("content-disposition") ?? "",
        /attachment; filename="dsar-member-ruth-/,
      );
      const exported = (await exportRes.json()) as {
        format: string;
        subject: { id: string };
        chats: Array<{ title: string }>;
        memories: unknown[];
      };
      assert.equal(exported.format, "teams-app/member-dsar-export");
      assert.equal(exported.subject.id, "ruth");
      assert.equal(exported.chats[0]?.title, "Ruth route chat");
      assert.equal(exported.memories.length, 1);

      const wrongConfirm = await fetch(`${base}/dsar/erase`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ member_id: "ruth", confirm: "nope" }),
      });
      assert.equal(wrongConfirm.status, 400);

      const eraseRes = await fetch(`${base}/dsar/erase`, {
        method: "POST",
        headers: { ...headers, "content-type": "application/json" },
        body: JSON.stringify({ member_id: "ruth", confirm: "ruth" }),
      });
      assert.equal(eraseRes.status, 200);
      const erased = (await eraseRes.json()) as { config_deleted: boolean };
      assert.equal(erased.config_deleted, true);

      const auditRes = await fetch(`${base}/audit?limit=20`, { headers });
      assert.equal(auditRes.status, 200);
      const auditBody = (await auditRes.json()) as {
        entries: Array<{ action: string; team_id?: string; actor?: { username?: string } }>;
      };
      const actions = auditBody.entries.map((e) => e.action);
      assert.equal(actions.includes("retention.policy_updated"), true);
      assert.equal(actions.includes("retention.purge"), true);
      assert.equal(actions.includes("dsar.export"), true);
      assert.equal(actions.includes("dsar.erase"), true);
      assert.equal(
        auditBody.entries.every((e) => !e.team_id || e.team_id === teamId),
        true,
      );
      const exportAudit = auditBody.entries.find((e) => e.action === "dsar.export");
      assert.equal(exportAudit?.actor?.username, uiSupport.TEST_UI_USERNAME);
    } finally {
      await server.stop();
    }
  });
});

type RetentionPolicyShape = {
  chats_days: number;
  executions_days: number;
  logs_days: number;
  builder_sessions_days: number;
  usage_analytics_days: number;
};
