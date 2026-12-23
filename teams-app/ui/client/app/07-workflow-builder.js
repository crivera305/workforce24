// 07-workflow-builder.js — Workflow builder/studio: icons, markdown, step inspector, advanced canvas, execution snapshot. (source lines 2714-3964; concatenated in filename order into /app.js)
function workflowIconForType(type) {
  if (CORE_WORKFLOW_ICON[type]) return CORE_WORKFLOW_ICON[type];
  const prefix = String(type ?? "").split(".")[0];
  if (prefix === "ai") return { label: "AI", cls: "is-set", color: "" };
  const app = (catalogState.apps || []).find((a) => a.id === prefix);
  const overrideLabel = stepIconOverride(type);
  const label = overrideLabel || app?.ui?.mark || (prefix ? prefix.slice(0, 3).toUpperCase() : "?");
  const color = app?.ui?.step_color || app?.ui?.color || "";
  return { label, cls: "is-set", color };
}

function workflowIconStyleAttr(icon) {
  return icon?.color ? ` style="background:${escapeHtml(icon.color)}"` : "";
}

const STEPS_WITHOUT_APP = new Set(["set_value", "workflow.exit"]);
const STEP_PREFIX_TO_SKILL_ID = {
  ai: "ai-provider",
};
const REQUIREMENT_LABELS = {
  "ai-provider": "AI Provider",
};

function stepAppId(type) {
  const value = String(type ?? "");
  if (!value || STEPS_WITHOUT_APP.has(value)) return null;
  const prefix = value.split(".")[0];
  if (!prefix || prefix === value) return null;
  return STEP_PREFIX_TO_SKILL_ID[prefix] || prefix;
}

/**
 * Requirements a workflow needs, in first-use order, with the step numbers using them.
 * Derived from the draft steps so the header updates as steps are added or changed.
 */
function workflowApps(steps) {
  const byApp = new Map();
  (steps || []).forEach((step, index) => {
    const appId = stepAppId(step.type);
    if (!appId) return;
    const entry = byApp.get(appId) || { id: appId, steps: [] };
    entry.steps.push(index + 1);
    byApp.set(appId, entry);
  });
  return [...byApp.values()].map((entry) => {
    const skill =
      (catalogState.apps || []).find((a) => a.id === entry.id) ||
      (catalogState.skills || []).find((s) => s.id === entry.id);
    const firstType = (steps || []).find((s) => stepAppId(s.type) === entry.id)?.type;
    const icon = firstType
      ? workflowIconForType(firstType)
      : { label: entry.id.slice(0, 8).toUpperCase(), cls: "is-set" };
    return {
      id: entry.id,
      name: REQUIREMENT_LABELS[entry.id] || (skill ? skillDisplayName(skill) : entry.id),
      steps: entry.steps,
      label: icon.label,
      cls: icon.cls,
      color: icon.color || "",
    };
  });
}

function renderWorkflowApps(steps) {
  const el = document.getElementById("workflow-detail-apps");
  if (!el) return;
  const apps = workflowApps(steps);
  el.innerHTML = apps.length
    ? `<span class="meta">Requirements</span>${apps
        .map(
          (app) => `<span class="wf-app-chip" title="Used in step${
            app.steps.length === 1 ? "" : "s"
          } ${app.steps.join(", ")}">
            <span class="wf-node-icon ${escapeHtml(app.cls)}"${workflowIconStyleAttr(app)}>${escapeHtml(app.label)}</span>
            <span class="wf-app-chip-name">${escapeHtml(app.name)}</span>
            <span class="wf-app-chip-count">${app.steps.length}</span>
          </span>`,
        )
        .join("")}`
    : `<span class="meta">No requirements yet — steps run inside the workflow.</span>`;
}

function formatInlineMarkdown(escaped) {
  return escaped
    .replace(/`([^`\n]+)`/g, "<code>$1</code>")
    .replace(
      /!\[([^\]]*)\]\(((?:https?:\/\/|\/(?!\/))[^)\s]+)\)/g,
      (_whole, alt, src) => {
        if (/\.(?:mp4|webm|mov|m4v)(?:$|[?#&])/i.test(String(src || ""))) {
          return `<video src="${src}" class="md-video" controls playsinline preload="metadata" aria-label="${alt}"></video>`;
        }
        return `<img src="${src}" alt="${alt}" class="md-image" loading="lazy" />`;
      },
    )
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>")
    .replace(
      /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g,
      '<a href="$2" target="_blank" rel="noopener">$1</a>',
    );
}

function isMdTableRow(line) {
  const trimmed = String(line || "").trim();
  if (!trimmed.includes("|")) return false;
  // GFM pipe tables: "| a | b |" or "a | b"
  if (/^\|(.+)\|$/.test(trimmed)) return true;
  return /[^|\s].*\|.*[^|\s]/.test(trimmed);
}

function isMdTableSeparator(line) {
  const cells = splitMdTableCells(line);
  if (!cells.length) return false;
  return cells.every((cell) => /^:?-{1,}:?$/.test(cell.replace(/\s/g, "")));
}

function splitMdTableCells(line) {
  let inner = String(line || "").trim();
  if (inner.startsWith("|")) inner = inner.slice(1);
  if (inner.endsWith("|")) inner = inner.slice(0, -1);
  return inner.split("|").map((cell) => cell.trim());
}

function renderMdTable(rows) {
  if (!rows.length) return "";
  let header = null;
  let bodyStart = 0;
  if (rows.length >= 2 && isMdTableSeparator(rows[1])) {
    header = splitMdTableCells(rows[0]);
    bodyStart = 2;
  }
  const body = rows
    .slice(bodyStart)
    .filter((row) => !isMdTableSeparator(row))
    .map(splitMdTableCells);
  if (!header && !body.length) return "";

  const cellHtml = (cell, tag) =>
    `<${tag}>${formatInlineMarkdown(escapeHtml(cell))}</${tag}>`;

  let html = `<div class="md-table-wrap"><table class="md-table">`;
  if (header) {
    html += `<thead><tr>${header.map((c) => cellHtml(c, "th")).join("")}</tr></thead>`;
  }
  if (body.length) {
    html += "<tbody>";
    for (const row of body) {
      html += `<tr>${row.map((c) => cellHtml(c, "td")).join("")}</tr>`;
    }
    html += "</tbody>";
  }
  html += "</table></div>";
  return html;
}

function renderMarkdown(raw) {
  const text = String(raw ?? "").replace(/\r\n/g, "\n").trim();
  if (!text) return "";

  const codeBlocks = [];
  const placeholder = text.replace(/```([a-zA-Z0-9_-]*)\n([\s\S]*?)```/g, (_, lang, code) => {
    const idx = codeBlocks.length;
    codeBlocks.push(
      `<pre class="wf-md-code"${lang ? ` data-lang="${escapeHtml(lang)}"` : ""}><code>${escapeHtml(
        code.replace(/\n$/, ""),
      )}</code></pre>`,
    );
    return `\n@@CODEBLOCK_${idx}@@\n`;
  });

  const lines = placeholder.split("\n");
  const out = [];
  let listType = null; // "ul" | "ol"
  let para = [];

  const flushPara = () => {
    if (!para.length) return;
    out.push(`<p>${formatInlineMarkdown(escapeHtml(para.join(" ")))}</p>`);
    para = [];
  };
  const closeList = () => {
    if (!listType) return;
    out.push(`</${listType}>`);
    listType = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const codeMatch = trimmed.match(/^@@CODEBLOCK_(\d+)@@$/);
    if (codeMatch) {
      flushPara();
      closeList();
      out.push(codeBlocks[Number(codeMatch[1])]);
      continue;
    }
    if (!trimmed) {
      flushPara();
      closeList();
      continue;
    }

    // GFM tables: keep pipe rows as a block instead of collapsing them into one paragraph.
    if (isMdTableRow(trimmed)) {
      const tableRows = [trimmed];
      let j = i + 1;
      while (j < lines.length && isMdTableRow(lines[j].trim())) {
        tableRows.push(lines[j].trim());
        j += 1;
      }
      const hasSep = tableRows.length >= 2 && isMdTableSeparator(tableRows[1]);
      if (hasSep || tableRows.length >= 2) {
        flushPara();
        closeList();
        out.push(renderMdTable(tableRows));
        i = j - 1;
        continue;
      }
    }

    const heading = trimmed.match(/^(#{1,4})\s+(.+)$/);
    if (heading) {
      flushPara();
      closeList();
      const level = Math.min(4, heading[1].length) + 1;
      out.push(`<h${level}>${formatInlineMarkdown(escapeHtml(heading[2]))}</h${level}>`);
      continue;
    }
    const ul = trimmed.match(/^[-*]\s+(.+)$/);
    if (ul) {
      flushPara();
      if (listType !== "ul") {
        closeList();
        out.push("<ul>");
        listType = "ul";
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ul[1]))}</li>`);
      continue;
    }
    const ol = trimmed.match(/^\d+\.\s+(.+)$/);
    if (ol) {
      flushPara();
      if (listType !== "ol") {
        closeList();
        out.push("<ol>");
        listType = "ol";
      }
      out.push(`<li>${formatInlineMarkdown(escapeHtml(ol[1]))}</li>`);
      continue;
    }
    if (/^---+$/.test(trimmed)) {
      flushPara();
      closeList();
      out.push("<hr />");
      continue;
    }
    closeList();
    para.push(trimmed);
  }
  flushPara();
  closeList();
  return out.join("\n");
}

