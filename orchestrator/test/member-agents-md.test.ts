import assert from "node:assert/strict";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  createMember,
  defaultMemberAgentsMd,
  deleteMember,
  getMemberDetail,
  updateMember,
} from "../bot/lib/team.js";
import { teamPaths, withTeam } from "../bot/lib/paths.js";

const TEST_MEMBER_ID = "agents-md-test-member";

describe("member AGENTS.md & modular guidance", () => {
  after(() => {
    withTeam("1", () => {
      try {
        deleteMember(TEST_MEMBER_ID, { purgeWorkspace: true });
      } catch {
        // Ignore if already removed.
      }
      rmSync(join(teamPaths().membersRoot, TEST_MEMBER_ID), { recursive: true, force: true });
    });
  });

  it("writes generic AGENTS.md referencing instructions.md, policies/, and rules/ and loads modular markdown files", async () => {
    await withTeam("1", async () => {
      await createMember({
        id: TEST_MEMBER_ID,
        name: "Agents Standard Test",
        description: "Verifies AGENTS.md entrypoint and modular guidance.",
        provider: "cursor",
        model: "auto",
      });

      const dir = join(teamPaths().membersRoot, TEST_MEMBER_ID);
      const agentsPath = join(dir, "AGENTS.md");
      const rawAgents = readFileSync(agentsPath, "utf8");
      assert.equal(rawAgents, defaultMemberAgentsMd());
      assert.match(rawAgents, /instructions\.md/);
      assert.match(rawAgents, /policies\//);
      assert.match(rawAgents, /rules\//);

      mkdirSync(join(dir, "policies"), { recursive: true });
      mkdirSync(join(dir, "rules"), { recursive: true });
      writeFileSync(join(dir, "policies", "security.md"), "# Security Policy\nNever leak secrets.\n");
      writeFileSync(join(dir, "rules", "style.md"), "# Style Rules\nBe concise.\n");

      const detail = getMemberDetail(TEST_MEMBER_ID);
      assert.equal(detail.agents_md, defaultMemberAgentsMd());
      assert.equal(detail.paths.agents_md, `team/1/member/${TEST_MEMBER_ID}/AGENTS.md`);
      assert.equal(detail.paths.instructions, `team/1/member/${TEST_MEMBER_ID}/instructions.md`);
      assert.equal(detail.policies.length, 1);
      assert.equal(detail.policies[0]?.name, "security.md");
      assert.equal(detail.rules.length, 1);
      assert.equal(detail.rules[0]?.name, "style.md");

      const customAgents = "# AGENTS.md\n\nCustom index referencing instructions.md and policies/security.md.\n";
      await updateMember(TEST_MEMBER_ID, { agents_md: customAgents });
      assert.equal(getMemberDetail(TEST_MEMBER_ID).agents_md, customAgents);
    });
  });
});
