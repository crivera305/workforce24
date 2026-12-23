import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("happy path: connect AI + App then run proactivity prompts", () => {
  it("opens onboarding with a lander that introduces building an AI workforce", () => {
    const page = read("ui/public/index.html");
    assert.match(page, /class="lander-panel lander-full" id="team-lander-panel"/);
    assert.match(page, /<div class="lander-inner">/);
    assert.match(page, /<h2 id="team-onboarding-title">Build your AI workforce<\/h2>/);
    assert.match(page, /class="lander-tagline">Create teams of AI employees that get real work done</);
    assert.match(page, /Give your employees responsibilities, connect the tools they need/i);
    assert.equal(page.includes('class="lander-pillars"'), false);
    assert.equal(page.includes("People have roles"), false);
    assert.equal(page.includes("Teams have apps"), false);
    assert.equal(page.includes("Work runs on workflows"), false);

    // How Teams work: four interactive building-block tabs inside one card.
    assert.match(page, /class="lander-how"/);
    assert.match(page, /<h3 class="lander-how-title">How Teams work<\/h3>/);
    assert.equal(page.includes("Four building blocks"), false);
    assert.equal(page.includes('class="lander-how-sub"'), false);
    assert.match(page, /class="lander-how-tabs" role="tablist" aria-label="Building blocks"/);
    assert.match(page, /class="lander-how-tab-title">Assign Members<\/span>/);
    assert.match(page, /class="lander-how-tab-title">Enable Access<\/span>/);
    assert.match(page, /class="lander-how-tab-title">Define Workflows<\/span>/);
    assert.match(page, /class="lander-how-tab-title">Run Executions<\/span>/);
    assert.match(page, /data-lander-how-tab="hire"/);
    assert.match(page, /data-lander-how-tab="apps"/);
    assert.match(page, /data-lander-how-tab="workflows"/);
    assert.match(page, /data-lander-how-tab="executions"/);
    assert.match(page, /data-lander-how-panel="hire"/);
    assert.match(page, /data-lander-how-panel="apps"/);
    assert.match(page, /data-lander-how-panel="workflows"/);
    assert.match(page, /data-lander-how-panel="executions"/);
    assert.match(page, /class="lander-step-num" aria-hidden="true">1</);
    assert.match(page, /class="lander-step-num" aria-hidden="true">4</);
    assert.match(page, /role, skills, responsibilities, and instructions/);
    assert.match(page, /class="lander-how-member/);
    assert.match(page, /aria-orientation="vertical"/);
    assert.match(page, /data-lander-member-tab="ss"/);
    assert.match(page, /data-lander-member-tab="se"/);
    assert.match(page, /data-lander-member-tab="ba"/);
    assert.match(page, /data-lander-member-tab="ae"/);
    assert.match(page, /data-lander-member-tab="pm"/);
    assert.match(page, /data-lander-member-tab="fa"/);
    assert.match(page, /data-lander-member-tab="rc"/);
    assert.match(page, /data-lander-member-panel="ae"/);
    assert.match(page, /data-lander-member-panel="pm"/);
    assert.match(page, /data-lander-member-panel="fa"/);
    assert.match(page, /data-lander-member-panel="rc"/);
    assert.equal((page.match(/data-lander-member-tab="/g) || []).length, 56);
    assert.equal((page.match(/data-lander-member-panel="/g) || []).length, 56);
    // Member type dropdown lets visitors choose a member by type.
    assert.match(page, /<select\s+class="lander-how-member-filter-select"\s+data-lander-member-type-filter\s+aria-label="Choose member by type"/);
    const memberTypeFilter = page.slice(
      page.indexOf('data-lander-member-type-filter'),
      page.indexOf("</select>", page.indexOf('data-lander-member-type-filter')),
    );
    assert.match(memberTypeFilter, /<option value="">All types · 56<\/option>/);
    for (const [slug, label] of [
      ["support", "Support"],
      ["engineering", "Engineering"],
      ["operations", "Operations"],
      ["sales", "Sales"],
      ["product", "Product"],
      ["finance", "Finance"],
      ["people", "People"],
    ]) {
      assert.match(memberTypeFilter, new RegExp(`<option value="${slug}">${label} · 8<\\/option>`));
    }
    assert.equal((page.match(/data-lander-member-type="/g) || []).length, 56);
    assert.match(page, /data-lander-member-tab="ss"\s+data-lander-member-type="support"/);
    assert.match(page, /data-lander-member-tab="se"\s+data-lander-member-type="engineering"/);
    assert.match(page, /data-lander-member-tab="ba"\s+data-lander-member-type="operations"/);
    assert.match(page, /data-lander-member-tab="ae"\s+data-lander-member-type="sales"/);
    assert.match(page, /data-lander-member-tab="pm"\s+data-lander-member-type="product"/);
    assert.match(page, /data-lander-member-tab="fa"\s+data-lander-member-type="finance"/);
    assert.match(page, /data-lander-member-tab="rc"\s+data-lander-member-type="people"/);
    assert.match(page, /data-lander-member-tab="cs"\s+data-lander-member-type="support"/);
    assert.match(page, /data-lander-member-tab="qa"\s+data-lander-member-type="engineering"/);
    assert.match(page, /data-lander-member-tab="pc"\s+data-lander-member-type="operations"/);
    assert.match(page, /data-lander-member-tab="sd"\s+data-lander-member-type="sales"/);
    assert.match(page, /data-lander-member-tab="pd"\s+data-lander-member-type="product"/);
    assert.match(page, /data-lander-member-tab="ap"\s+data-lander-member-type="finance"/);
    assert.match(page, /data-lander-member-tab="po"\s+data-lander-member-type="people"/);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="support"/g) || []).length, 8);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="engineering"/g) || []).length, 8);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="operations"/g) || []).length, 8);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="sales"/g) || []).length, 8);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="product"/g) || []).length, 8);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="finance"/g) || []).length, 8);
    assert.equal((page.match(/data-lander-member-tab="[^"]+"\s+data-lander-member-type="people"/g) || []).length, 8);
    assert.match(page, /data-lander-member-panel="ss"/);
    assert.match(page, /data-lander-member-panel="se"/);
    assert.match(page, /data-lander-member-panel="ba"/);
    assert.match(page, /class="lander-how-hire-side"/);
    assert.match(page, /class="lander-how-side-kicker">Member roster<\/span>/);
    assert.match(page, /class="lander-how-side-title">56 members<\/strong>/);
    assert.match(page, /class="lander-how-app-side"/);
    assert.match(page, /class="lander-how-side-kicker">App catalog<\/span>/);
    assert.match(page, /class="lander-how-side-title">8 apps<\/strong>/);
    assert.match(page, /class="lander-how-app-list"/);
    assert.match(page, /aria-label="Example apps"/);
    assert.match(page, /data-lander-app-tab="slack"/);
    assert.match(page, /data-lander-app-tab="hubspot"/);
    assert.match(page, /data-lander-app-tab="github"/);
    assert.match(page, /data-lander-app-panel="slack"/);
    assert.match(page, /data-lander-app-panel="hubspot"/);
    assert.match(page, /data-lander-app-panel="github"/);
    assert.match(page, /class="lander-how-app-detail"/);
    assert.match(page, /class="lander-how-app-mark is-slack"/);
    assert.match(page, /class="lander-how-app-pane\b/);
    assert.match(page, /class="lander-how-app-hero"/);
    assert.match(page, /class="lander-how-app-category">Messaging</);
    assert.match(page, /class="lander-how-app-title">Slack</);
    assert.match(page, /class="lander-how-app-status"/);
    assert.match(page, /class="lander-how-app-facts"/);
    assert.match(page, /class="lander-how-app-grid"/);
    assert.match(page, /class="lander-how-app-block"/);
    assert.match(page, /class="lander-how-app-caps"/);
    assert.match(page, /class="lander-how-app-members"/);
    assert.match(page, /class="lander-how-app-workflows"/);
    assert.match(page, /class="lander-how-app-workflow"/);
    assert.match(page, /class="lander-how-app-workflow-status is-active"/);
    assert.match(page, /class="lander-how-app-workflow-status is-paused"/);
    assert.match(page, /<h5>Workflows<\/h5>/);
    assert.match(page, /<strong>3<\/strong> workflows/);
    assert.equal(
      page.slice(page.indexOf('data-lander-how-panel="apps"'), page.indexOf('data-lander-how-panel="workflows"')).includes("lander-how-resume-"),
      false,
      "app detail should not reuse resume styling",
    );
    assert.match(page, /class="lander-how-resume-heading"/);
    assert.match(page, /class="lander-how-resume-status"/);
    assert.match(page, /class="lander-how-resume-section"/);
    assert.match(page, /class="lander-how-resume-tags/);
    // Every resume mixes in scannable facts, responsibilities, guardrails, and deliverables.
    const memberDetail = page.slice(
      page.indexOf('<div class="lander-how-member-detail">'),
      page.indexOf('data-lander-how-panel="apps"'),
    );
    assert.equal((memberDetail.match(/class="lander-how-resume-facts"/g) || []).length, 56);
    assert.equal((memberDetail.match(/class="lander-how-resume-cols is-details"/g) || []).length, 56);
    assert.equal((memberDetail.match(/class="lander-how-resume-list"/g) || []).length, 56);
    assert.equal((memberDetail.match(/class="lander-how-resume-list is-guardrails"/g) || []).length, 56);
    assert.equal((memberDetail.match(/class="lander-how-resume-tags is-output"/g) || []).length, 56);
    assert.equal((memberDetail.match(/class="lander-how-resume-tags is-requests"/g) || []).length, 56);
    assert.equal((memberDetail.match(/<h5>Responsibilities<\/h5>/g) || []).length, 56);
    assert.equal((memberDetail.match(/<h5>Guardrails<\/h5>/g) || []).length, 56);
    assert.equal((memberDetail.match(/<h5>Deliverables<\/h5>/g) || []).length, 56);
    assert.equal((memberDetail.match(/<h5>Typical requests<\/h5>/g) || []).length, 56);
    assert.equal((memberDetail.match(/<h5>Workflow<\/h5>/g) || []).length, 0);
    assert.match(page, /<li>Escalate refunds, legal threats, or outages to a human<\/li>/);
    assert.match(page, /<span>Default language<\/span>\s*<strong>English<\/strong>/);
    assert.match(page, /<span>Triage today’s support queue and draft replies<\/span>/);
    assert.match(page, /class="lander-how-app"/);
    assert.match(page, /class="lander-wf"/);
    assert.match(page, /class="lander-wf-side"/);
    assert.match(page, /class="lander-wf-list"/);
    assert.match(page, /role="tablist"\s+aria-label="Example workflows"/);
    assert.match(page, /<strong class="lander-wf-side-title">15 workflows<\/strong>/);
    assert.match(page, /13 active · 2 paused/);
    assert.match(page, /data-lander-wf-tab="new-support-request"/);
    assert.match(page, /data-lander-wf-tab="escalate-engineering"/);
    assert.match(page, /data-lander-wf-tab="monthly-support-report"/);
    assert.match(page, /data-lander-wf-panel="new-support-request"/);
    assert.match(page, /data-lander-wf-panel="monthly-support-report"/);
    assert.equal((page.match(/data-lander-wf-tab="/g) || []).length, 15);
    assert.equal((page.match(/data-lander-wf-panel="/g) || []).length, 15);
    assert.match(page, /class="lander-wf-status is-paused"/);
    assert.match(page, /class="lander-wf-step is-schedule"/);
    assert.match(page, /class="lander-wf-steps"/);
    assert.match(page, /class="lander-wf-step is-trigger"/);
    assert.match(page, /class="lander-wf-step is-member"/);
    assert.match(page, /class="lander-wf-step is-handoff"/);
    assert.match(page, /class="lander-wf-step is-approval"/);
    assert.match(page, /class="lander-wf-status is-active"/);
    assert.match(page, /class="lander-wf-facts"/);
    assert.match(page, /class="lander-wf-chip is-app"/);
    assert.match(page, /class="lander-wf-chip is-member"/);
    // Every workflow detail includes run stats, inputs/outputs, guardrails, and recent runs.
    const wfDetail = page.slice(
      page.indexOf('<div class="lander-wf-detail">'),
      page.indexOf('data-lander-how-panel="executions"'),
    );
    assert.equal((wfDetail.match(/class="lander-wf-stats"/g) || []).length, 15);
    assert.equal((wfDetail.match(/class="lander-wf-stats" aria-label="Workflow run stats"/g) || []).length, 15);
    assert.equal((wfDetail.match(/<h5>Inputs<\/h5>/g) || []).length, 15);
    assert.equal((wfDetail.match(/<h5>Outputs<\/h5>/g) || []).length, 15);
    assert.equal((wfDetail.match(/<h5>Guardrails<\/h5>/g) || []).length, 15);
    assert.equal((wfDetail.match(/<h5>Recent runs<\/h5>/g) || []).length, 15);
    assert.equal((wfDetail.match(/class="lander-wf-guardrails"/g) || []).length, 15);
    assert.equal((wfDetail.match(/class="lander-wf-recent"/g) || []).length, 15);
    assert.match(page, /<h5>Inputs<\/h5>\s*<div class="lander-wf-tags">/);
    assert.match(page, /<h5>Outputs<\/h5>\s*<div class="lander-wf-tags is-output">/);
    assert.match(page, /<span class="lander-wf-recent-time">2 min ago<\/span>/);
    assert.match(page, /<strong>Runs this week<\/strong>|Runs this week/);

    // Workflows highlight the three execution types: Non AI, AI Hybrid, AI Only.
    assert.match(page, /3 types · 13 active · 2 paused/);
    // Workflow type chooser lives in the side header and matches Assign Members.
    const wfHeader = page.slice(
      page.indexOf('<header class="lander-wf-side-head">'),
      page.indexOf("</header>", page.indexOf('<header class="lander-wf-side-head">')),
    );
    assert.match(wfHeader, /<label class="lander-how-member-filter lander-wf-type-filter">/);
    assert.match(wfHeader, /<select\s+class="lander-how-member-filter-select lander-wf-type-filter-select"\s+data-lander-wf-type-filter\s+aria-label="Choose workflow by type"/);
    const wfTypeFilter = wfHeader.slice(
      wfHeader.indexOf("data-lander-wf-type-filter"),
      wfHeader.indexOf("</select>"),
    );
    assert.match(wfTypeFilter, /<option value="">All types · 15<\/option>/);
    assert.match(wfTypeFilter, /<option value="non-ai">Non AI · 3<\/option>/);
    assert.match(wfTypeFilter, /<option value="hybrid">AI Hybrid · 10<\/option>/);
    assert.match(wfTypeFilter, /<option value="ai-only">AI Only · 2<\/option>/);
    assert.equal(page.includes('class="lander-wf-types"'), false);
    assert.match(page, /class="lander-wf-tab-type is-non-ai">Non AI</);
    assert.match(page, /class="lander-wf-tab-type is-hybrid">AI Hybrid</);
    assert.match(page, /class="lander-wf-tab-type is-ai-only">AI Only</);
    assert.match(page, /class="lander-wf-type-badge is-non-ai">Non AI</);
    assert.match(page, /class="lander-wf-type-badge is-hybrid">AI Hybrid</);
    assert.match(page, /class="lander-wf-type-badge is-ai-only">AI Only</);
    assert.equal((page.match(/data-lander-wf-type="non-ai"/g) || []).length, 6);
    assert.equal((page.match(/data-lander-wf-type="hybrid"/g) || []).length, 20);
    assert.equal((page.match(/data-lander-wf-type="ai-only"/g) || []).length, 4);
    assert.match(page, /class="lander-wf-step is-action"/);
    assert.match(page, /<span class="lander-wf-step-kind">AI<\/span>/);
    assert.equal(page.includes('<span class="lander-wf-step-kind">Member</span>'), false);
    // Every AI Hybrid workflow runs Trigger/Schedule → Action → AI → Approval.
    const hybridPanels = page.split('data-lander-wf-panel="').slice(1);
    const hybridKinds = hybridPanels
      .filter((chunk) => chunk.includes('data-lander-wf-type="hybrid"'))
      .map((chunk) =>
        [...chunk.slice(0, chunk.indexOf("</ol>")).matchAll(/class="lander-wf-step-kind">([^<]+)</g)].map((m) => m[1]),
      );
    assert.equal(hybridKinds.length, 10);
    for (const kinds of hybridKinds) {
      assert.deepEqual(kinds.slice(1, 3), ["Action", "AI"]);
      assert.equal(kinds[0] === "Trigger" || kinds[0] === "Schedule", true);
      assert.equal(kinds[kinds.length - 1], "Approval");
    }
    const slaPanel = page.slice(
      page.indexOf('data-lander-wf-panel="sla-breach-alert"'),
      page.indexOf('data-lander-wf-panel="vip-customer-triage"'),
    );
    assert.equal(slaPanel.includes("is-member"), false);
    assert.equal(slaPanel.includes("is-approval"), false);
    assert.match(slaPanel, /<strong>0<\/strong> AI calls/);
    const onboardingPanel = page.slice(
      page.indexOf('data-lander-wf-panel="onboarding-check-in"'),
      page.indexOf('data-lander-wf-panel="knowledge-base-refresh"'),
    );
    assert.equal(onboardingPanel.includes("is-approval"), false);
    assert.match(onboardingPanel, /class="lander-wf-type-badge is-ai-only">AI Only</);
    assert.match(page, /class="lander-exe"/);
    assert.match(page, /class="lander-exe-side"/);
    assert.match(page, /class="lander-exe-list"/);
    assert.match(page, /class="lander-exe-detail"/);
    assert.match(page, /role="tablist"\s+aria-label="Recent executions"/);
    assert.match(page, /24 executions today/);
    assert.match(page, /Support Specialist · logs &amp; analytics/);
    assert.equal(page.includes('data-lander-exe-tab="'), false);
    assert.equal(page.includes('data-lander-exe-panel="'), false);

    // Run executions call out the three trigger types via the same side-header dropdown.
    const exeHeader = page.slice(
      page.indexOf('<header class="lander-exe-side-head">'),
      page.indexOf("</header>", page.indexOf('<header class="lander-exe-side-head">')),
    );
    assert.match(exeHeader, /<label class="lander-how-member-filter lander-exe-type-filter">/);
    assert.match(exeHeader, /<select\s+class="lander-how-member-filter-select lander-exe-type-filter-select"\s+data-lander-exe-type-filter\s+aria-label="Choose execution by type"/);
    const exeTypeFilter = exeHeader.slice(
      exeHeader.indexOf("data-lander-exe-type-filter"),
      exeHeader.indexOf("</select>"),
    );
    assert.match(exeTypeFilter, /<option value="">All types · 24<\/option>/);
    assert.match(exeTypeFilter, /<option value="one-time">One time · 1<\/option>/);
    assert.match(exeTypeFilter, /<option value="scheduled">Scheduled · 5<\/option>/);
    assert.match(exeTypeFilter, /<option value="webhook">Webhook · 18<\/option>/);
    assert.equal(page.includes('class="lander-exe-types"'), false);

    // 24 executions in a day for a single member, rendered into the lander.
    const exeJs = read("ui/client/app/13b2-lander-executions.js");
    assert.equal((exeJs.match(/^      key: "/gm) || []).length, 24);
    assert.equal((exeJs.match(/status: "(?:done|waiting|running)"/g) || []).length, 24);
    assert.match(exeJs, /name: "Support Specialist"/);
    assert.match(exeJs, /const MEMBER = \{ name: "Support Specialist", initials: "SS" \};/);
    const exeTypes = [...exeJs.matchAll(/^      type: "([^"]+)",$/gm)].map((match) => match[1]);
    assert.equal(exeTypes.length, 24);
    assert.equal(exeTypes.filter((type) => type === "one-time").length, 1);
    assert.equal(exeTypes.filter((type) => type === "scheduled").length, 5);
    assert.equal(exeTypes.filter((type) => type === "webhook").length, 18);
    assert.match(exeJs, /"one-time": \{ label: "One time" \}/);
    assert.match(exeJs, /scheduled: \{ label: "Scheduled" \}/);
    assert.match(exeJs, /webhook: \{ label: "Webhook" \}/);
    assert.match(exeJs, /data-lander-exe-tab="\$\{run\.key\}"/);
    assert.match(exeJs, /data-lander-exe-type="\$\{run\.type\}"/);
    assert.match(exeJs, /data-lander-exe-panel="\$\{run\.key\}"/);
    assert.match(exeJs, /class="lander-exe-tab-type is-\$\{run\.type\}"/);
    assert.match(exeJs, /class="lander-exe-type-badge is-\$\{run\.type\}"/);
    assert.match(exeJs, /class="lander-exe-head-tags"/);
    assert.match(exeJs, /<dt>Trigger type<\/dt>/);
    assert.match(exeJs, /trigger: "One time · Support Specialist"/);
    assert.match(exeJs, /trigger: "Scheduled · Every 30 minutes"/);
    assert.match(exeJs, /trigger: "Webhook · HubSpot"/);
    assert.match(exeJs, /class="lander-exe-analytics" role="group" aria-label="Run analytics"/);
    assert.match(exeJs, /class="lander-exe-metric"/);
    assert.match(exeJs, /class="lander-exe-logs" aria-label="Run logs"/);
    assert.match(exeJs, /lander-exe-log is-\$\{entry\.type\}/);
    assert.match(exeJs, /class="lander-exe-details" aria-label="Run details"/);
    assert.match(exeJs, /lander-exe-status is-\$\{run\.status\}/);
    assert.match(exeJs, /l\("trigger", "done"/);
    assert.match(exeJs, /l\("member", "done"/);
    assert.match(exeJs, /l\("tool", "done"/);
    assert.match(exeJs, /l\("approval", "waiting"/);
    assert.match(exeJs, /status: "waiting"/);
    assert.match(exeJs, /status: "running"/);
    assert.equal(page.includes('class="lander-how-flow"'), false);

    // Interactive examples: three illustrative teams the user can switch between.
    assert.match(page, /class="lander-example"/);
    assert.match(page, /role="tablist" aria-label="Example teams"/);
    assert.match(page, /data-lander-example-tab="support"/);
    assert.match(page, /data-lander-example-tab="engineering"/);
    assert.match(page, /data-lander-example-tab="sales"/);
    assert.match(page, /Customer Support Team/);
    assert.match(page, /Engineering Team/);
    assert.match(page, /Sales Team/);
    assert.match(page, /data-lander-example-panel="support"/);
    assert.match(page, /data-lander-example-panel="engineering"/);
    assert.match(page, /data-lander-example-panel="sales"/);
    assert.match(page, /Illustrative examples, not preconfigured teams\./);
    assert.match(page, /data-lander-example-build="support"/);
    assert.match(page, /data-lander-example-build="engineering"/);
    assert.match(page, /data-lander-example-build="sales"/);
    assert.match(page, />Build a team like this<\/button>/);
    const examplesJs = read("ui/client/app/13c-lander-examples.js");
    assert.match(examplesJs, /data-lander-example-tab/);
    assert.match(examplesJs, /data-lander-example-build/);
    assert.match(examplesJs, /openMemberWizard\(\)/);
    assert.match(examplesJs, /data-lander-how-tab/);
    assert.match(examplesJs, /data-lander-how-panel/);
    assert.match(examplesJs, /data-lander-member-tab/);
    assert.match(examplesJs, /data-lander-member-panel/);
    assert.match(examplesJs, /data-lander-app-tab/);
    assert.match(examplesJs, /data-lander-app-panel/);
    assert.match(examplesJs, /wireTabs\(howRoot\?\.querySelector\("\.lander-how-apps"\), "data-lander-app-tab", "data-lander-app-panel"\)/);
    assert.match(examplesJs, /wireTabs\(howRoot\?\.querySelector\("\.lander-wf"\), "data-lander-wf-tab", "data-lander-wf-panel"\)/);
    assert.match(examplesJs, /wireTabs\(howRoot\?\.querySelector\("\.lander-exe"\), "data-lander-exe-tab", "data-lander-exe-panel"\)/);
    assert.match(examplesJs, /ArrowDown/);
    assert.match(examplesJs, /ArrowRight/);
    assert.match(examplesJs, /aria-selected/);
    assert.match(examplesJs, /data-lander-member-type-filter/);
    assert.match(examplesJs, /data-lander-wf-type-filter/);
    assert.match(examplesJs, /data-lander-exe-type-filter/);
    assert.match(examplesJs, /wireTypeFilter\(hireRoot, hireTabs, "data-lander-member-type-filter", "data-lander-member-type"\)/);
    assert.match(examplesJs, /wireTypeFilter\(wfRoot, wfTabs, "data-lander-wf-type-filter", "data-lander-wf-type"\)/);
    assert.match(examplesJs, /wireTypeFilter\(exeRoot, exeTabs, "data-lander-exe-type-filter", "data-lander-exe-type"\)/);
    assert.match(examplesJs, /applyTypeFilter/);
    assert.match(examplesJs, /select\.addEventListener\("change"/);
    assert.match(examplesJs, /tab\.hidden = Boolean\(type\)/);

    assert.match(page, /<h3 class="lander-future-title">Why it works<\/h3>/);
    assert.match(page, /<strong>Consistent execution\.<\/strong>/);
    assert.match(page, /<strong>Work doesn’t stop when you’re away\.<\/strong>/);
    assert.match(page, /<strong>You control how work gets done\.<\/strong>/);

    // The lander is its own full-width level above the onboarding card, not
    // nested inside it. The dark Get started card comes before the example
    // band so visitors can start building before reading every example.
    const landerPos = page.indexOf('id="team-lander-panel"');
    const onboardingPanelStart = page.indexOf('id="team-onboarding-panel"');
    const onboardingBodyPos = page.indexOf('id="team-onboarding-body"');
    const morePanelStart = page.indexOf('<section class="lander-panel lander-band" id="team-lander-more-panel"');
    assert.equal(landerPos > 0, true);
    assert.equal(landerPos < onboardingPanelStart, true);
    assert.equal(onboardingPanelStart < onboardingBodyPos, true);
    assert.equal(onboardingBodyPos < morePanelStart, true);
    assert.equal(page.slice(landerPos, onboardingPanelStart).includes("</section>"), true);
    const landerSlice = page.slice(landerPos, onboardingPanelStart);
    assert.equal(landerSlice.includes('class="lander-example"'), false);
    assert.equal(landerSlice.includes('class="lander-panel lander-band"'), false);
    const onboardingSlice = page.slice(onboardingPanelStart, morePanelStart);
    assert.equal(onboardingSlice.includes('class="lander-panel'), false);
    const morePanelSlice = page.slice(morePanelStart, page.indexOf('id="team-files-panel"'));
    assert.equal(morePanelSlice.includes('class="lander-example"'), true);
    assert.equal(morePanelSlice.includes('class="lander-future"'), true);
    assert.equal(morePanelSlice.includes('id="team-files-panel"'), false);

    const css = read("ui/client/styles/17-happy-path.css");
    assert.match(css, /\.lander-panel\s*\{/);
    assert.match(css, /\.lander-full\s*\{/);
    assert.match(css, /\.lander-band\s*\{/);
    assert.match(css, /\.lander-inner\s*\{/);
    assert.match(css, /\.lander-tagline\s*\{/);
    assert.equal(css.includes(".lander-pillars"), false);
    assert.match(css, /\.lander-how\s*\{/);
    assert.match(css, /\.lander-how-card\s*\{/);
    assert.match(css, /\.lander-how-tabs\s*\{/);
    assert.match(css, /\.lander-how-tab\s*\{/);
    assert.match(css, /\.lander-how-panel\s*\{/);
    assert.match(css, /\.lander-how-hire\s*\{[^}]*grid-template-columns: minmax\(0, 25fr\) minmax\(0, 75fr\);/);
    assert.match(css, /\.lander-how-hire,\s*\.lander-how-apps,\s*\.lander-wf,\s*\.lander-exe\s*\{[^}]*height: 35rem;/);
    assert.match(css, /\.lander-how-member\s*\{[^}]*justify-content: flex-start;/);
    assert.match(css, /\.lander-how-member-filter,\s*\.lander-how-app-filter\s*\{/);
    assert.match(css, /\.lander-how-app-filter-value\s*\{/);
    assert.match(page, /class="lander-how-app-filter-value"/);
    assert.match(css, /\.lander-how-member-filter-label\s*\{/);
    assert.match(css, /\.lander-how-member-filter-select\s*\{/);
    assert.match(css, /\.lander-how-resume-facts\s*\{/);
    assert.match(css, /\.lander-how-resume-fact\s*\{/);
    assert.match(css, /\.lander-how-resume-cols\.is-details\s*\{/);
    assert.match(css, /\.lander-how-resume-list\s*\{/);
    assert.match(css, /\.lander-how-resume-list\.is-guardrails li::before\s*\{/);
    assert.match(css, /\.lander-how-resume-tags\.is-output span\s*\{/);
    assert.match(css, /\.lander-how-resume-tags\.is-requests span\s*\{/);
    assert.match(css, /\.lander-how-member\[hidden\]\s*\{/);
    assert.match(css, /\.lander-how-app\s*\{[^}]*justify-content: flex-start;/);
    assert.match(css, /\.lander-how-hire-side,\s*\.lander-how-app-side\s*\{[^}]*max-height: 100%;/);
    assert.match(css, /\.lander-wf-detail\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.lander-exe-detail\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.lander-how-side-head\s*\{/);
    assert.match(css, /\.lander-how-members\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.lander-how-apps\s*\{[^}]*grid-template-columns: minmax\(0, 25fr\) minmax\(0, 75fr\);/);
    assert.match(css, /\.lander-how-app-list\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.lander-how-app-detail\s*\{/);
    assert.equal(css.includes(".lander-how-member.is-active::after"), false);
    assert.equal(css.includes(".lander-how-app.is-active::after"), false);
    assert.match(css, /\.lander-how-app-pane\s*\{/);
    assert.match(css, /\.lander-how-app\.is-active\s*\{/);
    assert.match(css, /\.lander-how-app-hero\s*\{/);
    assert.match(css, /\.lander-how-app-facts\s*\{/);
    assert.match(css, /\.lander-how-app-grid\s*\{/);
    assert.match(css, /\.lander-how-app-block\s*\{/);
    assert.match(css, /\.lander-how-app-caps\s*\{/);
    assert.match(css, /\.lander-how-app-members\s*\{/);
    assert.match(css, /\.lander-how-app-workflows\s*\{/);
    assert.match(css, /\.lander-how-app-workflow\s*\{/);
    assert.match(css, /\.lander-how-app-workflow-status\.is-active\s*\{/);
    assert.match(css, /\.lander-how-app-workflow-status\.is-paused\s*\{/);
    assert.equal(css.includes(".lander-how-app-flow"), false);
    assert.match(css, /\.lander-wf\s*\{[^}]*grid-template-columns: minmax\(0, 25fr\) minmax\(0, 75fr\);/);
    assert.match(css, /\.lander-wf-side\s*\{/);
    assert.match(css, /\.lander-wf-list\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.lander-wf-tab\s*\{/);
    assert.match(css, /\.lander-wf-tab\.is-active\s*\{/);
    assert.match(css, /\.lander-wf-steps\s*\{[^}]*grid-template-columns: repeat\(var\(--wf-cols, 4\), minmax\(0, 1fr\)\);/);
    assert.match(css, /\.lander-wf-step\s*\{/);
    assert.match(css, /\.lander-wf-step\.is-trigger\s*\{/);
    assert.match(css, /\.lander-wf-step\.is-schedule\s*\{/);
    assert.match(css, /\.lander-wf-step\.is-member\s*\{/);
    assert.match(css, /\.lander-wf-step\.is-handoff\s*\{/);
    assert.match(css, /\.lander-wf-step\.is-approval\s*\{/);
    assert.match(css, /\.lander-wf-step \+ \.lander-wf-step::before\s*\{/);
    assert.match(css, /\.lander-wf-step-icon\s*\{/);
    assert.match(css, /\.lander-wf-status\.is-paused\s*\{/);
    assert.match(css, /\.lander-wf-tab-dot\.is-paused\s*\{/);
    assert.match(page, /class="lander-how-member-filter lander-wf-type-filter"/);
    assert.match(page, /class="lander-how-member-filter-label">Workflow type</);
    assert.match(css, /\.lander-wf-tab-type\s*\{/);
    assert.match(css, /\.lander-wf-tab\[hidden\]\s*\{/);
    assert.match(css, /\.lander-wf-type-badge\s*\{/);
    assert.match(css, /\.lander-wf-type-badge\.is-non-ai\s*\{/);
    assert.match(css, /\.lander-wf-type-badge\.is-hybrid\s*\{/);
    assert.match(css, /\.lander-wf-type-badge\.is-ai-only\s*\{/);
    assert.match(css, /\.lander-wf-step\.is-action\s*\{/);
    assert.match(css, /\.lander-wf-stats\s*\{/);
    assert.match(css, /\.lander-wf-stat\s*\{/);
    assert.match(css, /\.lander-wf-cols\s*\{/);
    assert.match(css, /\.lander-wf-section h5\s*\{/);
    assert.match(css, /\.lander-wf-tags\s*\{/);
    assert.match(css, /\.lander-wf-tags\.is-output span\s*\{/);
    assert.match(css, /\.lander-wf-guardrails\s*\{/);
    assert.match(css, /\.lander-wf-recent\s*\{/);
    assert.match(css, /\.lander-wf-recent-status\.is-waiting\s*\{/);
    assert.match(css, /\.lander-exe\s*\{[^}]*grid-template-columns: minmax\(0, 25fr\) minmax\(0, 75fr\);/);
    assert.match(css, /\.lander-exe-side\s*\{/);
    assert.match(css, /\.lander-exe-list\s*\{[^}]*overflow-y: auto;/);
    assert.match(css, /\.lander-exe-tab\s*\{/);
    assert.match(css, /\.lander-exe-tab\.is-active\s*\{/);
    assert.match(css, /\.lander-exe-tab-icon\.is-running\s*\{/);
    assert.match(page, /class="lander-how-member-filter lander-exe-type-filter"/);
    assert.match(page, /class="lander-how-member-filter-label">Execution type</);
    assert.match(css, /\.lander-exe-tab-type\s*\{/);
    assert.match(css, /\.lander-exe-tab\[hidden\]\s*\{/);
    assert.match(css, /\.lander-exe-type-badge\s*\{/);
    assert.match(css, /\.lander-exe-type-badge\.is-one-time\s*\{/);
    assert.match(css, /\.lander-exe-type-badge\.is-scheduled\s*\{/);
    assert.match(css, /\.lander-exe-type-badge\.is-webhook\s*\{/);
    assert.match(css, /\.lander-exe-head-tags\s*\{/);
    assert.match(css, /\.lander-exe-analytics\s*\{/);
    assert.match(css, /\.lander-exe-metric\s*\{/);
    assert.match(css, /\.lander-exe-body\s*\{/);
    assert.match(css, /\.lander-exe-logs,\s*\.lander-exe-details\s*\{/);
    assert.match(css, /\.lander-exe-log\s*\{/);
    assert.match(css, /\.lander-exe-log\.is-trigger\s*\{/);
    assert.match(css, /\.lander-exe-log\.is-tool\s*\{/);
    assert.match(css, /\.lander-exe-log-state\.is-waiting\s*\{/);
    assert.match(css, /\.lander-exe-status\.is-waiting\s*\{/);
    assert.match(css, /\.lander-exe-status\.is-running\s*\{/);
    assert.match(css, /\.lander-exe-fact\s*\{/);
    assert.equal(css.includes(".lander-how-runs"), false);
    assert.equal(css.includes(".lander-how-flow"), false);
    assert.match(css, /\.lander-how-app-pane\.is-slack\s*\{/);
    assert.equal(
      css.slice(css.indexOf(".lander-how-app-detail {"), css.indexOf(".lander-wf {")).includes("Georgia"),
      false,
      "app detail should not use resume serif typography",
    );
    assert.match(css, /\.lander-example\s*\{/);
    assert.match(css, /\.lander-example-cta\s*\{/);
    assert.match(css, /\.lander-future-points\s*\{/);
  });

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
    assert.equal(picker.includes("function memberPromptPickerProactivityPanelHtml"), true);
    assert.equal(picker.includes("panel.innerHTML = memberPromptPickerProactivityPanelHtml();"), true);
    assert.equal(picker.includes("renderMemberProactivityResults();"), true);
    assert.equal(picker.includes("data-mw-prompt-type"), false);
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
    assert.equal(flow.includes("You’re all set"), false);
    assert.equal(flow.includes("Done — you ran a proactive prompt and saw it work."), false);
    assert.equal(flow.includes("Tailored to "), false);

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
    assert.equal(team.includes('onboarding: { panels: ["team-lander-panel", "team-onboarding-panel", "team-lander-more-panel"], title: "Onboarding", navId: "hs-nav-onboarding" }'), true);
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