function formatStepTokens(count) {
  const n = Number(count || 0);
  if (!Number.isFinite(n) || n <= 0) return "0 tok";
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(2)}M tok`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}k tok`;
  return `${Math.round(n)} tok`;
}

function formatStepCost(analytics) {
  if (!analytics || analytics.cost_usd == null || !Number.isFinite(analytics.cost_usd)) {
    return "cost n/a";
  }
  const prefix = analytics.cost_source === "estimated" ? "~" : "";
  const usd = analytics.cost_usd;
  if (usd > 0 && usd < 0.0001) return `${prefix}<$0.0001`;
  return `${prefix}$${usd.toFixed(4)}`;
}

function renderStepAnalyticsSummary(analytics) {
  if (!analytics) return "";
  const total = analytics.usage?.total_tokens ?? 0;
  return `<span class="wf-analytics-pill" title="Tokens and cost for this AI step">${escapeHtml(
    formatStepTokens(total),
  )} · ${escapeHtml(formatStepCost(analytics))}</span>`;
}

function renderStepAnalyticsTab(analytics, durationMs) {
  if (!analytics) {
    return `<p class="meta">No AI analytics recorded for this step.</p>`;
  }
  const u = analytics.usage || {};
  const rows = [
    ["Provider", analytics.provider || "—"],
    ["Model", analytics.model || "—"],
    ["Total tokens", (u.total_tokens || 0).toLocaleString("en-US")],
    ["Input tokens", (u.input_tokens || 0).toLocaleString("en-US")],
    ["Output tokens", (u.output_tokens || 0).toLocaleString("en-US")],
    ["Cache read", (u.cache_read_tokens || 0).toLocaleString("en-US")],
    ["Cache write", (u.cache_write_tokens || 0).toLocaleString("en-US")],
    ["Reasoning", (u.reasoning_tokens || 0).toLocaleString("en-US")],
    [
      "Cost",
      `${formatStepCost(analytics)}${
        analytics.cost_source && analytics.cost_source !== "unavailable"
          ? ` (${analytics.cost_source})`
          : ""
      }`,
    ],
    ["Duration", `${durationMs ?? analytics.duration_ms ?? 0}ms`],
  ];
  return `<section class="wf-inspector-section">
    <dl class="wf-analytics-grid">
      ${rows
        .map(
          ([label, value]) =>
            `<div class="wf-analytics-row"><dt>${escapeHtml(label)}</dt><dd>${escapeHtml(String(value))}</dd></div>`,
        )
        .join("")}
    </dl>
  </section>`;
}

