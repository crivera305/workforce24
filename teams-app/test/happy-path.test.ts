import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("happy path: connect AI + App then run proactivity prompts", () => {
  it("renders the onboarding happy-path flow", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="happy-path-home"'), true);
    assert.match(page, /Set up your team in a few minutes/i);
    assert.match(page, /Pick a teammate, connect their AI and an app, then click a prompt/i);

    const settings = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(settings.includes("renderHappyPathHome();"), true);

    const quickStart = read("ui/client/app/13b-happy-path.js");
    assert.equal(quickStart.includes("function happyPathConnectProvider"), true);
    assert.equal(quickStart.includes("async function happyPathSelectApp"), true);
    assert.equal(quickStart.includes("function happyPathPromptCandidates"), true);
    assert.equal(quickStart.includes("data-hp-connect-provider"), true);
    assert.equal(quickStart.includes("data-hp-app"), true);
    assert.equal(quickStart.includes("data-hp-connect-app"), true);
    assert.equal(quickStart.includes("async function happyPathConnectApp"), true);
    assert.equal(quickStart.includes("async function happyPathAssignApp"), true);
    assert.equal(quickStart.includes("${st.connected ? `<span class=\"hp-chip-tag\">Connected</span>` : \"\"}"), true);
    assert.equal(quickStart.includes("hp-chip-tag\">Added"), false);
    assert.equal(quickStart.includes("is added to ${escapeHtml(member.name)}"), false);
    assert.equal(quickStart.includes("data-hp-prompt-id"), true);
    assert.equal(quickStart.includes("renderTeamAppConfigHtml"), true);
    assert.equal(quickStart.includes("happyPathRunPendingPrompt"), true);
    const selectStart = quickStart.indexOf("async function happyPathSelectApp(appId)");
    const assignStart = quickStart.indexOf("async function happyPathAssignApp(member, appId)");
    assert.equal(selectStart >= 0 && assignStart > selectStart, true);
    const selectFn = quickStart.slice(selectStart, assignStart);
    assert.equal(selectFn.includes("/api/"), false);
    assert.equal(selectFn.includes("happyPathAssignApp"), false);

    const css = read("ui/client/styles/17-happy-path.css");
    assert.match(css, /\.hp-card\s*\{/);
    assert.match(css, /\.hp-prompt-card\s*\{/);
  });

  it("streamlines the member wizard to role, AI, app, and review", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="mw-member-provider"'), true);
    assert.equal(page.includes('id="mw-member-model"'), true);
    assert.equal(page.includes('data-mw-step="0"'), true);
    assert.equal(page.includes('data-mw-step="3"'), true);
    assert.equal(page.includes('data-mw-step="4"'), false);
    assert.equal(page.includes('data-mw-step="5"'), false);

    const wizard = read("ui/client/app/12-navigation-and-member-wizard.js");
    assert.equal(wizard.includes('const MW_STEP_LABELS = ["Role", "AI", "App", "Review"]'), true);
    assert.equal(wizard.includes('const MW_REVIEW_STEP = 3'), true);
    assert.equal(wizard.includes("provider: memberWizardState.provider"), true);
    assert.equal(wizard.includes("model:"), true);
    assert.equal(wizard.includes("Enable & open chat"), true);
    assert.equal(
      wizard.includes("navigate(teamHash(`/members/${encodeURIComponent(id)}/chat`))"),
      true,
    );
    assert.equal(wizard.includes("resetMemberPromptPicker();"), true);

    const bindings = read("ui/client/app/15-refresh-and-admin-bindings.js");
    assert.equal(bindings.includes("mwEls.provider?.addEventListener"), true);
    assert.equal(bindings.includes("mwEls.model?.addEventListener"), true);
  });

  it("opens proactive prompts by default on the member chat home", () => {
    const picker = read("ui/client/app/19c-member-prompt-picker.js");
    assert.equal(picker.includes("initialized: false"), true);
    assert.equal(picker.includes("if (!memberPromptPickerState.initialized)"), true);
    assert.equal(picker.includes('memberPromptPickerState.category = "proactivity"'), true);
    assert.equal(picker.includes("function memberPromptPickerEligibleCount"), true);
  });

  it("gives onboarding its own page with the happy-path flow", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes('id="team-onboarding-panel"'), true);
    assert.equal(page.includes('aria-labelledby="team-onboarding-title"'), true);
    assert.equal(page.includes('id="team-onboarding-body"'), true);
    assert.equal(page.includes('id="happy-path-home"'), true);
    assert.equal(page.includes('aria-label="Member Settings"'), true);
    assert.equal(page.includes('id="dash-open-onboarding"'), true);
    assert.equal(page.includes("Follow the onboarding flow below"), false);

    const onboardingPanelStart = page.indexOf('id="team-onboarding-panel"');
    const filesPanelStart = page.indexOf('id="team-files-panel"');
    const onboardingBodyPos = page.indexOf('id="team-onboarding-body"');
    const happyPathPos = page.indexOf('id="happy-path-home"');
    assert.equal(onboardingBodyPos > onboardingPanelStart, true);
    assert.equal(happyPathPos > onboardingBodyPos, true);
    assert.equal(happyPathPos < filesPanelStart, true);
    const homeStart = page.indexOf('id="home-view"');
    assert.equal(page.slice(homeStart).includes('id="happy-path-home"'), false);

    const dashboard = read("ui/client/app/02-dashboard.js");
    assert.equal(dashboard.includes("renderHappyPathHome()"), false);

    const flow = read("ui/client/app/13b-happy-path.js");
    assert.equal(flow.includes("<p class=\"eyebrow\">Happy path</p>"), false);
    assert.equal(flow.includes("settings complete"), false);
    assert.equal(flow.includes("function happyPathPromptRan"), true);
    assert.equal(flow.includes("teams.onboarding.prompted."), true);
    assert.equal(flow.includes("onboardingTotals.tryDone"), true);
    assert.equal(flow.includes("function happyPathRenderOnboardingFooter"), false);
    assert.equal(flow.includes("data-hp-finish-onboarding"), false);
    assert.equal(flow.includes("function happyPathFinishOnboarding"), false);
    assert.equal(flow.includes("happyPathState.hidden"), false);
    assert.match(flow, /Run a proactive prompt/);
    assert.match(flow, /You’re all set/);

    const team = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(team.includes("updateOnboardingTotalProgress"), true);
    assert.equal(team.includes("onboardingTotals.setupDone"), true);

    const css = read("ui/client/styles/17-happy-path.css");
    assert.match(css, /\.onboarding-footer\s*\{/);
    assert.match(css, /\.onboarding-total-bar\s*\{/);
    assert.match(css, /\.onboarding-hero\s*\{/);
    assert.equal(css.includes(".hp-onboarding-footer"), false);
  });

  it("restores the original 3 onboarding cards with their steps", () => {
    const team = read("ui/client/app/13-providers-and-team-settings.js");
    const start = team.indexOf("async function loadOnboardingProgress(payload)");
    const end = team.indexOf("function finishOnboardingAndContinue()");
    assert.equal(start >= 0, true);
    assert.equal(end > start, true);
    const progress = team.slice(start, end);
    assert.equal(progress.includes('title: "Connect"'), true);
    assert.equal(progress.includes('summary: "Choose the AI and apps your team can use."'), true);
    assert.equal(progress.includes('label: "Turn on an AI provider"'), true);
    assert.equal(progress.includes('label: "Make sure it’s connected"'), true);
    assert.equal(progress.includes('label: "Turn on the apps your team uses (optional)"'), true);
    assert.equal(progress.includes('title: "Train"'), true);
    assert.equal(progress.includes('summary: "Add your first teammate and tell them what to do."'), true);
    assert.equal(progress.includes('label: "Create a teammate"'), true);
    assert.equal(progress.includes('label: "Add a short description or connect an app"'), true);
    assert.equal(progress.includes('title: "Go live"'), true);
    assert.equal(progress.includes('summary: "Put a workflow to work and run it once."'), true);
    assert.equal(progress.includes('label: "Assign a workflow to a teammate"'), true);
    assert.equal(progress.includes('label: "Run a workflow once"'), true);
    assert.equal(progress.includes('href: teamHash("/settings")'), true);
    assert.equal(progress.includes('href: teamHash("/members")'), true);
    assert.equal(progress.includes('href: teamHash("/workflows")'), true);

    const panel = team.slice(team.indexOf("async function renderTeamOnboardingPanel(payload)"));
    assert.equal(panel.includes('class="onboarding-steps"'), true);
    assert.equal(panel.includes('class="onboarding-checks"'), true);
    assert.equal(panel.includes('class="onboarding-check-mark"'), true);
    assert.equal(panel.includes("onboarding-step-actions"), true);
    assert.equal(panel.includes("onboarding-step-link"), true);
    assert.equal(panel.includes("data-onboarding-continue"), false);
    assert.equal(panel.includes('id="onboarding-dont-show"'), false);
    assert.equal(panel.includes("updateOnboardingTotalProgress();"), true);

    const page = read("ui/public/index.html");
    assert.equal(page.includes('data-onboarding-continue'), true);
    assert.equal(page.includes('id="onboarding-dont-show"'), true);
    assert.equal(page.includes("The three basics every new team needs first."), true);
    assert.equal(page.includes('>Team Settings</h3>'), true);
    assert.equal(page.includes('>Member Settings</h3>'), true);
    assert.equal(page.includes("Connect → Train → Go live. The standard setup path for every team."), false);
  });

  it("routes the onboarding page, nav item, and dashboard link to /onboarding", () => {
    const team = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(team.includes("async function renderTeamOnboardingPanel(payload)"), true);
    assert.equal(team.includes("async function loadOnboardingProgress(payload)"), true);
    assert.equal(team.includes("function finishOnboardingAndContinue()"), true);
    assert.equal(team.includes("await renderTeamOnboardingPanel(payload)"), true);
    assert.equal(team.includes('onboarding: { panels: ["team-onboarding-panel"], title: "Onboarding", navId: "hs-nav-onboarding" }'), true);
    assert.equal(team.includes("if (adminPage === \"onboarding\")"), true);
    assert.equal(team.includes('title: "Connect"'), true);
    assert.equal(team.includes('title: "Train"'), true);
    assert.equal(team.includes('title: "Go live"'), true);
    assert.equal(team.includes('link.href = workspaceHashFor(`/${key}`)'), true);
    assert.equal(team.includes('document.getElementById("dash-open-onboarding")'), true);
    assert.equal(team.includes("happyPathRunPendingPrompt(id)"), true);

    const admin = read("ui/client/app/14-admin.js");
    assert.equal(admin.includes('rest === "/onboarding"'), false);
    assert.equal(admin.includes("teamSettingsMatch = rest.match(/^\\/(settings|users|files|onboarding)$/)"), true);
    const nav = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    assert.equal(nav.includes("[data-onboarding-continue]"), true);
    assert.equal(nav.includes("finishOnboardingAndContinue()"), true);
    const onboardingNav = nav.slice(nav.indexOf('hs-nav-onboarding'));
    assert.equal(onboardingNav.includes('navigate(workspaceHashFor("/onboarding"))'), true);
    const dashNav = nav.slice(nav.indexOf('dash-open-onboarding'));
    assert.equal(dashNav.includes('navigate(workspaceHashFor("/onboarding"))'), true);
  });

  it("puts onboarding before Home in the sidebar and lands on it first", () => {
    const page = read("ui/public/index.html");
    const navStart = page.indexOf('id="hs-workspace-nav"');
    const sidebarNav = page.slice(navStart, page.indexOf("</nav>", navStart));
    const onboardingPos = sidebarNav.indexOf('id="hs-nav-onboarding"');
    const homePos = sidebarNav.indexOf('id="hs-nav-home"');
    assert.equal(onboardingPos >= 0, true);
    assert.equal(homePos > onboardingPos, true);

    const admin = read("ui/client/app/14-admin.js");
    assert.equal(admin.includes('history.replaceState(null, "", teamHash("/onboarding"))'), true);
    assert.equal(admin.includes('if (rest === "/home")'), true);
    assert.equal(admin.includes("isOnboardingDismissed()"), true);

    const nav = read("ui/client/app/18-chat-submit-and-workflow-actions.js");
    assert.equal(nav.includes('navigate(workspaceHashFor("/home"))'), true);

    const team = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(team.includes('navigate(teamHash("/home"))'), true);
  });

  it("numbers onboarding steps 1 through 7 continuously and keeps numbers when done", () => {
    const page = read("ui/public/index.html");
    assert.equal(page.includes("onboarding-section-num"), false);

    const team = read("ui/client/app/13-providers-and-team-settings.js");
    assert.equal(team.includes('aria-hidden="true">${index + 1}</span>'), true);
    assert.equal(team.includes('<span class="step-done-mark" aria-label="Done">✓</span>'), true);

    const flow = read("ui/client/app/13b-happy-path.js");
    assert.equal(flow.includes("const HAPPY_PATH_STEP_START = 4;"), true);
    assert.equal(flow.includes("happyPathStepNum(0)"), true);
    assert.equal(flow.includes("happyPathStepNum(1)"), true);
    assert.equal(flow.includes("happyPathStepNum(2)"), true);
    assert.equal(flow.includes('happyPathStepNum(3, "hp-step-star")'), true);
    assert.equal(flow.includes("happyPathDoneMark("), true);
    assert.equal(flow.includes('"✓" : "1"'), false);
    assert.equal(flow.includes('"✓" : "2"'), false);
    assert.equal(flow.includes('"✓" : "3"'), false);
    assert.equal(flow.includes('"✓" : "4"'), false);
  });
});
