import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import {
  promptScheduleLinkContextLines,
  publicOriginFromHeaders,
} from "../bot/lib/prompt-schedule-links.js";
import { readClientAppSource } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

describe("prompt schedule links", () => {
  it("builds member context that documents the schedule link contract", () => {
    const lines = promptScheduleLinkContextLines({
      origin: "http://teams.localhost:3924",
      teamId: "1",
      memberId: "ceo",
      chatId: "chat-20261223041636-uzml",
    });
    const text = lines.join("\n");
    assert.match(text, /## Schedule Prompt Links/);
    assert.match(
      text,
      /http:\/\/teams\.localhost:3924\/team\/1\/members\/ceo\/chat\/chat-20261223041636-uzml\?schedule_prompt_id=/,
    );
    assert.match(
      text,
      /http:\/\/teams\.localhost:3924\/team\/1\/members\/ceo\/chat\/chat-20261223041636-uzml\?preview_prompt_id=/,
    );
    assert.match(text, /preview_title=Morning%20triage/);
    assert.match(text, /preview_prompt=/);
    assert.match(text, /schedule_interval=1440/);
    assert.match(text, /schedule_time=08:00/);
    assert.match(text, /schedule_days=1,2,3,4,5/);
    assert.match(text, /schedule_run_at=/);
    assert.match(text, /schedule_prompt=/);
    assert.match(text, /Preview links open the Prompt Library with that prompt selected/);

    assert.deepEqual(
      promptScheduleLinkContextLines({ origin: "http://teams.localhost:3924", memberId: "ceo", chatId: "" }),
      [],
    );
    assert.equal(publicOriginFromHeaders({ host: "teams.localhost:3924" }), "http://teams.localhost:3924");
    assert.equal(
      publicOriginFromHeaders({
        host: "internal:3924",
        "x-forwarded-proto": "https",
        "x-forwarded-host": "teams.example.com",
      }),
      "https://teams.example.com",
    );
  });

  it("threads the request origin and chat id into the member chat context", () => {
    const runtime = read("bot/lib/member-chat-runtime.ts");
    const chat = read("bot/lib/member-chat.ts");
    const route = read("ui/routes/members.ts");
    const prompt = read("bot/lib/member-prompt.ts");

    assert.match(prompt, /promptScheduleLinkContextLines\(\{ origin: options\.origin, memberId, chatId: options\.chatId \}\)/);
    assert.match(runtime, /origin: args\.origin,[\s\S]*chatId: args\.chat\.id/);
    assert.match(chat, /origin: options\?\.origin \|\| null/);
    assert.match(route, /origin: publicOriginFromHeaders\(req\.headers\)/);
  });

  it("includes prompt ids in the member prompt library context", () => {
    const lines = promptScheduleLinkContextLines({
      origin: "http://teams.localhost:3924",
      teamId: "1",
      memberId: "ceo",
      chatId: "chat-1",
    });
    assert.ok(lines.some((line) => line.includes("schedule_prompt_id")));
    assert.ok(lines.some((line) => line.includes("preview_prompt_id")));
    const prompts = read("bot/lib/proactivity-prompts.ts");
    assert.match(prompts, /\[id: \$\{item\.id\}\]/);
  });

  function extractConstArray(source: string, name: string): string {
    const start = source.indexOf(`const ${name}`);
    assert.ok(start >= 0, `const ${name} not found`);
    const end = source.indexOf("];", start);
    assert.ok(end > start, `${name} should end with ];`);
    return source.slice(start, end + 2);
  }

  function loadClientParser() {
    const source = read("ui/client/app/19c-member-prompt-picker.js");
    const prompts = JSON.parse(read("catalog/proactivity-prompts.json"));
    const factory = new Function(
      "window",
      "MEMBER_PROACTIVITY_PROMPTS",
      `
      const PROMPT_SCHEDULE_INTERVALS = [["15", "Every 15 minutes"], ["60", "Every hour"], ["360", "Every 6 hours"], ["1440", "Daily"], ["10080", "Weekly"]];
      const PROMPT_SCHEDULE_DAYS = [
        { value: 1, label: "M", short: "Mon", full: "Monday" },
        { value: 2, label: "T", short: "Tue", full: "Tuesday" },
        { value: 3, label: "W", short: "Wed", full: "Wednesday" },
        { value: 4, label: "T", short: "Thu", full: "Thursday" },
        { value: 5, label: "F", short: "Fri", full: "Friday" },
        { value: 6, label: "S", short: "Sat", full: "Saturday" },
        { value: 0, label: "S", short: "Sun", full: "Sunday" },
      ];
      ${extractFunction(source, "promptScheduleDatetimeLocalValue")}
      ${extractFunction(source, "promptScheduleNormalizeInterval")}
      ${extractFunction(source, "promptScheduleNormalizeTime")}
      ${extractFunction(source, "promptScheduleNormalizeDays")}
      ${extractFunction(source, "promptScheduleNormalizeRunAt")}
      ${extractConstArray(source, "PROMPT_SCHEDULE_LINK_PARAMS")}
      ${extractConstArray(source, "PROMPT_PREVIEW_LINK_PARAMS")}
      ${extractFunction(source, "promptScheduleLinkPromptFromParams")}
      ${extractFunction(source, "promptSchedulePrefillFromUrl")}
      ${extractFunction(source, "promptPreviewFromUrl")}
      ${extractFunction(source, "promptLinkActionFromUrl")}
      return {
        promptSchedulePrefillFromUrl,
        promptPreviewFromUrl,
        promptLinkActionFromUrl,
        promptScheduleNormalizeTime,
        promptScheduleNormalizeDays,
      };
      `,
    );
    return factory({ location: { origin: "http://teams.localhost:3924" } }, prompts) as {
      promptSchedulePrefillFromUrl: (url: string) => {
        url: URL;
        prefill: {
          promptId: string;
          title: string;
          prompt: string;
          mode: string;
          interval: number;
          timeOfDay: string;
          daysOfWeek: number[];
          runAt: string;
        };
      } | null;
      promptPreviewFromUrl: (url: string) => {
        url: URL;
        preview: { promptId: string; title: string; prompt: string };
      } | null;
      promptLinkActionFromUrl: (url: string) =>
        | { kind: "schedule"; prefill: { prompt: string } }
        | { kind: "preview"; preview: { prompt: string } }
        | null;
    };
  }

  it("parses agent schedule links into prefill options", () => {
    const { promptSchedulePrefillFromUrl } = loadClientParser();
    const parsed = promptSchedulePrefillFromUrl(
      "http://teams.localhost:3924/team/1/members/ceo/chat/chat-1" +
        "?schedule_prompt_id=ops-daily-attention" +
        "&schedule_title=Morning%20triage" +
        "&schedule_mode=recurring&schedule_interval=1440" +
        "&schedule_time=8:05&schedule_days=5,1,3,2,4",
    );
    assert.ok(parsed);
    assert.equal(parsed.prefill.promptId, "ops-daily-attention");
    assert.equal(parsed.prefill.title, "Morning triage");
    assert.match(parsed.prefill.prompt, /Review everything that happened recently/);
    assert.equal(parsed.prefill.mode, "recurring");
    assert.equal(parsed.prefill.interval, 1440);
    assert.equal(parsed.prefill.timeOfDay, "08:05");
    assert.deepEqual(parsed.prefill.daysOfWeek, [1, 2, 3, 4, 5]);
  });

  it("supports custom one-time prompts and defaults recurring links to daily", () => {
    const { promptSchedulePrefillFromUrl } = loadClientParser();
    const custom = promptSchedulePrefillFromUrl(
      "/team/1/members/ceo/chat/chat-1" +
        "?schedule_prompt=Check%20%28today%29&schedule_mode=once" +
        "&schedule_run_at=2026-12-23T09:30",
    );
    assert.ok(custom);
    assert.equal(custom.prefill.prompt, "Check (today)");
    assert.equal(custom.prefill.mode, "once");
    assert.equal(custom.prefill.runAt, "2026-12-23T09:30");

    const recurring = promptSchedulePrefillFromUrl(
      "/team/1/members/ceo/chat/chat-1?schedule_prompt=Daily%20check&schedule_mode=recurring&schedule_time=09:00",
    );
    assert.ok(recurring);
    assert.equal(recurring.prefill.interval, 1440);
    assert.equal(recurring.prefill.timeOfDay, "09:00");

    assert.equal(
      promptSchedulePrefillFromUrl("https://evil.example/team/1/members/ceo/chat/chat-1?schedule_prompt=hi"),
      null,
    );
    assert.equal(
      promptSchedulePrefillFromUrl("/team/1/members/ceo/chat/chat-1?schedule_prompt_id=missing"),
      null,
    );
    assert.equal(promptSchedulePrefillFromUrl("/team/1/members/ceo/chat/chat-1"), null);
  });

  it("parses preview links into a prompt without scheduling parameters", () => {
    const { promptPreviewFromUrl, promptLinkActionFromUrl } = loadClientParser();
    const parsed = promptPreviewFromUrl(
      "http://teams.localhost:3924/team/1/members/ceo/chat/chat-1" +
        "?preview_prompt_id=ops-daily-attention&preview_title=Morning%20triage",
    );
    assert.ok(parsed);
    assert.equal(parsed.preview.promptId, "ops-daily-attention");
    assert.equal(parsed.preview.title, "Morning triage");
    assert.match(parsed.preview.prompt, /Review everything that happened recently/);
    assert.equal(promptLinkActionFromUrl("/team/1/members/ceo/chat/chat-1?preview_prompt=Hello")?.kind, "preview");

    const custom = promptPreviewFromUrl(
      "/team/1/members/ceo/chat/chat-1?preview_prompt=Check%20%28today%29&preview_label=Today%20check",
    );
    assert.ok(custom);
    assert.equal(custom.preview.prompt, "Check (today)");
    assert.equal(custom.preview.title, "Today check");

    assert.equal(promptPreviewFromUrl("/team/1/members/ceo/chat/chat-1?preview_prompt_id=missing"), null);
    assert.equal(
      promptPreviewFromUrl("https://evil.example/team/1/members/ceo/chat/chat-1?preview_prompt=hi"),
      null,
    );
    assert.equal(
      promptLinkActionFromUrl("/team/1/members/ceo/chat/chat-1?schedule_prompt_id=ops-daily-attention")?.kind,
      "schedule",
    );
  });

  it("offers a preview button in the schedule dialog that opens a new chat", () => {
    const src = read("ui/client/app/19c-member-prompt-picker.js");
    const styles = read("ui/client/styles/16-member-prompt-picker.css");
    assert.equal(src.includes("data-prompt-schedule-preview"), true);
    assert.equal(src.includes("Preview in new chat"), true);
    assert.match(src, /function runPromptPreviewInNewChat\(prompt\)/);
    assert.match(src, /startChatFromHome\(prompt\)\.catch/);
    assert.match(src, /if \(runPromptPreviewInNewChat\(promptVal\)\) close\(\);/);
    assert.match(styles, /\.prompt-schedule-preview-btn\s*\{[^}]*margin-right:\s*auto/);
  });

  it("prefills modal controls and opens from chat clicks or deep links", () => {
    const src = read("ui/client/app/19c-member-prompt-picker.js");
    const providers = read("ui/client/app/13-providers-and-team-settings.js");
    const chatDetail = read("ui/client/app/11-member-catalog-and-detail.js");
    const bundle = readClientAppSource();

    assert.equal(bundle.includes("function promptSchedulePrefillFromUrl"), true);
    assert.equal(bundle.includes("function promptPreviewFromUrl"), true);
    assert.equal(bundle.includes("function applyPromptScheduleLinkFromLocation"), true);
    assert.match(
      src,
      /function openPromptScheduleModal\(\{[\s\S]*mode = "once"[\s\S]*runAt = ""[\s\S]*interval = 60[\s\S]*timeOfDay = "09:00"[\s\S]*daysOfWeek = \[\]/,
    );
    assert.match(src, /daysOfWeek = \[\],[\s\S]*delivery = null,\s*\} = \{\}\)/);
    assert.match(src, /\$\{prefillMode === "once" \? "selected" : ""\}/);
    assert.match(src, /\$\{prefillMode === "recurring" \? "selected" : ""\}/);
    assert.match(src, /Number\(value\) === prefillInterval \? "selected" : ""/);
    assert.match(src, /value="\$\{escapeHtml\(prefillTime\)\}"/);
    assert.match(src, /value="\$\{escapeHtml\(prefillRunAt\)\}"/);
    assert.match(src, /aria-pressed="\$\{prefillDays\.includes\(day\.value\) \? "true" : "false"\}"/);
    assert.equal(src.includes('document.addEventListener("click", handlePromptScheduleLinkClick)'), true);
    assert.match(src, /openPromptScheduleModal\(prefill\)/);
    assert.match(src, /function applyPromptScheduleLinkFromLocation\(memberId = activeMemberId\)/);
    assert.match(src, /function openPromptPreviewLibrary\(preview\)/);
    assert.match(src, /if \(preview\) \{[\s\S]*openPromptPreviewLibrary\(preview\)/);
    assert.match(src, /if \(action\.kind === "preview"\) \{[\s\S]*openPromptPreviewLibrary\(action\.preview\)/);
    assert.match(src, /openMemberPromptLibraryModal\(\{ preview \}\)/);
    assert.match(providers, /applyPromptScheduleLinkFromLocation\(id\)/);
    assert.match(chatDetail, /const requestedChatId = activeChatId;[\s\S]*if \(activeChatId !== requestedChatId\) return;/);
  });

  it("supports chat and Slack delivery targets in the schedule dialog", () => {
    const src = read("ui/client/app/19c-member-prompt-picker.js");
    const styles = read("ui/client/styles/16-member-prompt-picker.css");

    assert.match(
      src,
      /PROMPT_SCHEDULE_DELIVERIES = \[[\s\S]*\["chat", "In-app chat thread"\][\s\S]*\["slack_channel", "Slack channel"\][\s\S]*\["slack_dm", "Slack DM"\][\s\S]*\];/,
    );
    assert.match(src, /<select id="prompt-schedule-delivery">/);
    assert.match(src, /id="prompt-schedule-delivery-chat-wrap"/);
    assert.match(src, /id="prompt-schedule-slack-channel-wrap"/);
    assert.match(src, /<select id="prompt-schedule-slack-channel"/);
    assert.match(src, /id="prompt-schedule-slack-who-wrap"/);
    assert.match(src, /<input id="prompt-schedule-slack-who"/);
    assert.match(src, /deliverySel\?\.addEventListener\("change", syncDelivery\)/);
    assert.match(src, /if \(isSlackChannel\) loadSlackChannels\(\);/);
    assert.match(src, /api\("\/api\/slack\/channels"\)/);
    assert.match(src, /delivery = \{ type: "slack_channel", channel: channelVal \};/);
    assert.match(src, /delivery = \{ type: "slack_dm", who: whoVal \};/);
    assert.match(src, /delivery = \{ type: "chat" \};/);
    assert.match(src, /\bmode,\s*delivery,\s*\.\.\.cadence,/);
    assert.match(src, /Pick a Slack channel to deliver to\./);
    assert.match(src, /Enter a Slack recipient \(name, email, or user ID\)\./);
    assert.match(src, /Connect Slack in Team Settings → Apps to deliver there\./);
    assert.match(src, /const prefillDeliveryType = PROMPT_SCHEDULE_DELIVERIES\.some\(/);
    assert.match(src, /const prefillDeliveryChannel = String\(prefillDelivery\.channel \|\| ""\)\.trim\(\);/);
    assert.match(src, /const prefillDeliveryWho = String\(prefillDelivery\.who \|\| ""\)\.trim\(\);/);
    assert.match(styles, /\.prompt-schedule-delivery-note\s*\{/);
  });

  it("opens the Prompt Library modal with the linked prompt featured for scheduling", () => {
    const dashboard = read("ui/client/app/28-member-home-dashboard.js");
    const bundle = readClientAppSource();

    assert.match(dashboard, /function memberPromptLibraryModalPreviewItem\(options\)/);
    assert.match(dashboard, /function memberPromptLibraryModalFeaturedHtml\(item\)/);
    assert.match(dashboard, /data-mw-prompt-modal-schedule=/);
    assert.match(dashboard, /data-mw-prompt-modal-featured/);
    assert.match(dashboard, /openPromptScheduleModal\(\{ promptId, title, prompt \}\)/);
    assert.match(dashboard, /function openMemberPromptLibraryModal\(options = \{\}\)/);
    assert.match(bundle, /function openPromptPreviewLibrary\(preview\)/);
    assert.match(bundle, /function openMemberPromptLibraryModal\(options = \{\}\)/);
  });
});