function renderStepInspectorPanel(step) {
  if (!step?.id || !isStepInspectorOpen(step.id)) return "";
  const isRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const test = workflowStepTestResults[step.id];
  const analytics = test?.analytics || test?.output?.analytics || null;
  const isAiStep = step.type === "ai.run" || Boolean(analytics);
  const logs = Array.isArray(test?.logs) ? test.logs : [];
  const tickets = Array.isArray(test?.output?.tickets) ? test.output.tickets : [];
  const linked = tickets.filter((t) => t && t.url);
  const ticketLinks = linked.length
    ? `<ul class="wf-ticket-links">${linked
        .map(
          (t) =>
            `<li><a href="${escapeHtml(t.url)}" target="_blank" rel="noopener">#${escapeHtml(String(t.id))}</a> ${escapeHtml(t.subject || "(no subject)")} <span class="meta">${escapeHtml(t.stage || "")}</span></li>`,
        )
        .join("")}</ul>`
    : "";
  const outputText = test?.output?.reply || test?.output?.text || "";
  const statusBadge = isRunning
    ? `<span class="wf-badge is-running"><span class="wf-spinner" aria-hidden="true"></span> Running…</span>`
    : test
      ? `<span class="wf-badge ${test.ok ? "is-ok" : "is-err"}">${test.ok ? "Passed" : "Failed"} · ${test.duration_ms}ms</span>`
      : "";
  const inspectorTab = getStepInspectorTab(step.id);

  return `<aside class="wf-inspector" data-wf-inspector-for="${escapeHtml(step.id)}" aria-label="Step logs and output">
    <header class="wf-inspector-head">
      <div>
        <strong>${escapeHtml(step.name || step.id)}</strong>
        <div class="meta">${escapeHtml(step.type)}</div>
      </div>
      <div class="wf-inspector-actions">
        ${analytics ? renderStepAnalyticsSummary(analytics) : ""}
        ${statusBadge}
        <button type="button" class="wf-icon-btn" title="Close panel" data-close-wf-inspector="${escapeHtml(step.id)}">✕</button>
      </div>
    </header>
    ${
      !isRunning && (workflowStepRunHistory[step.id] || []).length
        ? `<div class="wf-inspector-run-bar">${renderStepRunHistorySelect(step.id)}</div>`
        : ""
    }
    <div class="wf-inspector-tabs" role="tablist">
      <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "logs" ? " is-active" : ""}" data-wf-inspector-tab="logs" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "logs" ? "true" : "false"}">Logs (${logs.length})</button>
      <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "preview" ? " is-active" : ""}" data-wf-inspector-tab="preview" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "preview" ? "true" : "false"}">Preview</button>
      <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "raw" ? " is-active" : ""}" data-wf-inspector-tab="raw" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "raw" ? "true" : "false"}">Raw</button>
      ${
        isAiStep
          ? `<button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "analytics" ? " is-active" : ""}" data-wf-inspector-tab="analytics" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "analytics" ? "true" : "false"}">Analytics</button>`
          : ""
      }
    </div>
    <div class="wf-inspector-body">
      ${
        isRunning
          ? `<div class="wf-inspector-loading"><span class="wf-spinner" aria-hidden="true"></span> Running step… logs and output will appear here when complete.</div>`
          : test
            ? inspectorTab === "logs"
              ? `
                ${test.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
                <section class="wf-inspector-section">
                  <pre>${escapeHtml(
                    logs.length
                      ? logs
                          .map(
                            (entry) =>
                              `[+${entry.elapsed_ms}ms] ${entry.level === "error" ? "ERROR " : ""}${entry.message}`,
                          )
                          .join("\n")
                      : "No logs recorded.",
                  )}</pre>
                </section>
              `
              : inspectorTab === "analytics"
                ? renderStepAnalyticsTab(analytics, test.duration_ms)
                : renderStepOutputTab(test, {
                    outputText,
                    ticketLinks,
                    view: inspectorTab === "raw" ? "raw" : "preview",
                  })
            : `<p class="meta">Click "Test this step" to see ${
                inspectorTab === "logs"
                  ? "logs"
                  : inspectorTab === "analytics"
                    ? "analytics"
                    : inspectorTab === "raw"
                      ? "raw JSON"
                      : "a preview"
              }.</p>`
      }
    </div>
  </aside>`;
}

function renderStepOutputTab(test, { outputText = "", ticketLinks = "", view = "preview" } = {}) {
  const rawJson = JSON.stringify(test?.output ?? null, null, 2);
  if (view === "raw") {
    return `
      ${test?.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
      <section class="wf-inspector-section">
        <pre class="wf-inspector-raw-pre">${escapeHtml(rawJson)}</pre>
      </section>`;
  }
  return `
    ${test?.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
    ${ticketLinks}
    ${
      outputText
        ? `<section class="wf-inspector-section">
            <div class="wf-inspector-markdown">${renderMarkdown(outputText)}</div>
          </section>`
        : `<p class="meta">No previewable text in this output. Switch to Raw to inspect the full JSON.</p>
           <section class="wf-inspector-section">
             <pre class="wf-inspector-raw-pre">${escapeHtml(rawJson)}</pre>
           </section>`
    }`;
}

function renderWorkflowResult(test) {
  if (!test) return "";
  const cls = test.ok ? "ok" : "err";
  const analytics = test.analytics || test.output?.analytics || null;
  return `<div class="wf-result ${cls}">
    <div class="wf-result-head">
      <span>${test.ok ? "Passed" : "Failed"} · ${test.duration_ms}ms ${analytics ? renderStepAnalyticsSummary(analytics) : ""}</span>
      <button type="button" class="wf-link-btn" data-open-wf-inspector="${escapeHtml(test.step_id)}" data-wf-inspector-tab="preview">View preview →</button>
    </div>
    ${test.error ? `<div>${escapeHtml(test.error)}</div>` : ""}
  </div>`;
}

function stepTypeMeta(type) {
  return workflowStepTypes.find((t) => t.type === type) || {
    type,
    label: type,
    description: "",
    fields: [],
  };
}

/** Step types sorted alphabetically by their displayed label for Action dropdowns. */
function sortedWorkflowStepTypes() {
  return [...workflowStepTypes].sort((a, b) =>
    String(a.label || a.type || "").localeCompare(String(b.label || b.type || ""), undefined, {
      sensitivity: "base",
    }),
  );
}

function workflowStepTypeOptionsHtml(selectedType = "") {
  return sortedWorkflowStepTypes()
    .map(
      (t) =>
        `<option value="${escapeHtml(t.type)}"${t.type === selectedType ? " selected" : ""}>${escapeHtml(t.label)}</option>`,
    )
    .join("");
}

function newStepId(steps) {
  let n = (steps?.length || 0) + 1;
  const used = new Set((steps || []).map((s) => s.id));
  while (used.has(`step-${n}`)) n += 1;
  return `step-${n}`;
}

function syncWorkflowViewToggle() {
  const studioBtn = document.getElementById("wf-view-studio");
  const advancedBtn = document.getElementById("wf-view-advanced");
  const isAdvanced = workflowViewMode === "advanced";
  if (studioBtn) {
    studioBtn.classList.toggle("is-active", !isAdvanced);
    studioBtn.setAttribute("aria-pressed", (!isAdvanced).toString());
  }
  if (advancedBtn) {
    advancedBtn.classList.toggle("is-active", isAdvanced);
    advancedBtn.setAttribute("aria-pressed", isAdvanced.toString());
  }
  document.getElementById("workflow-view")?.classList.toggle("is-advanced-mode", isAdvanced);
}

function setWorkflowViewMode(mode, { persist = true } = {}) {
  workflowViewMode = mode === "advanced" ? "advanced" : "studio";
  if (persist) {
    try {
      localStorage.setItem("wf-view-mode", workflowViewMode);
    } catch {
      /* ignore */
    }
  }
  syncWorkflowViewToggle();
  renderWorkflowBuilder();
}

/** Keep Studio chrome inputs and Advanced trigger-card mirrors in sync. */
function syncAdvancedChromeMirrors() {
  const nameMain = document.getElementById("workflow-edit-name");
  const descMain = document.getElementById("workflow-edit-description");
  const membersMain = document.getElementById("workflow-edit-members");
  const nameAdv = document.getElementById("workflow-edit-name-adv");
  const descAdv = document.getElementById("workflow-edit-description-adv");
  const membersAdv = document.getElementById("workflow-edit-members-adv");
  if (nameAdv && nameMain && document.activeElement !== nameAdv) nameAdv.value = nameMain.value;
  if (descAdv && descMain && document.activeElement !== descAdv) descAdv.value = descMain.value;
  if (membersAdv && membersMain && document.activeElement !== membersAdv) {
    membersAdv.innerHTML = membersMain.innerHTML;
    membersAdv.value = membersMain.value;
  }
  const rowsMain = document.getElementById("wf-run-input-rows");
  const rowsAdv = document.getElementById("wf-run-input-rows-adv");
  if (rowsAdv && rowsMain && document.activeElement?.closest?.("#wf-run-input-rows-adv") !== rowsAdv) {
    rowsAdv.innerHTML = rowsMain.innerHTML;
  }
}

function syncChromeFromAdvancedMirrors() {
  const nameMain = document.getElementById("workflow-edit-name");
  const descMain = document.getElementById("workflow-edit-description");
  const membersMain = document.getElementById("workflow-edit-members");
  const nameAdv = document.getElementById("workflow-edit-name-adv");
  const descAdv = document.getElementById("workflow-edit-description-adv");
  const membersAdv = document.getElementById("workflow-edit-members-adv");
  if (nameAdv && nameMain) nameMain.value = nameAdv.value;
  if (descAdv && descMain) descMain.value = descAdv.value;
  if (membersAdv && membersMain) membersMain.value = membersAdv.value;
  const rowsMain = document.getElementById("wf-run-input-rows");
  const rowsAdv = document.getElementById("wf-run-input-rows-adv");
  if (rowsAdv && rowsMain) rowsMain.innerHTML = rowsAdv.innerHTML;
}

function syncWorkflowBuilderChrome(wf, steps) {
  const nameInput = document.getElementById("workflow-edit-name");
  const descInput = document.getElementById("workflow-edit-description");
  const membersSelect = document.getElementById("workflow-edit-members");
  const titleEl = document.getElementById("workflow-detail-name");
  const ledeEl = document.getElementById("workflow-detail-description");
  if (nameInput && document.activeElement !== nameInput) nameInput.value = wf.name || "";
  if (descInput && document.activeElement !== descInput) descInput.value = wf.description || "";
  if (membersSelect && document.activeElement !== membersSelect) {
    const selected = Array.isArray(wf.members) && wf.members[0] ? String(wf.members[0]) : "";
    const options = [
      `<option value="">Select a member…</option>`,
      ...(state.members || []).map(
        (m) =>
          `<option value="${escapeHtml(m.id)}" ${m.id === selected ? "selected" : ""}>${escapeHtml(m.name || m.id)}</option>`,
      ),
    ];
    if (selected && !(state.members || []).some((m) => m.id === selected)) {
      options.push(
        `<option value="${escapeHtml(selected)}" selected>${escapeHtml(selected)} (missing)</option>`,
      );
    }
    membersSelect.innerHTML = options.join("");
  }
  if (titleEl) titleEl.textContent = wf.name || wf.id;
  if (ledeEl) ledeEl.textContent = wf.description || "";
  const idEl = document.getElementById("workflow-detail-id");
  const idCopyBtn = document.getElementById("workflow-detail-id-copy");
  if (idEl) idEl.textContent = wf.id || "";
  if (idCopyBtn) {
    idCopyBtn.dataset.copyText = wf.id || "";
    idCopyBtn.dataset.copyLabel = "Workflow ID";
    idCopyBtn.disabled = !wf.id;
  }
  const runsEl = document.getElementById("workflow-detail-runs");
  if (runsEl) {
    const fromState = (state.workflows || []).find((w) => w.id === activeWorkflowId);
    const runs = Number(wf.execution_count ?? fromState?.execution_count) || 0;
    runsEl.textContent = `${runs} ${runs === 1 ? "run" : "runs"}`;
  }
  renderWorkflowApps(steps);
  populateRunInputRowsForWorkflow(wf);
  const whBox = document.getElementById("wf-webhook-box");
  const whUrlEl = document.getElementById("wf-webhook-url");
  if (whBox && whUrlEl) {
    const isCatalog = activeWorkflowScope === "catalog";
    const ownerEmp = (wf.members || [])[0] || activeMemberId || "";
    whBox.classList.toggle("hidden", isCatalog || !ownerEmp);
    if (!isCatalog && ownerEmp) {
      const baseWebhookUrl = `${location.origin}/api/webhooks/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(ownerEmp)}/workflows/${encodeURIComponent(wf.id)}`;
      whUrlEl.textContent = baseWebhookUrl;
      syncWorkflowWebhookSections(document.getElementById("wf-webhook-integrations"), {
        workflow: wf,
        steps,
        teamId: activeTeamId,
      });
    }
  }
}

function scrollAdvancedStepIntoView(stepId) {
  if (!stepId || stepId === "__trigger__") return;
  requestAnimationFrame(() => {
    const el = document.querySelector(`[data-adv-step-id="${CSS.escape(String(stepId))}"]`);
    el?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  });
}

function renderAdvancedTriggerModalBody(wf) {
  const membersOptions = [
    `<option value="">Select a member…</option>`,
    ...(state.members || []).map((m) => {
      const selectedMember =
        Array.isArray(wf.members) && wf.members[0] ? String(wf.members[0]) : "";
      return `<option value="${escapeHtml(m.id)}" ${
        m.id === selectedMember ? "selected" : ""
      }>${escapeHtml(m.name || m.id)}</option>`;
    }),
  ].join("");
  const ownerEmp = (wf.members || [])[0] || activeMemberId || "";
  const showWebhook = activeWorkflowScope !== "catalog" && ownerEmp;
  const webhookUrl = showWebhook
    ? `${location.origin}/api/webhooks/team/${encodeURIComponent(activeTeamId)}/members/${encodeURIComponent(ownerEmp)}/workflows/${encodeURIComponent(wf.id)}`
    : "";

  return `
    <label>Name<input id="workflow-edit-name-adv" data-wf-adv-chrome="name" placeholder="HubSpot: Create Ticket" value="${escapeHtml(wf.name || "")}" /></label>
    <label>Description<input id="workflow-edit-description-adv" data-wf-adv-chrome="description" value="${escapeHtml(wf.description || "")}" /></label>
    <label>Default member
      <select id="workflow-edit-members-adv" data-wf-adv-chrome="members" aria-label="Default member for AI steps">${membersOptions}</select>
    </label>
    <div class="wf-adv-run-inputs">
      <div class="wf-field-head">
        <span class="wf-field-label">Run inputs <span class="meta">{{input.*}}</span></span>
        <button type="button" class="ghost wf-add-input-btn" id="wf-add-input-row-adv">+ Add input</button>
      </div>
      <div id="wf-run-input-rows-adv" class="wf-run-input-rows">${document.getElementById("wf-run-input-rows")?.innerHTML || ""}</div>
    </div>
    ${
      showWebhook
        ? `<details class="wf-adv-webhook">
            <summary>Webhook</summary>
            <code class="wf-webhook-url">${escapeHtml(webhookUrl)}</code>
          </details>`
        : ""
    }`;
}

function renderAdvancedStepDetailsBody(step, index, steps) {
  const meta = stepTypeMeta(step.type);
  const test = workflowStepTestResults[step.id];
  const stepRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const fields =
    (meta.fields || [])
      .map((field) => renderStepField(step, field, steps.slice(0, index)))
      .join("") + renderOrphanStepFields(step, meta);

  return `
    <p class="wf-desc">${escapeHtml(meta.description || "")}</p>
    <label>Step name
      <input data-step-name="${escapeHtml(step.id)}" value="${escapeHtml(step.name || "")}" />
    </label>
    <label>Action
      <select data-step-type="${escapeHtml(step.id)}">
        ${workflowStepTypeOptionsHtml(step.type)}
      </select>
    </label>
    <div class="wf-field-grid">${fields}</div>
    <div class="wf-step-prev">
      <div class="wf-field-head">
        <span class="wf-field-label">Sample previous output <span class="meta">(optional)</span></span>
        <button type="button" class="ghost wf-add-input-btn" data-add-step-prev="${escapeHtml(step.id)}">+ Add field</button>
      </div>
      <div class="wf-run-input-rows" data-step-prev-rows="${escapeHtml(step.id)}">${renderStepPrevRowsHtml(step.id)}</div>
    </div>
    ${
      !stepRunning && (workflowStepRunHistory[step.id] || []).length
        ? `<div class="wf-step-run-bar">${renderStepRunHistorySelect(step.id)}</div>`
        : ""
    }
    ${renderWorkflowResult(test)}
    <div class="wf-node-foot">
      <button type="button" class="primary" data-test-step="${escapeHtml(step.id)}" ${
        stepRunning || isWorkflowRunInFlight() ? "disabled" : ""
      }>${
        isWorkflowRunInFlight()
          ? `<span class="wf-spinner" aria-hidden="true"></span> Running…`
          : testingWorkflowStepIds.has(step.id)
            ? `<span class="wf-spinner" aria-hidden="true"></span> Testing…`
            : "Test this step"
      }</button>
    </div>`;
}

function renderAdvancedStepOutputBody(step) {
  const isRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const test = workflowStepTestResults[step.id];
  const analytics = test?.analytics || test?.output?.analytics || null;
  const isAiStep = step.type === "ai.run" || Boolean(analytics);
  const logs = Array.isArray(test?.logs) ? test.logs : [];
  const tickets = Array.isArray(test?.output?.tickets) ? test.output.tickets : [];
  const linked = tickets.filter((t) => t && t.url);
  const ticketLinks = linked.length
    ? `<ul class="wf-ticket-links">${linked
        .map(
          (t) =>
            `<li><a href="${escapeHtml(t.url)}" target="_blank" rel="noopener">#${escapeHtml(String(t.id))}</a> ${escapeHtml(t.subject || "(no subject)")} <span class="meta">${escapeHtml(t.stage || "")}</span></li>`,
        )
        .join("")}</ul>`
    : "";
  const outputText = test?.output?.reply || test?.output?.text || "";
  const inspectorTab = getStepInspectorTab(step.id);
  const statusBadge = isRunning
    ? `<span class="wf-badge is-running"><span class="wf-spinner" aria-hidden="true"></span> Running…</span>`
    : test
      ? `<span class="wf-badge ${test.ok ? "is-ok" : "is-err"}">${test.ok ? "Passed" : "Failed"} · ${test.duration_ms}ms</span>`
      : `<span class="meta">No run yet</span>`;

  return `
    <div class="wf-adv-output" data-wf-inspector-for="${escapeHtml(step.id)}">
      <div class="wf-adv-output-status">
        ${statusBadge}
        ${analytics ? renderStepAnalyticsSummary(analytics) : ""}
        ${
          !isRunning && (workflowStepRunHistory[step.id] || []).length
            ? renderStepRunHistorySelect(step.id)
            : ""
        }
      </div>
      <div class="wf-inspector-tabs" role="tablist" aria-label="Output views">
        <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "logs" ? " is-active" : ""}" data-wf-inspector-tab="logs" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "logs" ? "true" : "false"}">Logs (${logs.length})</button>
        <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "preview" ? " is-active" : ""}" data-wf-inspector-tab="preview" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "preview" ? "true" : "false"}">Preview</button>
        <button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "raw" ? " is-active" : ""}" data-wf-inspector-tab="raw" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "raw" ? "true" : "false"}">Raw</button>
        ${
          isAiStep
            ? `<button type="button" role="tab" class="wf-inspector-tab${inspectorTab === "analytics" ? " is-active" : ""}" data-wf-inspector-tab="analytics" data-wf-inspector-step="${escapeHtml(step.id)}" aria-selected="${inspectorTab === "analytics" ? "true" : "false"}">Analytics</button>`
            : ""
        }
      </div>
      <div class="wf-inspector-body">
        ${
          isRunning
            ? `<div class="wf-inspector-loading"><span class="wf-spinner" aria-hidden="true"></span> Running step… logs and output will appear here when complete.</div>`
            : test
              ? inspectorTab === "logs"
                ? `
                  ${test.error ? `<div class="wf-inspector-error">${escapeHtml(test.error)}</div>` : ""}
                  <section class="wf-inspector-section">
                    <pre>${escapeHtml(
                      logs.length
                        ? logs
                            .map(
                              (entry) =>
                                `[+${entry.elapsed_ms}ms] ${entry.level === "error" ? "ERROR " : ""}${entry.message}`,
                            )
                            .join("\n")
                        : "No logs recorded.",
                    )}</pre>
                  </section>
                `
                : inspectorTab === "analytics"
                  ? renderStepAnalyticsTab(analytics, test.duration_ms)
                  : renderStepOutputTab(test, {
                      outputText,
                      ticketLinks,
                      view: inspectorTab === "raw" ? "raw" : "preview",
                    })
              : `<p class="meta">Run this step from the Details tab to see output and logs here.</p>`
        }
      </div>
    </div>`;
}

function renderAdvancedSettingsModal(wf, steps) {
  if (!advancedSelectedStepId) return "";

  const tab = advancedModalTab === "output" ? "output" : "details";
  let title = "Settings";
  let subtitle = "";
  let iconHtml = "";
  let detailsBody = "";
  let outputBody = "";
  let showOutputTab = true;

  if (advancedSelectedStepId === "__trigger__") {
    title = "Trigger";
    subtitle = "Manual / Webhook · workflow settings";
    iconHtml = `<div class="wf-node-icon is-trigger">▶</div>`;
    detailsBody = renderAdvancedTriggerModalBody(wf);
    showOutputTab = false;
  } else {
    const index = steps.findIndex((s) => s.id === advancedSelectedStepId);
    const step = index >= 0 ? steps[index] : null;
    if (!step) return "";
    const meta = stepTypeMeta(step.type);
    const icon = workflowIconForType(step.type);
    title = step.name || meta.label;
    subtitle = `${meta.label} · {{steps.${index + 1}}}`;
    iconHtml = `<div class="wf-node-icon ${icon.cls}"${workflowIconStyleAttr(icon)}>${escapeHtml(icon.label)}</div>`;
    detailsBody = renderAdvancedStepDetailsBody(step, index, steps);
    outputBody = renderAdvancedStepOutputBody(step);
  }

  const activeTab = showOutputTab ? tab : "details";
  const test = advancedSelectedStepId !== "__trigger__" ? workflowStepTestResults[advancedSelectedStepId] : null;
  const logsCount = Array.isArray(test?.logs) ? test.logs.length : 0;
  const outputLabel = test ? `Output / logs (${logsCount})` : "Output / logs";

  return `
    <div class="wf-adv-modal-backdrop" id="wf-adv-modal-backdrop" data-wf-adv-modal>
      <div class="wf-adv-modal" role="dialog" aria-modal="true" aria-labelledby="wf-adv-modal-title">
        <header class="wf-adv-modal-head">
          <div class="wf-adv-modal-title-row">
            ${iconHtml}
            <div>
              <h3 id="wf-adv-modal-title">${escapeHtml(title)}</h3>
              <p class="meta">${escapeHtml(subtitle)}</p>
            </div>
          </div>
          <button type="button" class="ghost" data-wf-adv-close-inspector aria-label="Close">✕</button>
        </header>
        ${
          showOutputTab
            ? `<div class="wf-adv-modal-tabs" role="tablist" aria-label="Step modal sections">
                <button type="button" role="tab" class="wf-adv-modal-tab${activeTab === "details" ? " is-active" : ""}" data-wf-adv-modal-tab="details" aria-selected="${activeTab === "details" ? "true" : "false"}">Details</button>
                <button type="button" role="tab" class="wf-adv-modal-tab${activeTab === "output" ? " is-active" : ""}" data-wf-adv-modal-tab="output" aria-selected="${activeTab === "output" ? "true" : "false"}">${escapeHtml(outputLabel)}</button>
              </div>`
            : ""
        }
        <div class="wf-adv-modal-body" data-wf-adv-modal-panel="${escapeHtml(activeTab)}">
          ${activeTab === "output" ? outputBody : detailsBody}
        </div>
      </div>
    </div>`;
}

function renderAdvancedTriggerCard() {
  const selected = advancedSelectedStepId === "__trigger__";
  return `
    <div class="wf-adv-slot" data-adv-slot="__trigger__">
      <article class="wf-adv-node wf-adv-trigger${selected ? " is-selected" : ""}" data-adv-step-id="__trigger__" aria-label="Workflow trigger">
        <button type="button" class="wf-adv-node-hit" data-adv-select="__trigger__">
          <span class="wf-adv-trigger-label">Trigger</span>
          <strong>Manual / Webhook</strong>
          <span>Starts this workflow</span>
        </button>
        <p class="wf-adv-node-teaser">Name · member · inputs</p>
      </article>
    </div>`;
}

function renderAdvancedStepCard(step, index, steps) {
  const meta = stepTypeMeta(step.type);
  const icon = workflowIconForType(step.type);
  const test = workflowStepTestResults[step.id];
  const stepRunning = isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
  const stateCls = stepRunning
    ? " is-running"
    : test
      ? test.ok
        ? " is-ok"
        : " is-err"
      : "";
  const whenGate = String(step.config?.when ?? "").trim();
  const isExit = step.type === "workflow.exit";
  const conditionalCls = whenGate ? " is-conditional" : "";
  const exitCls = isExit ? " is-exit-node" : "";
  const selected = step.id === advancedSelectedStepId;
  const selectedCls = selected ? " is-selected" : "";

  return `
    <div class="wf-adv-slot" data-adv-slot="${escapeHtml(step.id)}">
      <article class="wf-adv-node${stateCls}${conditionalCls}${exitCls}${selectedCls}" data-adv-step-id="${escapeHtml(step.id)}">
        <button type="button" class="wf-adv-node-hit" data-adv-select="${escapeHtml(step.id)}"
          title="${escapeHtml(
            `${step.name || meta.label}${whenGate ? ` — only when: ${whenGate}` : ""}`,
          )}">
          <div class="wf-adv-node-top">
            <div class="wf-node-icon ${icon.cls}"${workflowIconStyleAttr(icon)}>${escapeHtml(icon.label)}</div>
            <div class="wf-adv-node-copy">
              <strong>${escapeHtml(step.name || meta.label)}</strong>
              <span>${escapeHtml(meta.label)}</span>
            </div>
          </div>
        </button>
        <div class="wf-adv-node-meta">
          <span class="wf-adv-step-index">{{steps.${index + 1}}}</span>
          ${isExit ? `<span class="wf-adv-exit-chip" title="Ends the run successfully when reached">EXIT</span>` : ""}
          ${whenGate ? `<span class="wf-adv-if-chip" title="${escapeHtml(whenGate)}">IF</span>` : ""}
        </div>
      </article>
    </div>`;
}

function renderWorkflowAdvanced(steps) {
  const box = document.getElementById("workflow-builder");
  if (!box) return;
  const wf = workflowBuilderDraft;

  if (
    advancedSelectedStepId &&
    advancedSelectedStepId !== "__trigger__" &&
    !steps.some((s) => s.id === advancedSelectedStepId)
  ) {
    advancedSelectedStepId = null;
  }
  if (advancedSelectedStepId && advancedSelectedStepId !== "__trigger__") {
    openStepInspectorIds.add(advancedSelectedStepId);
  }

  const chain = [renderAdvancedTriggerCard()];
  steps.forEach((step, index) => {
    const prevTest = index > 0 ? workflowStepTestResults[steps[index - 1].id] : null;
    const edgeCls =
      index === 0
        ? ""
        : !prevTest
          ? " is-pending"
          : prevTest.ok
            ? " is-ok"
            : " is-err";
    chain.push(`<div class="wf-adv-edge${edgeCls}" aria-hidden="true"></div>`);
    chain.push(renderAdvancedStepCard(step, index, steps));
  });

  const typeOptions = workflowStepTypeOptionsHtml();

  box.innerHTML = `
    <div class="wf-advanced">
      <div class="wf-advanced-toolbar">
        <p class="wf-advanced-hint">Click a step to edit in a modal. Scroll the list to move through the workflow.</p>
      </div>
      <div class="wf-advanced-viewport" id="wf-advanced-viewport">
        <div class="wf-advanced-canvas" id="wf-advanced-canvas">
          ${chain.join("")}
          <div class="wf-adv-edge" aria-hidden="true"></div>
          <div class="wf-adv-add">
            <select id="add-step-type" aria-label="Action">${typeOptions}</select>
            <button type="button" class="primary" id="add-workflow-step">+ Add</button>
          </div>
        </div>
      </div>
      ${renderAdvancedSettingsModal(wf, steps)}
    </div>`;

  syncAdvancedChromeMirrors();
  bindAdvancedModalInteractions();
}

function closeAdvancedModal() {
  if (advancedSelectedStepId && advancedSelectedStepId !== "__trigger__") {
    closeStepInspector(advancedSelectedStepId);
  }
  advancedSelectedStepId = null;
  advancedModalTab = "details";
  if (advancedModalEscHandler) {
    window.removeEventListener("keydown", advancedModalEscHandler);
    advancedModalEscHandler = null;
  }
  renderWorkflowBuilder();
}

function bindAdvancedModalInteractions() {
  if (advancedModalEscHandler) {
    window.removeEventListener("keydown", advancedModalEscHandler);
    advancedModalEscHandler = null;
  }

  const backdrop = document.getElementById("wf-adv-modal-backdrop");
  if (!backdrop) return;
  if (backdrop.dataset.bound === "1") return;
  backdrop.dataset.bound = "1";

  backdrop.addEventListener("click", (event) => {
    if (event.target === backdrop) closeAdvancedModal();
  });

  advancedModalEscHandler = (event) => {
    if (event.key !== "Escape") return;
    if (!document.getElementById("wf-adv-modal-backdrop")) return;
    closeAdvancedModal();
  };
  window.addEventListener("keydown", advancedModalEscHandler);
}

function renderWorkflowStudio(steps) {
  const box = document.getElementById("workflow-builder");
  if (!box) return;
  const typeOptions = workflowStepTypeOptionsHtml();

  const nodes = steps.length
    ? steps
        .map((step, index) => {
          const meta = stepTypeMeta(step.type);
          const icon = workflowIconForType(step.type);
          const test = workflowStepTestResults[step.id];
          const stepRunning =
            isWorkflowRunInFlight() || testingWorkflowStepIds.has(step.id);
          const stateCls = stepRunning
            ? " is-running"
            : test
              ? test.ok
                ? " is-ok"
                : " is-err"
              : "";
          const fields =
            (meta.fields || [])
              .map((field) => renderStepField(step, field, steps.slice(0, index)))
              .join("") + renderOrphanStepFields(step, meta);
          const whenGate = String(step.config?.when ?? "").trim();
          const isExit = step.type === "workflow.exit";
          const exitBadge = isExit
            ? `<span class="badge wf-exit-badge" title="Ends the run successfully when reached">Exit</span>`
            : "";
          const conditionalBadge = whenGate
            ? `<span class="badge wf-conditional-badge" title="Only runs when: ${escapeHtml(whenGate)}">Conditional</span>`
            : "";
          const prevTest = index > 0 ? workflowStepTestResults[steps[index - 1].id] : null;
          const connectorCls = !prevTest
            ? " is-pending"
            : prevTest.ok
              ? " is-ok"
              : " is-err";
          const connector =
            index > 0
              ? `<div class="wf-connector${connectorCls}" aria-hidden="true"></div>`
              : "";
          const isInspectorOpen = isStepInspectorOpen(step.id);
          const inspectorPanel = isInspectorOpen
            ? `<div class="wf-h-connector" aria-hidden="true"></div>${renderStepInspectorPanel(step)}`
            : "";
          return `
          <div class="wf-step-row${isInspectorOpen ? " has-inspector" : ""}">
            <div class="wf-step-rail">
              ${connector}
              <article class="wf-node${stateCls}" data-step-id="${escapeHtml(step.id)}">
              <header class="wf-node-head">
                <div class="wf-node-icon ${icon.cls}"${workflowIconStyleAttr(icon)}>${escapeHtml(icon.label)}</div>
                <div class="wf-node-title">
                  <strong>${index + 1}. ${escapeHtml(step.name || meta.label)}</strong>
                  <span>${escapeHtml(meta.label)}</span>
                  ${exitBadge}
                  ${conditionalBadge}
                  <code class="wf-step-ref" title="Use this in later steps">{{steps.${index + 1}}}</code>
                </div>
                <div class="wf-node-actions">
                  <button type="button" class="wf-toggle-panel-btn${isInspectorOpen ? " is-open" : ""}" title="Toggle logs &amp; output panel" data-toggle-wf-inspector="${escapeHtml(step.id)}">${
                    isInspectorOpen ? "Hide logs" : "Logs"
                  }</button>
                  <button type="button" class="wf-icon-btn" title="Move up" data-move-step-up="${escapeHtml(step.id)}" ${
                    index === 0 ? "disabled" : ""
                  }>↑</button>
                  <button type="button" class="wf-icon-btn" title="Move down" data-move-step-down="${escapeHtml(step.id)}" ${
                    index === steps.length - 1 ? "disabled" : ""
                  }>↓</button>
                  <button type="button" class="wf-icon-btn" title="Remove step" data-remove-step="${escapeHtml(step.id)}">✕</button>
                </div>
              </header>
              <div class="wf-node-body">
                <p class="wf-desc">${escapeHtml(meta.description || "")}</p>
                <label>Step name
                  <input data-step-name="${escapeHtml(step.id)}" value="${escapeHtml(step.name || "")}" />
                </label>
                <label>Action
                  <select data-step-type="${escapeHtml(step.id)}">
                    ${workflowStepTypeOptionsHtml(step.type)}
                  </select>
                </label>
                <div class="wf-field-grid">${fields}</div>
                <div class="wf-step-prev">
                  <div class="wf-field-head">
                    <span class="wf-field-label">Sample previous output <span class="meta">(optional, for Test this step)</span></span>
                    <button type="button" class="ghost wf-add-input-btn" data-add-step-prev="${escapeHtml(step.id)}">+ Add field</button>
                  </div>
                  <div class="wf-run-input-rows" data-step-prev-rows="${escapeHtml(step.id)}">${renderStepPrevRowsHtml(step.id)}</div>
                </div>
                ${
                  !stepRunning && (workflowStepRunHistory[step.id] || []).length
                    ? `<div class="wf-step-run-bar">${renderStepRunHistorySelect(step.id)}</div>`
                    : ""
                }
                ${renderWorkflowResult(test)}
                <div class="wf-node-foot">
                  <button type="button" class="primary" data-test-step="${escapeHtml(step.id)}" ${
                    stepRunning || isWorkflowRunInFlight() ? "disabled" : ""
                  }>${
                    isWorkflowRunInFlight()
                      ? `<span class="wf-spinner" aria-hidden="true"></span> Running…`
                      : testingWorkflowStepIds.has(step.id)
                        ? `<span class="wf-spinner" aria-hidden="true"></span> Testing…`
                        : "Test this step"
                  }</button>
                </div>
              </div>
            </article>
            </div>
            ${inspectorPanel}
          </div>`;
        })
        .join("")
    : `<div class="wf-empty">No steps yet. Add the first action below.</div>`;

  box.innerHTML = `
    <p class="wf-hint">Data flows down the chain. Reference earlier steps by number: <code>{{steps.1.output.text}}</code>, <code>{{steps.2.output.count}}</code>. <code>{{previous.text}}</code> is the step above. Inputs use <code>{{input.key}}</code>.</p>
    <div class="wf-canvas">
      <div class="wf-canvas-flow">
        ${nodes}
        <div class="wf-step-tail">
          ${steps.length ? `<div class="wf-connector" aria-hidden="true"></div>` : ""}
          <div class="wf-add-bar">
            <select id="add-step-type" aria-label="Action">${typeOptions}</select>
            <button type="button" class="primary" id="add-workflow-step">+ Add step</button>
          </div>
        </div>
      </div>
    </div>`;
}

function renderWorkflowBuilder() {
  const box = document.getElementById("workflow-builder");
  if (!box) return;
  syncWorkflowViewToggle();
  if (!activeWorkflowId || !workflowBuilderDraft) {
    box.innerHTML = `<div class="wf-empty">Select a workflow to edit its steps.</div>`;
    return;
  }
  const wf = workflowBuilderDraft;
  const steps = Array.isArray(wf.steps) ? wf.steps : [];
  syncWorkflowBuilderChrome(wf, steps);

  if (workflowViewMode === "advanced") {
    renderWorkflowAdvanced(steps);
    if (advancedSelectedStepId) scrollAdvancedStepIntoView(advancedSelectedStepId);
  } else {
    renderWorkflowStudio(steps);
  }
  renderWorkflowExecutionPanel();
  syncWorkflowRunControls();
}

/** Live execution bag: same shape templates resolve against while building. */
function buildWorkflowExecutionSnapshot() {
  const steps = workflowBuilderDraft?.steps || [];
  const parsed = typeof readRunInput === "function" ? readRunInput() : { input: {} };
  const input = parsed?.error ? {} : parsed?.input || {};
  const stepsBag = {};
  let previous = null;
  let completed = 0;
  let failed = 0;
  let skipped = 0;
  let running = 0;

  const allStepsRunning = isWorkflowRunInFlight();

  steps.forEach((step, index) => {
    const n = String(index + 1);
    const isRunning = allStepsRunning || testingWorkflowStepIds.has(step.id);
    const result = allStepsRunning ? null : workflowStepTestResults[step.id];
    if (isRunning) {
      running += 1;
      stepsBag[n] = {
        name: step.name || `Step ${n}`,
        type: step.type,
        status: "running",
      };
      return;
    }
    if (!result) {
      stepsBag[n] = {
        name: step.name || `Step ${n}`,
        type: step.type,
        status: "pending",
      };
      return;
    }
    const wasSkipped = Boolean(result.output?.skipped);
    if (wasSkipped) skipped += 1;
    else if (result.ok) completed += 1;
    else failed += 1;
    const entry = {
      name: step.name || `Step ${n}`,
      type: step.type,
      status: wasSkipped ? "skipped" : result.ok ? "ok" : "failed",
      ok: result.ok,
      duration_ms: result.duration_ms,
      output: result.output ?? null,
      ...(result.error ? { error: result.error } : {}),
    };
    stepsBag[n] = entry;
    previous = result.output ?? null;
  });

  const snapshot = {
    workflow_id: activeWorkflowId,
    input,
    steps: stepsBag,
    previous,
    progress: {
      total: steps.length,
      completed,
      skipped,
      failed,
      running,
      pending: steps.length - completed - skipped - failed - running,
    },
  };
  if (allStepsRunning) {
    snapshot.status = "running";
    snapshot.hint = "Run all steps in progress — waiting for the server to finish.";
  }
  return snapshot;
}

function renderWorkflowExecutionPanel() {
  const pre = document.getElementById("wf-exec-json");
  if (!pre) return;
  const code = pre.querySelector("code") || pre;
  if (!activeWorkflowId || !workflowBuilderDraft) {
    code.textContent = "Open a workflow to inspect execution JSON.";
    return;
  }
  const snapshot = buildWorkflowExecutionSnapshot();
  const hasAny =
    snapshot.progress.completed > 0 ||
    snapshot.progress.failed > 0 ||
    snapshot.progress.skipped > 0 ||
    snapshot.progress.running > 0 ||
    snapshot.status === "running";
  if (!hasAny && !(workflowBuilderDraft.steps || []).length) {
    code.textContent = "Add steps, then Test this step — results accumulate here.";
    return;
  }
  if (!hasAny) {
    code.textContent = JSON.stringify(
      {
        hint: "Test steps in order. This panel shows the full JSON bag templates can reference.",
        ...snapshot,
      },
      null,
      2,
    );
    return;
  }
  code.textContent = JSON.stringify(snapshot, null, 2);
  // Keep the latest step in view while building.
  pre.scrollTop = pre.scrollHeight;
}

