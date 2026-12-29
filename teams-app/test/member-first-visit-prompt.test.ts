import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot, withTeam } from "../bot/lib/paths.js";
import { createChat } from "../bot/lib/member-chat.js";
import {
  createMember,
  duplicateMember,
  getMemberDetail,
  readMember,
} from "../bot/lib/team.js";
import { createTeam, deleteTeam } from "../bot/lib/team-settings.js";
import { readClientAppSource } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("new member onboarding starter prompt", () => {
  const helper = () => read("ui/client/app/11c-member-first-visit-prompt.js");
  const shell = () => read("ui/client/app/13-providers-and-team-settings.js");
  const boot = () => read("ui/client/app/20-filters-and-misc-bindings.js");
  const bundle = () => readClientAppSource();

  it("prefills the Home composer from the member onboarding detail without sending it", () => {
    const src = helper();
    assert.match(src, /detail\?\.onboarding\?\.starter_prompt_pending !== true/);
    assert.match(src, /detail\.onboarding\.starter_prompt/);
    assert.match(src, /fillMemberPromptComposer\(prompt\)/);
    assert.match(src, /heroInput\.value = prompt;/);
    assert.match(src, /heroInput\.dispatchEvent\(new Event\("input", \{ bubbles: true \}\)\)/);
    assert.equal(src.includes("startChatFromHome"), false, "the setup prompt should be prefilled, not auto-sent");
    assert.equal(src.includes("requestSubmit"), false, "the setup prompt should not be submitted automatically");
    assert.equal(src.includes("localStorage"), false, "pending state must come from the server, not one browser");
    assert.match(src, /activeMemberSection !== "chat" \|\| memberChatViewMode !== "home"/);

    const js = bundle();
    assert.equal(js.includes("function applyMemberOnboardingPrompt"), true);
    assert.equal(js.includes("function memberOnboardingStarterPrompt"), true);
  });

  it("applies the pending prompt after a direct member route renders", () => {
    const src = shell();
    const render = src.indexOf("renderMemberDetail(detail);");
    const apply = src.indexOf("applyMemberOnboardingPrompt(id, detail)", render);
    assert.ok(render > 0, "showMember should render the detail");
    assert.ok(apply > render, "showMember should apply the onboarding prompt after rendering");
  });

  it("keeps module boot async so direct member deep links do not hit later partials in the TDZ", () => {
    const src = boot();
    assert.equal(/^await\s/m.test(src), false, "no top-level await in the concatenated client module");
    assert.match(src, /\(async \(\) => \{\s*try \{\s*checkHealth\(\)/);
    assert.match(src, /await routeFromHash\(\);/);
  });

  it("persists starter prompt pending on new members, exposes it in detail, and clears it on first user chat", async () => {
    const teamId = `test-member-onboarding-${Date.now()}-${Math.random().toString(16).slice(2, 8)}`;
    createTeam({ id: teamId, name: "Member Onboarding Test Team" });
    try {
      await withTeam(teamId, async () => {
        const created = await createMember({
          id: "onboard-one",
          name: "Onboard One",
          description: "First visit onboarding test.",
          model: "auto",
          apps: ["slack", "hubspot"],
        });
        assert.equal(created.starter_prompt_pending, true);
        assert.equal(readMember("onboard-one").starter_prompt_pending, true);

        const detail = getMemberDetail("onboard-one");
        assert.equal(detail.onboarding.starter_prompt_pending, true);
        assert.match(detail.onboarding.starter_prompt, /^Based on the apps configured for me/);
        assert.match(detail.onboarding.starter_prompt, /Slack/);
        assert.match(detail.onboarding.starter_prompt, /HubSpot/);
        assert.match(detail.onboarding.starter_prompt, /suggest things to schedule to get up and running/);

        createChat("onboard-one");
        assert.equal(readMember("onboard-one").starter_prompt_pending, false);
        assert.equal(getMemberDetail("onboard-one").onboarding.starter_prompt_pending, false);

        const duplicate = await duplicateMember("onboard-one", { id: "onboard-copy" });
        assert.equal(duplicate.starter_prompt_pending, true);
        assert.equal(readMember("onboard-copy").starter_prompt_pending, true);

        const workflowMember = await createMember({
          id: "onboard-workflow",
          name: "Onboard Workflow",
          description: "Workflow chat should not consume the onboarding prompt.",
          model: "auto",
        });
        assert.equal(workflowMember.starter_prompt_pending, true);
        createChat("onboard-workflow", {
          execution_id: "EX-TEST-1",
          workflow_id: "wf-test",
          source: "workflow",
        });
        assert.equal(
          readMember("onboard-workflow").starter_prompt_pending,
          true,
          "workflow chats should not clear onboarding",
        );
      });
    } finally {
      try {
        deleteTeam(teamId);
      } catch {
        // Already cleaned up.
      }
    }
  });
});
