import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAppSource, readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} not found in client source`);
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

describe("member Home dashboard", () => {
  const page = () => read("ui/public/index.html");
  const css = () => readClientAsset("styles.css").text;
  const dashboardSrc = () => read("ui/client/app/28-member-home-dashboard.js");

  const homeSlice = () => {
    const html = page();
    const start = html.indexOf('id="mw-chat-home"');
    const end = html.indexOf('id="mw-chat-thread"');
    assert.ok(start > 0 && end > start, "expected member Home and thread views");
    return html.slice(start, end);
  };

  it("renders the Agents-style dashboard layout inside member Home", () => {
    const home = homeSlice();
    for (const id of [
      "mw-home-dashboard",
      "mw-hero-title",
      "mw-home-sub",
      "mw-hero-form",
      "mw-hero-input",
      "mw-home-try-chips",
      "mw-home-stats",
      "mw-home-recent-section",
      "mw-home-recent-list",
      "mw-home-activity",
      "mw-callout-strip",
    ]) {
      assert.ok(home.includes(`id="${id}"`), `${id} should be in the member Home view`);
    }
    assert.ok(home.indexOf('id="mw-home-dashboard"') < home.indexOf('id="mw-hero-form"'));
    assert.ok(home.indexOf('id="mw-hero-form"') < home.indexOf('id="mw-home-stats"'));
    assert.ok(home.indexOf('id="mw-home-stats"') < home.indexOf('class="mw-home-grid"'));
    assert.ok(home.indexOf('id="mw-home-recent-list"') < home.indexOf('id="mw-home-activity"'));
    assert.equal(home.includes("Agent overview"), true);
    assert.equal(home.includes("Recent activity"), true);
  });

  it("populates header, starter chips, stats, and activity from active member data", () => {
    const src = dashboardSrc();
    assert.match(src, /function renderMemberHomeDashboard\(/);
    assert.match(src, /function memberHomeDashboardStatsHtml\(/);
    assert.match(src, /function memberHomeDashboardActivityHtml\(/);
    assert.match(src, /Apps allowed/);
    assert.match(src, /Automations on/);
    assert.match(src, /Brain items/);
    assert.match(src, /Conversations/);
    assert.match(src, /data-mw-home-goto="apps"/);
    assert.match(src, /data-mw-home-goto="scheduler"/);
    assert.match(src, /data-mw-home-goto="memory"/);
    assert.match(src, /data-mw-home-goto="chat"/);
    assert.match(src, /fillMemberPromptComposer\(prompt\)/);
    assert.equal(src.includes("requestSubmit"), false);
    assert.match(src, /icon="mw-home-try-chips"|getElementById\("mw-home-try-chips"\)/);
    assert.match(src, /data-mw-home-prompt=/);
  });

  it("labels the Home chips as Prompt Library and adds a More chip that opens the prompt modal", () => {
    const src = dashboardSrc();
    assert.ok(src.includes(">Prompt Library:</span>"));
    assert.equal(src.includes(">Try</span>"), false);
    assert.match(src, /data-mw-home-more-prompts>More<\/button>/);
    assert.match(src, /function openMemberPromptLibraryModal\(/);
    assert.match(src, /getElementById\("mw-prompt-modal-backdrop"\)/);
    assert.match(src, /data-mw-home-modal-prompt=/);
    assert.match(src, /data-mw-home-more-prompts[\s\S]*openMemberPromptLibraryModal\(\)/);
    const styles = css();
    assert.match(styles, /\.mw-prompt-modal-backdrop\s*\{/);
    assert.match(styles, /\.mw-prompt-modal\s*\{/);
  });

  it("offers category, app, and sort filters plus clear in the Prompt Library modal", () => {
    const src = dashboardSrc();
    for (const id of [
      "mw-prompt-modal-category",
      "mw-prompt-modal-app",
      "mw-prompt-modal-sort",
    ]) {
      assert.ok(src.includes(id), `${id} filter should be in the modal`);
    }
    assert.match(src, /function memberPromptLibraryModalFilters\(/);
    assert.match(src, /if \(category !== "all" && item\.category !== category\) return false;/);
    assert.match(src, /if \(app !== "all" && !\(Array\.isArray\(item\.apps\) && item\.apps\.includes\(app\)\)\) return false;/);
    assert.match(src, /sort === "title"/);
    assert.match(src, /sort === "category"/);
    assert.match(src, /data-mw-prompt-modal-clear/);
    const styles = css();
    assert.match(styles, /\.mw-prompt-modal-toolbar\s*\{/);
    assert.match(styles, /\.mw-prompt-modal-select\s*\{/);
  });

  it("adds executions details with recently ran runs and what's up next to Home", () => {
    const home = homeSlice();
    for (const id of [
      "mw-home-executions",
      "mw-home-execs-summary",
      "mw-home-recent-runs",
      "mw-home-next-runs",
    ]) {
      assert.ok(home.includes(`id="${id}"`), `${id} should be in the member Home view`);
    }
    assert.equal(home.includes("Recently ran"), true);
    assert.equal(home.includes("Up next"), true);
    assert.ok(home.indexOf('id="mw-home-stats"') < home.indexOf('id="mw-home-executions"'));
    assert.ok(home.indexOf('id="mw-home-executions"') < home.indexOf('class="mw-home-grid"'));
    assert.equal(home.includes('data-mw-home-goto="executions"'), true);
    assert.equal(home.includes('data-mw-home-goto="scheduler"'), true);

    const src = dashboardSrc();
    assert.match(src, /function renderMemberHomeExecutions\(/);
    assert.match(src, /function memberHomeExecutionSource\(/);
    assert.match(src, /async function loadMemberHomeExecutions\(/);
    assert.match(src, /api\(`\/api\/members\/\$\{encodeURIComponent\(memberId\)\}\/executions`\)/);
    assert.match(src, /memberExecutionsCache/);
    assert.match(src, /mwAgentPanelState\.schedules/);
    assert.match(src, /data-execution-id="\$\{escapeHtml\(ex\.id\)\}"/);
    assert.match(src, /data-mw-home-goto="scheduler"/);
    assert.match(src, /renderMemberHomeExecutions\(\);/);
    assert.match(src, /Last run/);
    assert.match(src, /Loading runs…/);
    assert.match(src, /No runs yet/);
    assert.match(src, /Due now/);
    const chatLogs = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chatLogs, /loadMemberHomeExecutions\(activeMemberId, \{ force: true \}\)/);
  });

  it("sorts recent runs and projects the member's upcoming scheduled runs", () => {
    const src = dashboardSrc();
    const helpers = ["memberHomeRecentRuns", "memberHomeUpcomingRuns"]
      .map((name) => extractFunction(src, name))
      .join("\n");
    const api = new Function(`${helpers}; return { memberHomeRecentRuns, memberHomeUpcomingRuns };`)() as {
      memberHomeRecentRuns: (
        executions: Array<Record<string, unknown>>,
        limit?: number,
      ) => Array<{ id: string }>;
      memberHomeUpcomingRuns: (
        schedules: Array<Record<string, unknown>>,
        nowMs?: number,
      ) => Array<{ schedule: { id: string }; nextMs: number; overdue: boolean }>;
    };
    const nowMs = new Date(2026, 11, 26, 12, 0, 0).getTime();
    const recent = api.memberHomeRecentRuns(
      [
        { id: "old", created_at: "2026-12-26T10:00:00Z" },
        { id: "new", created_at: "2026-12-26T12:00:00Z" },
        { id: "mid", created_at: "2026-12-26T11:00:00Z" },
        { id: "", created_at: "2026-12-26T13:00:00Z" },
      ],
      2,
    );
    assert.deepEqual(
      recent.map((ex) => ex.id),
      ["new", "mid"],
    );

    const soon = new Date(nowMs + 60 * 60_000).toISOString();
    const later = new Date(nowMs + 3 * 60 * 60_000).toISOString();
    const overdue = new Date(nowMs - 60_000).toISOString();
    const upcoming = api.memberHomeUpcomingRuns(
      [
        { id: "later", enabled: true, next_run_at: later },
        { id: "disabled", enabled: false, next_run_at: soon },
        { id: "bad", enabled: true, next_run_at: null },
        { id: "overdue", enabled: true, next_run_at: overdue },
        { id: "soon", enabled: true, next_run_at: soon },
      ],
      nowMs,
    );
    assert.deepEqual(
      upcoming.map((run) => run.schedule.id),
      ["overdue", "soon", "later"],
    );
    assert.equal(upcoming[0].overdue, true);
    assert.equal(upcoming[1].overdue, false);
  });

  it("styles the executions details panels with stacked cards on narrow screens", () => {
    const styles = css();
    assert.match(styles, /#member-view \.mw-home-execs\s*\{/);
    assert.match(
      styles,
      /#member-view \.mw-home-execs-grid\s*\{[^}]*grid-template-columns: repeat\(2, minmax\(0, 1fr\)\);/,
    );
    assert.match(styles, /#member-view \.mw-home-run-item/);
    assert.match(styles, /#member-view \.mw-home-next-item/);
    assert.match(
      styles,
      /@media \(max-width: 900px\)[\s\S]*#member-view \.mw-home-execs-grid\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/,
    );
  });

  it("hides the prompt library sidebar on Home and the chat list", () => {
    const styles = css();
    assert.match(
      styles,
      /\.mw-chat-page\[data-chat-mode="home"\] \.mw-prompt-sidebar,[\s\S]{0,120}\.mw-chat-page\[data-chat-mode="list"\] \.mw-prompt-sidebar\s*\{[^}]*display:\s*none;/,
    );
    assert.equal(
      /\.mw-chat-page\[data-chat-mode="thread"\] \.mw-prompt-sidebar\s*\{[^}]*display:\s*none;/.test(styles),
      false,
      "prompt sidebar should stay visible in thread mode",
    );
  });

  it("refreshes the dashboard when member data, panel data, or chats change", () => {
    const chat = read("ui/client/app/09-member-chat-and-logs.js");
    assert.match(chat, /syncMemberWorkspaceChrome[\s\S]*renderMemberHomeDashboard\(\)/);
    assert.match(chat, /renderChatList\(chats\)[\s\S]*renderMemberHomeDashboard\(\)/);
    assert.match(chat, /loadMemberAgentPanel\(activeMemberId\)/);
    const panel = read("ui/client/app/27-member-agent-panel.js");
    assert.match(panel, /renderMemberAgentPanel[\s\S]*renderMemberHomeDashboard\(\)/);
    assert.ok(readClientAppSource().includes("function renderMemberHomeDashboard()"));
  });

  it("styles the dashboard with the Agents overview tokens and responsive stacking", () => {
    const styles = css();
    assert.match(styles, /#member-view \.mw-home-dashboard\s*\{/);
    assert.match(styles, /#member-view \.mw-home-stats\s*\{[^}]*grid-template-columns: repeat\(4, minmax\(0, 1fr\)\);/);
    assert.match(styles, /#member-view \.mw-home-grid\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\) 230px;/);
    assert.match(styles, /#member-view \.mw-home-stat-value\s*\{[^}]*font-family: var\(--ag-serif\);/);
    assert.match(styles, /#member-view \.mw-home-try-chip\s*\{/);
    assert.match(styles, /@media \(max-width: 1380px\)[\s\S]*#member-view \.mw-home-grid\s*\{[^}]*grid-template-columns: minmax\(0, 1fr\);/);
  });
});
