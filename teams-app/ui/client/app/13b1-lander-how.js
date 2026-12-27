// 13b1-lander-how.js — Renders the "How Teams work" lander building blocks.
// Members, apps, and workflows are data-driven from 13b0-lander-how-data.js,
// matching the "Run executions" renderer in 13b2-lander-executions.js.
function renderLanderHowSlots() {
  const { members, apps, workflows } = LANDER_HOW_DATA;
  const esc = (value) => escapeHtml(value);
  const plural = (count, singular, pluralForm) => (count === 1 ? singular : pluralForm);

  const memberTabHtml = (member, index) => {
    const active = index === 0;
    return `<button
      type="button"
      role="tab"
      class="lander-how-member${active ? " is-active" : ""}"
      id="lander-how-member-tab-${member.slug}"
      aria-selected="${active ? "true" : "false"}"
      aria-controls="lander-how-member-${member.slug}"
      tabindex="${active ? "0" : "-1"}"
      data-lander-member-tab="${member.slug}"
      data-lander-member-type="${member.type}"
    >
      <span class="lander-how-avatar is-${member.type}" aria-hidden="true">${esc(member.initials)}</span>
      <span class="lander-how-member-copy">
        <strong>${esc(member.name)}</strong>
        <span class="lander-how-member-role">${esc(member.role)}</span>
      </span>
    </button>`;
  };

  const tagList = (items, className) =>
    items.map((item) => `          <span>${esc(item)}</span>`).join("\n");

  const memberPaneHtml = (member, index) => {
    const active = index === 0;
    const hidden = active ? "" : "\n      hidden";
    const facts = member.facts
      .map(
        ([label, value]) => `        <div class="lander-how-resume-fact">
          <span>${esc(label)}</span>
          <strong>${esc(value)}</strong>
        </div>`,
      )
      .join("\n");
    const list = (items) => items.map((item) => `          <li>${esc(item)}</li>`).join("\n");
    return `<div
      class="lander-how-member-pane"
      id="lander-how-member-${member.slug}"
      role="tabpanel"
      aria-labelledby="lander-how-member-tab-${member.slug}"
      data-lander-member-panel="${member.slug}"${hidden}
    >
      <header class="lander-how-member-pane-head">
        <span class="lander-how-avatar is-${member.type} is-lg" aria-hidden="true">${esc(member.initials)}</span>
        <div class="lander-how-resume-heading">
          <strong>${esc(member.name)}</strong>
          <span class="lander-how-member-role">${esc(member.role)}</span>
        </div>
        <span class="lander-how-resume-status">Available</span>
      </header>
      <div class="lander-how-resume-facts" aria-label="Member details">
${facts}
      </div>
      <section class="lander-how-resume-section">
        <h5>Summary</h5>
        <p class="lander-how-member-bio">
          ${esc(member.summary)}
        </p>
      </section>
      <div class="lander-how-resume-cols is-details">
        <section class="lander-how-resume-section">
          <h5>Responsibilities</h5>
          <ul class="lander-how-resume-list">
${list(member.responsibilities)}
          </ul>
        </section>
        <section class="lander-how-resume-section">
          <h5>Guardrails</h5>
          <ul class="lander-how-resume-list is-guardrails">
${list(member.guardrails)}
          </ul>
        </section>
      </div>
      <div class="lander-how-resume-cols">
        <section class="lander-how-resume-section">
          <h5>Core skills</h5>
          <div class="lander-how-resume-tags">
${tagList(member.skills)}
          </div>
        </section>
        <section class="lander-how-resume-section">
          <h5>Apps</h5>
          <div class="lander-how-resume-tags is-apps">
${tagList(member.apps)}
          </div>
        </section>
      </div>
      <section class="lander-how-resume-section">
        <h5>Deliverables</h5>
        <div class="lander-how-resume-tags is-output">
${tagList(member.deliverables)}
        </div>
      </section>
      <section class="lander-how-resume-section">
        <h5>Typical requests</h5>
        <div class="lander-how-resume-tags is-requests">
${tagList(member.requests)}
        </div>
      </section>
    </div>`;
  };

  const appTabHtml = (app, index) => {
    const active = index === 0;
    return `<button
      type="button"
      role="tab"
      class="lander-how-app${active ? " is-active" : ""}"
      id="lander-how-app-tab-${app.slug}"
      aria-selected="${active ? "true" : "false"}"
      aria-controls="lander-how-app-${app.slug}"
      tabindex="${active ? "0" : "-1"}"
      data-lander-app-tab="${app.slug}"
    >
      <span class="lander-how-app-mark ${app.markClass}" aria-hidden="true">${esc(app.mark)}</span>
      <span class="lander-how-app-copy">
        <strong>${esc(app.name)}</strong>
        <span class="lander-how-app-role">${esc(app.category)}</span>
      </span>
    </button>`;
  };

  const APP_WORKFLOW_ICON =
    '<svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';

  const appPaneHtml = (app, index) => {
    const active = index === 0;
    const hidden = active ? "" : "\n      hidden";
    const capabilities = app.capabilities
      .map(
        (capability) => `              <li>
                <span class="lander-how-app-cap-dot" aria-hidden="true"></span>
                <span>${esc(capability)}</span>
              </li>`,
      )
      .join("\n");
    const members = app.members
      .map(
        ([initials, name]) => `              <span class="lander-how-app-member">
                <i aria-hidden="true">${esc(initials)}</i>
                <span>${esc(name)}</span>
              </span>`,
      )
      .join("\n");
    const workflows = app.workflows
      .map((workflow) => {
        const statusLabel = workflow.status === "active" ? "Active" : "Paused";
        return `              <li class="lander-how-app-workflow">
                <span class="lander-how-app-workflow-icon" aria-hidden="true">
                  ${APP_WORKFLOW_ICON}
                </span>
                <span class="lander-how-app-workflow-copy">
                  <strong>${esc(workflow.title)}</strong>
                  <span>${esc(workflow.meta)}</span>
                </span>
                <span class="lander-how-app-workflow-status is-${workflow.status}">${statusLabel}</span>
              </li>`;
      })
      .join("\n");
    return `<div
      class="lander-how-app-pane ${app.markClass}"
      id="lander-how-app-${app.slug}"
      role="tabpanel"
      aria-labelledby="lander-how-app-tab-${app.slug}"
      data-lander-app-panel="${app.slug}"${hidden}
    >
      <header class="lander-how-app-hero">
        <span class="lander-how-app-mark ${app.markClass} is-xl" aria-hidden="true">${esc(app.mark)}</span>
        <div class="lander-how-app-hero-copy">
          <span class="lander-how-app-category">${esc(app.category)}</span>
          <strong class="lander-how-app-title">${esc(app.name)}</strong>
          <p class="lander-how-app-desc">${esc(app.desc)}</p>
        </div>
        <span class="lander-how-app-status"><i aria-hidden="true"></i>Connected</span>
      </header>
      <div class="lander-how-app-facts">
        <span class="lander-how-app-fact"><strong>${app.capabilities.length}</strong> ${plural(app.capabilities.length, "capability", "capabilities")}</span>
        <span class="lander-how-app-fact"><strong>${app.members.length}</strong> ${plural(app.members.length, "member", "members")}</span>
        <span class="lander-how-app-fact"><strong>${app.workflows.length}</strong> ${plural(app.workflows.length, "workflow", "workflows")}</span>
      </div>
      <div class="lander-how-app-grid">
        <section class="lander-how-app-block">
          <div class="lander-how-app-block-head">
            <h5>Capabilities</h5>
            <span class="lander-how-app-block-count">${app.capabilities.length}</span>
          </div>
          <ul class="lander-how-app-caps">
${capabilities}
          </ul>
        </section>
        <section class="lander-how-app-block">
          <div class="lander-how-app-block-head">
            <h5>Assigned members</h5>
            <span class="lander-how-app-block-count">${app.members.length}</span>
          </div>
          <div class="lander-how-app-members">
${members}
          </div>
        </section>
      </div>
      <section class="lander-how-app-block is-workflows">
        <div class="lander-how-app-block-head">
          <h5>Workflows</h5>
          <span class="lander-how-app-block-count">${app.workflows.length}</span>
        </div>
        <ul class="lander-how-app-workflows">
${workflows}
        </ul>
      </section>
    </div>`;
  };

  const WF_TYPES = {
    "non-ai": "Non AI",
    hybrid: "AI Hybrid",
    "ai-only": "AI Only",
  };

  const WF_TAB_ICON =
    '<svg viewBox="0 0 24 24" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>';

  const WF_STEP_ICONS = {
    trigger:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polygon points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"/></svg>',
    action:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 16 16 12 12 8"/><line x1="8" y1="12" x2="16" y2="12"/></svg>',
    member:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>',
    approval:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><polyline points="9 12 11 14 15 10"/></svg>',
    schedule:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><polyline points="12 7 12 12 15 14"/></svg>',
    handoff:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v4a4 4 0 0 1-4 4H3"/></svg>',
    handoffAlt:
      '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="17 1 21 5 17 9"/><path d="M3 11V9a4 4 0 0 1 4-4h14"/><polyline points="7 23 3 19 7 15"/><path d="M21 13v2a4 4 0 0 1-4 4H3"/></svg>',
  };

  const wfTabHtml = (workflow, index) => {
    const active = index === 0;
    const statusLabel = workflow.status === "active" ? "Active" : "Paused";
    return `<button
      type="button"
      role="tab"
      class="lander-wf-tab${active ? " is-active" : ""}"
      id="lander-wf-tab-${workflow.slug}"
      aria-selected="${active ? "true" : "false"}"
      aria-controls="lander-wf-${workflow.slug}"
      tabindex="${active ? "0" : "-1"}"
      data-lander-wf-tab="${workflow.slug}"
      data-lander-wf-type="${workflow.type}"
    >
      <span class="lander-wf-tab-icon" aria-hidden="true">
        ${WF_TAB_ICON}
      </span>
      <span class="lander-wf-tab-copy">
        <strong>${esc(workflow.title)}</strong>
        <span>${esc(workflow.tabSub)}</span>
        <em class="lander-wf-tab-type is-${workflow.type}">${WF_TYPES[workflow.type]}</em>
      </span>
      <i class="lander-wf-tab-dot is-${workflow.status}" title="${statusLabel}" aria-label="${statusLabel}"></i>
    </button>`;
  };

  const wfPaneHtml = (workflow, index) => {
    const active = index === 0;
    const hidden = active ? "" : "\n      hidden";
    const statusLabel = workflow.status === "active" ? "Active" : "Paused";
    const facts = workflow.facts
      .map(([value, label]) => `<span class="lander-wf-fact"><strong>${esc(value)}</strong> ${esc(label)}</span>`)
      .join(" ");
    const steps = workflow.steps
      .map((step, stepIndex) => {
        const iconKey = step.kind === "handoff" && step.icon === "handoffAlt" ? "handoffAlt" : step.kind;
        const chips = step.chips
          .map((chip) =>
            chip.initials
              ? `<span class="lander-wf-chip ${chip.kind}"><i aria-hidden="true">${esc(chip.initials)}</i>${esc(chip.label)}</span>`
              : `<span class="lander-wf-chip ${chip.kind}">${esc(chip.label)}</span>`,
          )
          .join("");
        return `              <li class="lander-wf-step is-${step.kind}">
                <div class="lander-wf-step-top">
                  <span class="lander-wf-step-icon" aria-hidden="true">
                    ${WF_STEP_ICONS[iconKey] || WF_STEP_ICONS.action}
                  </span>
                  <span class="lander-wf-step-kind">${esc(step.kindLabel)}</span>
                  <span class="lander-wf-step-num" aria-hidden="true">${stepIndex + 1}</span>
                </div>
                <strong class="lander-wf-step-title">${esc(step.title)}</strong>
                <span class="lander-wf-step-desc">${esc(step.desc)}</span>
                <div class="lander-wf-step-foot">${chips}</div>
              </li>`;
      })
      .join("\n");
    const stats = workflow.stats
      .map(
        ([label, value]) => `              <div class="lander-wf-stat">
                <span>${esc(label)}</span>
                <strong>${esc(value)}</strong>
              </div>`,
      )
      .join("\n");
    const tags = (items) => items.map((item) => `                <span>${esc(item)}</span>`).join("\n");
    const guardrails = workflow.guardrails
      .map((item) => `                <li>${esc(item)}</li>`)
      .join("\n");
    const recent = workflow.recent
      .map(
        ([time, what, tone, status]) => `                <li>
                  <span class="lander-wf-recent-time">${esc(time)}</span>
                  <span class="lander-wf-recent-what">${esc(what)}</span>
                  <em class="lander-wf-recent-status is-${tone}">${esc(status)}</em>
                </li>`,
      )
      .join("\n");
    return `<div
      class="lander-wf-pane"
      id="lander-wf-${workflow.slug}"
      role="tabpanel"
      aria-labelledby="lander-wf-tab-${workflow.slug}"
      data-lander-wf-panel="${workflow.slug}"
      data-lander-wf-type="${workflow.type}"${hidden}
    >
      <header class="lander-wf-head">
        <div class="lander-wf-head-copy">
          <span class="lander-wf-kicker">${esc(workflow.kicker)}</span>
          <strong class="lander-wf-title">${esc(workflow.title)}</strong>
          <p class="lander-wf-desc">${esc(workflow.desc)}</p>
        </div>
        <div class="lander-wf-head-tags">
          <span class="lander-wf-type-badge is-${workflow.type}">${WF_TYPES[workflow.type]}</span>
          <span class="lander-wf-status is-${workflow.status}"><i aria-hidden="true"></i>${statusLabel}</span>
        </div>
      </header>
      <div class="lander-wf-facts">
        ${facts}
      </div>
      <ol class="lander-wf-steps" style="--wf-cols:${workflow.steps.length}">
${steps}
      </ol>
      <div class="lander-wf-stats" aria-label="Workflow run stats">
${stats}
      </div>
      <div class="lander-wf-cols">
        <section class="lander-wf-section">
          <h5>Inputs</h5>
          <div class="lander-wf-tags">
${tags(workflow.inputs)}
          </div>
        </section>
        <section class="lander-wf-section">
          <h5>Outputs</h5>
          <div class="lander-wf-tags is-output">
${tags(workflow.outputs)}
          </div>
        </section>
      </div>
      <div class="lander-wf-cols">
        <section class="lander-wf-section">
          <h5>Guardrails</h5>
          <ul class="lander-wf-guardrails">
${guardrails}
          </ul>
        </section>
        <section class="lander-wf-section">
          <h5>Recent runs</h5>
          <ul class="lander-wf-recent">
${recent}
          </ul>
        </section>
      </div>
    </div>`;
  };

  return {
    members: members.map(memberTabHtml).join("\n"),
    memberDetail: members.map(memberPaneHtml).join("\n"),
    apps: apps.map(appTabHtml).join("\n"),
    appDetail: apps.map(appPaneHtml).join("\n"),
    workflows: workflows.map(wfTabHtml).join("\n"),
    workflowDetail: workflows.map(wfPaneHtml).join("\n"),
  };
}

(() => {
  if (typeof document === "undefined") return;
  const root = document.querySelector(".lander-how");
  if (!root) return;
  const targets = {
    members: ".lander-how-members",
    memberDetail: ".lander-how-member-detail",
    apps: ".lander-how-app-list",
    appDetail: ".lander-how-app-detail",
    workflows: ".lander-wf-list",
    workflowDetail: ".lander-wf-detail",
  };
  const slots = renderLanderHowSlots();
  for (const [slot, selector] of Object.entries(targets)) {
    const container = root.querySelector(selector);
    if (container) container.innerHTML = slots[slot];
  }
})();
