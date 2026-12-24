import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource, readClientAsset } from "../ui/client-source.js";

type SdkLanguageOption = { id: string; label: string };
type SdkContext = {
  chatUrl?: string;
  workflowUrl?: string;
  token?: string;
  hasWorkflow?: boolean;
};

const moduleUrl = new URL("../ui/public/client-modules/member-sdk.js", import.meta.url).href;
const { MEMBER_SDK_LANGUAGE_OPTIONS, buildMemberSdkSnippet } = (await import(moduleUrl)) as {
  MEMBER_SDK_LANGUAGE_OPTIONS: SdkLanguageOption[];
  buildMemberSdkSnippet: (language: string, context?: SdkContext) => string;
};

const chatUrl = "https://teams.example.com/api/webhooks/team/1/members/support-agent";
const workflowUrl = `${chatUrl}/workflows/ticket-triage`;

describe("member SDK tab", () => {
  const html = () => readFileSync(join(projectRoot, "ui/public/index.html"), "utf8");

  it("adds an SDK tab and panel next to the webhook views", () => {
    const page = html();
    const start = page.indexOf('data-section-page="webhook"');
    assert.ok(start >= 0, "webhook section not found");
    const section = page.slice(start, page.indexOf("</section>", start));
    assert.match(section, /data-wh-tab="sdk"[^>]*>SDK</);
    assert.match(section, /data-wh-panel="sdk"/);
    assert.equal(section.includes('data-wh-tab="api"'), true);
    assert.equal(section.includes('data-wh-tab="docs"'), true);
  });

  it("contains setup, SDK code, endpoint, and use-case UI hooks", () => {
    const page = html();
    for (const id of [
      "emp-wh-sdk-open-api",
      "emp-wh-sdk-enabled-state",
      "emp-wh-sdk-lang",
      "emp-wh-sdk-copy",
      "emp-wh-sdk-code",
      "emp-wh-sdk-chat-url",
      "emp-wh-sdk-workflow-url",
      "emp-wh-sdk-workflow-note",
    ]) {
      assert.equal(page.includes(`id="${id}"`), true, `missing #${id}`);
    }
    assert.equal(page.includes("Build with this member in the middle"), true);
    assert.equal(page.includes("Website chat widget"), true);
    assert.equal(page.includes("Multi-turn assistants"), true);
    assert.equal(page.includes("Workflow automation"), true);
  });

  it("wires the SDK panel to member endpoints, workflow changes, and webhook status", () => {
    const src = readClientAppSource();
    assert.equal(src.includes('from "./client-modules/member-sdk.js"'), true);
    assert.equal(src.includes("buildMemberSdkSnippet"), true);
    assert.equal(src.includes("function renderMemberSdkSnippet"), true);
    assert.equal(src.includes("renderMemberSdkSnippet()"), true);
    assert.equal(src.includes('if (tab === "sdk") renderMemberSdkSnippet()'), true);
    assert.equal(src.includes('getElementById("emp-wh-sdk-enabled-state")'), true);
    assert.equal(src.includes("wh-sdk-lang"), true);
  });

  it("styles the SDK tab cards and code block", () => {
    const css = readClientAsset("styles.css").text;
    assert.match(css, /\.wh-sdk-hero\s*\{/);
    assert.match(css, /\.wh-sdk-steps\s*\{/);
    assert.match(css, /\.wh-sdk-grid\s*\{/);
  });

  it("offers SDK snippets for JavaScript/TypeScript, Python, and PHP", () => {
    const ids = MEMBER_SDK_LANGUAGE_OPTIONS.map((option) => option.id);
    assert.deepEqual(ids, ["javascript", "python", "php"]);
    for (const option of MEMBER_SDK_LANGUAGE_OPTIONS) {
      assert.ok(option.label.trim().length > 0);
      const code = buildMemberSdkSnippet(option.id, {
        chatUrl,
        workflowUrl,
        token: "tok_test_123",
        hasWorkflow: true,
      });
      assert.equal(code.includes(chatUrl), true, `${option.id} missing chat URL`);
      assert.equal(code.includes(workflowUrl), true, `${option.id} missing workflow URL`);
      assert.equal(code.includes("tok_test_123"), true, `${option.id} missing bearer token`);
      assert.equal(code.includes("ticket-triage"), true, `${option.id} missing workflow id`);
    }
  });

  it("exposes chat and workflow helpers in the generated snippets", () => {
    const js = buildMemberSdkSnippet("javascript", {
      chatUrl,
      workflowUrl,
      token: "tok_test_123",
      hasWorkflow: true,
    });
    assert.match(js, /export const member = \{/);
    assert.match(js, /chat: \(message, chatId\) =>/);
    assert.match(js, /runWorkflow: \(input = \{\}\) =>/);
    assert.match(js, /Authorization: `Bearer \$\{MEMBER_TOKEN\}`/);

    const py = buildMemberSdkSnippet("python", { chatUrl, workflowUrl, token: "tok_test_123" });
    assert.match(py, /def chat\(message, chat_id=None\):/);
    assert.match(py, /def run_workflow\(input_data=None\):/);

    const php = buildMemberSdkSnippet("php", { chatUrl, workflowUrl, token: "tok_test_123" });
    assert.match(php, /function memberChat\(string \$message, \?string \$chatId = null\): array/);
    assert.match(php, /function memberRunWorkflow\(array \$input = \[\]\): array/);
  });

  it("notes when no workflow is assigned yet", () => {
    const code = buildMemberSdkSnippet("javascript", {
      chatUrl,
      workflowUrl: `${chatUrl}/workflows/WORKFLOW_ID`,
      token: "tok_test_123",
      hasWorkflow: false,
    });
    assert.equal(code.includes("WORKFLOW_ID"), true);
    assert.match(code, /Assign a workflow/);
  });
});
