// 08-workflow-run-and-legacy.js — Workflow option loading, step fields, templates, run/test helpers, plus legacy task/exec renderers. (source lines 3965-4878; concatenated in filename order into /app.js)
async function ensureWorkflowStepTypes(force = false) {
  if (!force && workflowStepTypes.length) return workflowStepTypes;
  const payload = await api("/api/workflow-step-types");
  workflowStepTypes = payload.types || [];
  return workflowStepTypes;
}

function workflowAiProviders() {
  const usable = usableTeamProviders();
  if (usable.length) return usable;
  const enabled = new Set(state.enabledProviders || []);
  return (state.providers || []).filter((p) => !enabled.size || enabled.has(p.id));
}

async function ensureWorkflowAiModels(provider, force = false) {
  const key = provider || "cursor";
  if (!force && Array.isArray(workflowAiModelsByProvider[key])) {
    return workflowAiModelsByProvider[key];
  }
  try {
    const data = await api(`/api/models?provider=${encodeURIComponent(key)}`);
    workflowAiModelsByProvider[key] = data.models || [];
    if (data.providers?.length) state.providers = data.providers;
  } catch {
    const fallback = defaultModelForProvider(key);
    workflowAiModelsByProvider[key] = fallback ? [{ id: fallback, label: fallback, provider: key }] : [];
  }
  return workflowAiModelsByProvider[key];
}

/** ai.run default when step member_id is blank: executing member, else workflow's default member. */
function workflowDefaultMemberId() {
  if (activeMemberId) return activeMemberId;
  return (workflowBuilderDraft?.members || [])[0] || "";
}

function memberDefaultProviderForWorkflow() {
  const memberId = workflowDefaultMemberId();
  const member = (state.members || []).find((m) => m.id === memberId);
  return member?.provider || teamSettingsSnapshot?.default_provider || "cursor";
}

function memberDefaultModelForWorkflow() {
  const memberId = workflowDefaultMemberId();
  const member = (state.members || []).find((m) => m.id === memberId);
  return member?.model || "";
}

const workflowOptionSources = Object.create(null);
const workflowAiModelsByProvider = Object.create(null);

async function ensureWorkflowOptionSource(source, force = false) {
  if (!source?.endpoint) return [];
  const key = source.endpoint;
  if (workflowOptionSources[key] && !force) return workflowOptionSources[key].items;
  try {
    const payload = await api(source.endpoint);
    const items = Array.isArray(payload?.[source.itemsKey]) ? payload[source.itemsKey] : [];
    workflowOptionSources[key] = { items, error: payload?.error || null };
  } catch (err) {
    workflowOptionSources[key] = { items: [], error: err.message };
  }
  return workflowOptionSources[key].items;
}

async function ensureWorkflowOptionsForFields(fields) {
  const sources = (fields || []).filter((f) => f?.optionsSource?.endpoint).map((f) => f.optionsSource);
  const seen = new Set();
  const tasks = [];
  for (const src of sources) {
    if (seen.has(src.endpoint)) continue;
    seen.add(src.endpoint);
    tasks.push(ensureWorkflowOptionSource(src, Boolean(src.refreshable)));
  }
  if (tasks.length) await Promise.all(tasks);
}

function fieldOptionsFor(field, step = null) {
  if (Array.isArray(field.options)) {
    return field.options
      .filter((opt) => opt && typeof opt.value === "string")
      .map((opt) => ({
        value: opt.value,
        label: opt.label || opt.value,
      }));
  }
  if (field.optionsSource?.endpoint) {
    return workflowOptionSources[field.optionsSource.endpoint]?.items || [];
  }
  if (field.options === "team-members") {
    return (state.members || []).map((m) => ({
      value: m.id,
      label: m.name || m.id,
    }));
  }
  if (field.options === "ai-providers") {
    return workflowAiProviders().map((p) => ({
      value: p.id,
      label: p.label || p.id,
    }));
  }
  if (field.options === "ai-models") {
    const provider =
      String(step?.config?.provider || "").trim() || memberDefaultProviderForWorkflow();
    const models = workflowAiModelsByProvider[provider] || [];
    return models.map((m) => ({
      value: m.id,
      label: m.label || m.id,
    }));
  }
  return null;
}

function fieldEmptyOptionLabel(field) {
  if (Array.isArray(field.options)) {
    if (field.defaultValue) {
      const def = field.options.find((opt) => opt && opt.value === field.defaultValue);
      return def ? `Default (${def.label || def.value})` : "Default";
    }
    return field.required ? "Select…" : "Any / unset";
  }
  if (field.optionsSource?.emptyLabel) return field.optionsSource.emptyLabel;
  return "Select…";
}

const workflowStepPrevRows = {};

function renderStepPrevRowsHtml(stepId) {
  const rows = workflowStepPrevRows[stepId] || [];
  return rows
    .map(
      (r, idx) => `<div class="wf-run-input-row" data-prev-row-idx="${idx}">
        <input type="text" class="wf-input-key" data-prev-key="${escapeHtml(stepId)}" placeholder="Field (e.g. text)" value="${escapeHtml(r.key || "")}" />
        <input type="text" class="wf-input-val" data-prev-val="${escapeHtml(stepId)}" placeholder="Sample value" value="${escapeHtml(r.value || "")}" />
        <button type="button" class="wf-icon-btn" data-remove-step-prev="${escapeHtml(stepId)}" title="Remove field">✕</button>
      </div>`,
    )
    .join("");
}

function readStepPrevObject(stepId) {
  const box = document.querySelector(`[data-step-prev-rows="${stepId}"]`);
  if (!box) return null;
  const rows = [];
  const obj = {};
  for (const row of box.querySelectorAll(".wf-run-input-row")) {
    const key = String(row.querySelector(".wf-input-key")?.value || "").trim();
    const value = String(row.querySelector(".wf-input-val")?.value ?? "");
    rows.push({ key, value });
    if (key) obj[key] = value;
  }
  workflowStepPrevRows[stepId] = rows;
  return Object.keys(obj).length ? obj : null;
}

/** Collect {{input.key}} names from workflow inputs and steps. */
function detectWorkflowInputKeys(wf) {
  const keys = [];
  const add = (k) => {
    const clean = String(k || "").trim();
    if (clean && !keys.includes(clean)) keys.push(clean);
  };
  for (const inp of wf?.inputs || []) add(inp?.key);
  const pattern = /\{\{\s*input\.([A-Za-z0-9_]+)/g;
  for (const step of wf?.steps || []) {
    for (const val of Object.values(step?.config || {})) {
      const text = String(val ?? "");
      pattern.lastIndex = 0;
      let m;
      while ((m = pattern.exec(text)) !== null) add(m[1]);
    }
  }
  return keys;
}

function renderRunInputRow(key = "", value = "") {
  const row = document.createElement("div");
  row.className = "wf-run-input-row";
  row.innerHTML = `
    <input type="text" class="wf-input-key" placeholder="Key (e.g. ticket_id)" value="${escapeHtml(key)}" />
    <input type="text" class="wf-input-val" placeholder="Value (e.g. 27460501123)" value="${escapeHtml(value)}" />
    <button type="button" class="wf-icon-btn" data-remove-input-row title="Remove input">✕</button>
  `;
  return row;
}

function syncRunInputJsonFromRows() {
  const rowsBox = document.getElementById("wf-run-input-rows");
  const hidden = document.getElementById("workflow-test-input");
  if (!rowsBox || !hidden) return;
  const obj = {};
  for (const row of rowsBox.querySelectorAll(".wf-run-input-row")) {
    const k = String(row.querySelector(".wf-input-key")?.value || "").trim();
    const v = String(row.querySelector(".wf-input-val")?.value ?? "");
    if (k) obj[k] = v;
  }
  hidden.value = Object.keys(obj).length ? JSON.stringify(obj) : "";
}

function populateRunInputRowsForWorkflow(wf) {
  const rowsBox = document.getElementById("wf-run-input-rows");
  if (!rowsBox) return;
  const existing = {};
  for (const row of rowsBox.querySelectorAll(".wf-run-input-row")) {
    const k = String(row.querySelector(".wf-input-key")?.value || "").trim();
    const v = String(row.querySelector(".wf-input-val")?.value ?? "");
    if (k) existing[k] = v;
  }
  const keys = detectWorkflowInputKeys(wf);
  rowsBox.innerHTML = "";
  const allKeys = [...new Set([...keys, ...Object.keys(existing)])];
  if (allKeys.length) {
    for (const k of allKeys) {
      rowsBox.appendChild(renderRunInputRow(k, existing[k] ?? ""));
    }
  } else {
    rowsBox.appendChild(renderRunInputRow("", ""));
  }
  syncRunInputJsonFromRows();
}

/** Parse the run-input box; returns { input } or { error }. */
function readRunInput() {
  const inputEl = document.getElementById("workflow-test-input");
  const raw = inputEl ? String(inputEl.value || "").trim() : "";
  if (!raw) return { input: {} };
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
      return { input: {}, error: "Run input must be a JSON object" };
    }
    return { input: parsed };
  } catch {
    return { input: {}, error: "Run input must be valid JSON" };
  }
}

function stepOutputChips(prevSteps) {
  if (!prevSteps.length) return [];
  const chips = [{ label: "{{previous.text}}", token: "{{previous.text}}" }];
  prevSteps.forEach((prev, idx) => {
    const stepNum = idx + 1;
    const meta = stepTypeMeta(prev.type);
    const presets = Array.isArray(meta.outputs) && meta.outputs.length
      ? meta.outputs
      : [{ key: "text", label: "Output" }];
    const stepName = prev.name || stepTypeMeta(prev.type).label;
    const seen = new Set();
    for (const p of presets) {
      seen.add(p.key);
      const token = `{{steps.${stepNum}.output.${p.key}}}`;
      chips.push({
        label: `${token}`,
        token,
        hint: `Step ${stepNum} · ${stepName} · ${p.label}`,
      });
    }
    const testOut = workflowStepTestResults[prev.id]?.output;
    if (testOut && typeof testOut === "object" && !Array.isArray(testOut)) {
      for (const k of Object.keys(testOut)) {
        if (seen.has(k)) continue;
        const token = `{{steps.${stepNum}.output.${k}}}`;
        chips.push({
          label: token,
          token,
          hint: `Step ${stepNum} · ${stepName} · ${k}`,
        });
      }
    }
  });
  return chips;
}

function insertTextAtCursor(el, text) {
  if (!el) return;
  const start = el.selectionStart ?? el.value.length;
  const end = el.selectionEnd ?? el.value.length;
  el.value = el.value.slice(0, start) + text + el.value.slice(end);
  const pos = start + text.length;
  el.focus();
  el.setSelectionRange(pos, pos);
  el.dispatchEvent(new Event("input", { bubbles: true }));
}

function renderStepField(step, field, prevSteps = []) {
  const current = String(step.config?.[field.key] ?? "");
  const label = escapeHtml(field.label);
  const attrs = `data-step-config="${escapeHtml(step.id)}" data-config-key="${escapeHtml(field.key)}"`;
  const cls = `wf-field${
    field.key === "prompt" || field.key === "value" || field.key === "body" || field.key === "text"
      ? " wf-field-full"
      : ""
  }`;
  if (field.options === "team-members") {
    const options = fieldOptionsFor(field, step) || [];
    const defaultId = workflowDefaultMemberId();
    const defaultMember = (state.members || []).find((m) => m.id === defaultId);
    const emptyLabel = defaultMember
      ? `Workflow default (${defaultMember.name || defaultMember.id})`
      : "Workflow default member";
    const hasCurrent = current !== "" && options.some((opt) => opt.value === current);
    const customCurrent =
      current !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`]
        : [];
    return `<label class="${cls}">${label}
      <select ${attrs}>
        <option value="" ${current === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>
        ${customCurrent.join("")}
        ${options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${opt.value === current ? "selected" : ""}>${escapeHtml(opt.label)}</option>`,
          )
          .join("")}
      </select>
      <span class="meta">Override only for this step.</span>
    </label>`;
  }
  // Only show provider/model pickers when there is a real choice (or an override already set).
  if (field.options === "ai-providers") {
    const options = fieldOptionsFor(field, step) || [];
    if (options.length <= 1 && !current) return "";
    const memberDefault = memberDefaultProviderForWorkflow();
    const emptyLabel = `Member default (${memberDefault})`;
    const hasCurrent = current !== "" && options.some((opt) => opt.value === current);
    const customCurrent =
      current !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`]
        : [];
    return `<label class="${cls}">${label}
      <select ${attrs}>
        <option value="" ${current === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>
        ${customCurrent.join("")}
        ${options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${opt.value === current ? "selected" : ""}>${escapeHtml(opt.label)}</option>`,
          )
          .join("")}
      </select>
      <span class="meta">Override only for this step.</span>
    </label>`;
  }
  if (field.options === "ai-models") {
    const options = fieldOptionsFor(field, step) || [];
    if (options.length <= 1 && !current) return "";
    const memberDefault = memberDefaultModelForWorkflow() || "member default";
    const emptyLabel = `Member default (${memberDefault})`;
    const hasCurrent = current !== "" && options.some((opt) => opt.value === current);
    const customCurrent =
      current !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(current)}" selected>${escapeHtml(current)}</option>`]
        : [];
    return `<label class="${cls}">${label}
      <select ${attrs}>
        <option value="" ${current === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>
        ${customCurrent.join("")}
        ${options
          .map(
            (opt) =>
              `<option value="${escapeHtml(opt.value)}" ${opt.value === current ? "selected" : ""}>${escapeHtml(opt.label)}</option>`,
          )
          .join("")}
      </select>
      <span class="meta">Override only for this step.</span>
    </label>`;
  }
  const options = fieldOptionsFor(field, step);
  if (options) {
    const isStatic = Array.isArray(field.options);
    const emptyLabel = fieldEmptyOptionLabel(field);
    const selectedValue =
      current !== "" ? current : field.defaultValue && isStatic ? String(field.defaultValue) : "";
    const hasCurrent = selectedValue !== "" && options.some((opt) => opt.value === selectedValue);
    const customCurrent =
      selectedValue !== "" && !hasCurrent
        ? [`<option value="${escapeHtml(selectedValue)}" selected>${escapeHtml(selectedValue)}</option>`]
        : [];
    const optionHtml = [
      `<option value="" ${selectedValue === "" ? "selected" : ""}>${escapeHtml(emptyLabel)}</option>`,
      ...customCurrent,
      ...options.map((opt) => {
        const selected = opt.value === selectedValue ? "selected" : "";
        const pipeline = opt.pipeline ? ` · ${opt.pipeline}` : "";
        return `<option value="${escapeHtml(opt.value)}" ${selected}>${escapeHtml(opt.label)}${escapeHtml(pipeline)}</option>`;
      }),
    ].join("");
    const loadErr = !isStatic && field.optionsSource?.endpoint
      ? workflowOptionSources[field.optionsSource.endpoint]?.error || null
      : null;
    const hint =
      !isStatic && !options.length && loadErr
        ? `<span class="meta">Could not load options: ${escapeHtml(loadErr)}</span>`
        : "";
    return `<label class="${cls}">${label}
      <select ${attrs}>${optionHtml}</select>
      ${hint}
    </label>`;
  }
  if (field.key === "prompt" || field.key === "value" || field.key === "body" || field.key === "text") {
    const rows = field.key === "prompt" ? 5 : 3;
    const chips = stepOutputChips(prevSteps);
    const presetBtn = chips.length
      ? `<button type="button" class="wf-var-toggle" data-toggle-presets aria-expanded="false">Presets</button>`
      : "";
    const presetPanel = chips.length
      ? `<div class="wf-var-panel hidden">
          <span class="wf-var-label">Insert a reference — steps are numbered top to bottom (<code>{{steps.1…}}</code>, <code>{{steps.2…}}</code>):</span>
          <div class="wf-var-bar">
            ${chips
              .map(
                (c) =>
                  `<button type="button" class="wf-var-chip" draggable="true" title="${escapeHtml(c.hint || c.token)}" data-insert-token="${escapeHtml(c.token)}" data-target-step="${escapeHtml(step.id)}" data-target-key="${escapeHtml(field.key)}"><code>${escapeHtml(c.label)}</code></button>`,
              )
              .join("")}
          </div>
        </div>`
      : "";
    return `<div class="${cls}">
      <div class="wf-field-head">
        <span class="wf-field-label">${label}</span>
        ${presetBtn}
      </div>
      ${presetPanel}
      <textarea ${attrs} rows="${rows}" placeholder="${escapeHtml(field.placeholder || "")}">${escapeHtml(current)}</textarea>
    </div>`;
  }
  const whenHint =
    field.key === "when"
      ? `<span class="meta">Skip this step unless the value is <code>true</code>, <code>yes</code>, or <code>1</code>. Leave blank to always run.</span>`
      : "";
  return `<label class="${cls}">${label}
    <input ${attrs} value="${escapeHtml(current)}" placeholder="${escapeHtml(field.placeholder || "")}" />
    ${whenHint}
  </label>`;
}

/** Config keys present on a step but missing from the step-type field catalog — still editable in UI. */
function renderOrphanStepFields(step, meta) {
  const known = new Set((meta.fields || []).map((f) => f.key));
  const config = step.config && typeof step.config === "object" ? step.config : {};
  const orphans = Object.keys(config).filter((key) => !known.has(key));
  if (!orphans.length) return "";
  return orphans
    .map((key) => {
      const current = String(config[key] ?? "");
      const attrs = `data-step-config="${escapeHtml(step.id)}" data-config-key="${escapeHtml(key)}"`;
      return `<label class="wf-field wf-field-orphan">
        <span class="wf-field-label">${escapeHtml(key)} <span class="badge">extra</span></span>
        <input ${attrs} value="${escapeHtml(current)}" />
        <span class="meta">Stored on this step but not in the standard field list — edit or clear here.</span>
      </label>`;
    })
    .join("");
}

async function showWorkflow(workflowId, scope = "team") {
  activeWorkflowScope = scope;
  if (scope !== "catalog") {
    await ensureWorkflowStepTypes(true);
  }
  const base = scope === "catalog" ? "/api/catalog/workflows" : "/api/workflows";
  const payload = await api(`${base}/${encodeURIComponent(workflowId)}`);
  // App chips in the header resolve their display names from the catalog.
  await loadCatalogSkills();
  if (scope === "team") {
    const allFields = (payload.workflow.steps || []).flatMap((s) => stepTypeMeta(s.type)?.fields || []);
    await ensureWorkflowOptionsForFields(allFields);
  }
  if (scope === "team" && (payload.workflow.steps || []).some((s) => s.type === "ai.run")) {
    const memberId = (payload.workflow.members || [])[0] || "";
    const member = (state.members || []).find((m) => m.id === memberId);
    const fallbackProvider =
      member?.provider || teamSettingsSnapshot?.default_provider || "cursor";
    const providers = new Set(
      (payload.workflow.steps || [])
        .filter((s) => s.type === "ai.run")
        .map((s) => String(s.config?.provider || "").trim() || fallbackProvider),
    );
    await Promise.all([...providers].map((provider) => ensureWorkflowAiModels(provider)));
  }
  activeWorkflowId = workflowId;
  workflowBuilderDraft = {
    ...payload.workflow,
    steps: Array.isArray(payload.workflow.steps)
      ? payload.workflow.steps.map((s) => ({
          ...s,
          config: { ...(s.config || {}) },
        }))
      : [],
  };
  loadWorkflowStepRunHistory(workflowId);
  if (payload.step_types?.length) workflowStepTypes = payload.step_types;
  hideAllViews();
  workflowView.classList.remove("hidden");
  setChromeMode(scope === "catalog" ? "admin" : "team");
  document.getElementById("workflow-page-run")?.classList.toggle("hidden", scope === "catalog");
  stopMemberLogsPolling();
  activeMemberId = null;
  activeMemberName = null;
  activeChatId = null;
  document.title = `${payload.workflow.name || workflowId} · Workflow`;
  renderWorkflowBuilder();
}

function catalogWorkflowTemplateApps(workflow) {
  const apps = new Set();
  if (workflow?.app) apps.add(String(workflow.app).toLowerCase());
  for (const step of Array.isArray(workflow?.steps) ? workflow.steps : []) {
    const type = String(step?.type || "");
    if (!type.includes(".")) continue;
    const prefix = type.split(".")[0].toLowerCase();
    if (!prefix || prefix === "ai" || prefix === "app" || prefix === "workflow") continue;
    apps.add(prefix);
  }
  return [...apps].sort();
}

function catalogWorkflowAppLabel(appId) {
  const app = (catalogState.apps || []).find((item) => item.id === appId);
  if (app) return skillDisplayName(app);
  return appId;
}

function catalogWorkflowMatchesTemplateFilters(workflow) {
  const appFilter = workflowTemplateFilters.app;
  const apps = catalogWorkflowTemplateApps(workflow);
  if (appFilter === "__shared__") {
    if (workflow.app) return false;
  } else if (appFilter && !apps.includes(appFilter)) {
    return false;
  }
  const q = workflowTemplateFilters.search.trim().toLowerCase();
  if (!q) return true;
  const hay = [
    workflow.id,
    workflow.name,
    workflow.description,
    workflow.app,
    ...apps,
    ...apps.map((id) => catalogWorkflowAppLabel(id)),
  ]
    .join(" ")
    .toLowerCase();
  return hay.includes(q);
}

function syncWorkflowTemplateToolbar(templates) {
  const search = document.getElementById("workflow-template-search");
  const appSelect = document.getElementById("workflow-template-app");
  if (search) search.value = workflowTemplateFilters.search;
  if (!appSelect) return;
  const appIds = new Set();
  let hasShared = false;
  for (const workflow of templates) {
    if (!workflow.app) hasShared = true;
    for (const id of catalogWorkflowTemplateApps(workflow)) appIds.add(id);
  }
  const current = workflowTemplateFilters.app;
  const options = [`<option value="">All apps</option>`];
  for (const id of [...appIds].sort((a, b) => catalogWorkflowAppLabel(a).localeCompare(catalogWorkflowAppLabel(b)))) {
    options.push(
      `<option value="${escapeHtml(id)}"${id === current ? " selected" : ""}>${escapeHtml(catalogWorkflowAppLabel(id))}</option>`,
    );
  }
  if (hasShared) {
    options.push(
      `<option value="__shared__"${current === "__shared__" ? " selected" : ""}>Shared workflows</option>`,
    );
  }
  appSelect.innerHTML = options.join("");
  if (current && ![...appSelect.options].some((opt) => opt.value === current)) {
    workflowTemplateFilters.app = "";
    appSelect.value = "";
  } else {
    appSelect.value = current;
  }
}

function renderWorkflowTemplatePicker(selectedId = "") {
  const picker = document.getElementById("workflow-template-picker");
  if (!picker) return;
  const templates = catalogState.workflows || [];
  syncWorkflowTemplateToolbar(templates);
  const visible = templates.filter(catalogWorkflowMatchesTemplateFilters);
  const countEl = document.getElementById("workflow-template-count");
  if (countEl) {
    countEl.textContent =
      visible.length === templates.length
        ? `Showing ${templates.length} starting point${templates.length === 1 ? "" : "s"}`
        : `Showing ${visible.length} of ${templates.length} starting points`;
  }
  const cards = visible.map((w) => {
    const selected = w.id === selectedId;
    const stepCount = Array.isArray(w.steps) ? w.steps.length : 0;
    const apps = catalogWorkflowTemplateApps(w);
    const appBadges = (w.app ? [w.app] : apps)
      .map((id) => `<span class="badge">${escapeHtml(id)}</span>`)
      .join("");
    return `<button type="button" class="template-pick-card ${selected ? "is-selected" : ""}" data-pick-workflow-template="${escapeHtml(w.id)}" role="radio" aria-checked="${selected ? "true" : "false"}">
      <div class="template-pick-head">
        <strong>${escapeHtml(w.name || w.id)}</strong>
      </div>
      <div class="template-pick-badges">
        <span class="badge">${stepCount} step${stepCount === 1 ? "" : "s"}</span>
        ${appBadges}
      </div>
      <span class="meta">${escapeHtml(w.id)}</span>
      <p class="desc">${escapeHtml(w.description || "Prebuilt workflow template.")}</p>
    </button>`;
  });
  const blankSelected = !selectedId;
  cards.push(`<button type="button" class="template-pick-card template-pick-blank ${blankSelected ? "is-selected" : ""}" data-pick-workflow-template="" role="radio" aria-checked="${blankSelected ? "true" : "false"}">
    <div class="template-pick-head"><strong>Blank workflow</strong></div>
    <span class="meta">Custom</span>
    <p class="desc">Start from scratch and add steps yourself.</p>
  </button>`);
  picker.innerHTML = `${
    visible.length ? "" : `<p class="empty template-picker-empty">No starting points match these filters.</p>`
  }${cards.join("")}`;
}

function showWorkflowNew() {
  hideAllViews();
  workflowNewView.classList.remove("hidden");
  setChromeMode("team");
  stopMemberLogsPolling();
  activeWorkflowId = null;
  workflowBuilderDraft = null;
  document.getElementById("workflow-new-form")?.reset();
  workflowTemplateFilters.search = "";
  workflowTemplateFilters.app = "";
  const tplInput = document.getElementById("workflow-new-template");
  if (tplInput) tplInput.value = "";
  renderWorkflowTemplatePicker("");
  document.title = "New workflow · Team";
  document.querySelector("#workflow-new-form [name=name]")?.focus();
}

function openWorkflowBuilder(workflowId) {
  navigate(teamHash(`/workflows/${encodeURIComponent(workflowId)}`));
}

function readBuilderDraftFromDom() {
  if (!workflowBuilderDraft) return null;
  syncChromeFromAdvancedMirrors();
  const nameInput = document.getElementById("workflow-edit-name");
  const descInput = document.getElementById("workflow-edit-description");
  const membersSelect = document.getElementById("workflow-edit-members");
  const steps = (workflowBuilderDraft.steps || []).map((step) => {
    const nameEl = document.querySelector(`[data-step-name="${step.id}"]`);
    const typeEl = document.querySelector(`[data-step-type="${step.id}"]`);
    const name = nameEl ? String(nameEl.value || step.name) : step.name;
    const type = typeEl ? String(typeEl.value || step.type) : step.type;
    const config = { ...(step.config || {}) };
    document.querySelectorAll(`[data-step-config="${step.id}"]`).forEach((input) => {
      config[input.dataset.configKey] = input.value;
    });
    // Drop blank optional gates so saves don't keep empty `when: ""` clutter.
    if (config.when !== undefined && String(config.when).trim() === "") {
      delete config.when;
    }
    return { ...step, name, type, config };
  });
  const memberId = membersSelect ? String(membersSelect.value || "").trim() : "";
  workflowBuilderDraft = {
    ...workflowBuilderDraft,
    name: nameInput ? String(nameInput.value || workflowBuilderDraft.name) : workflowBuilderDraft.name,
    description: descInput
      ? String(descInput.value || "")
      : workflowBuilderDraft.description,
    members: memberId ? [memberId] : [],
    steps,
  };
  return workflowBuilderDraft;
}

async function saveWorkflowBuilder({ quiet = false } = {}) {
  const draft = readBuilderDraftFromDom();
  if (!draft) return;
  const base = activeWorkflowScope === "catalog" ? "/api/catalog/workflows" : "/api/workflows";
  const payload = await api(`${base}/${encodeURIComponent(draft.id)}`, {
    method: "PATCH",
    body: JSON.stringify({
      name: draft.name,
      description: draft.description,
      members: draft.members || [],
      // Only send inputs when the loaded draft has them, so a save never clears them.
      ...(draft.inputs !== undefined ? { inputs: draft.inputs } : {}),
      steps: draft.steps,
    }),
  });
  workflowBuilderDraft = {
    ...payload.workflow,
    steps: (payload.workflow.steps || []).map((s) => ({
      ...s,
      config: { ...(s.config || {}) },
    })),
  };
  const idx = state.workflows.findIndex((w) => w.id === draft.id);
  if (idx >= 0) state.workflows[idx] = payload.workflow;
  else state.workflows.push(payload.workflow);
  if (!quiet) toast("Workflow steps saved");
  renderWorkflowBuilder();
  syncWorkflowRunControls();
}

async function testWorkflowStepById(stepId) {
  if (testingWorkflowStepIds.has(stepId)) return;
  readBuilderDraftFromDom();
  const steps = workflowBuilderDraft.steps || [];
  const index = steps.findIndex((s) => s.id === stepId);
  let previous = readStepPrevObject(stepId);
  /** Full upstream outputs so {{steps.N…}} gates resolve when testing mid-chain. */
  const prior = {};
  for (let i = 0; i < index; i += 1) {
    const earlier = steps[i];
    const result = workflowStepTestResults[earlier.id];
    if (!result?.ok) continue;
    prior[earlier.id] = result.output ?? null;
    prior[String(i + 1)] = result.output ?? null;
  }
  if (!previous) {
    // Fall back to the previous step's last test output, so the chain is testable step by step.
    const prevStep = index > 0 ? steps[index - 1] : null;
    if (prevStep) {
      const prevResult = workflowStepTestResults[prevStep.id];
      if (!prevResult?.ok) {
        toast(`Test "${prevStep.name}" first so this step gets its output`, true);
        return;
      }
      previous = prevResult.output ?? null;
    }
  }
  const parsed = readRunInput();
  if (parsed.error) {
    toast(parsed.error, true);
    return;
  }
  const input = parsed.input;
  openStepInspector(stepId, "logs");
  if (workflowViewMode === "advanced" && advancedSelectedStepId === stepId) {
    advancedModalTab = "output";
  }
  testingWorkflowStepIds.add(stepId);
  renderWorkflowBuilder();
  try {
    await saveWorkflowBuilder();
    const payload = await api(
      `/api/workflows/${encodeURIComponent(activeWorkflowId)}/steps/${encodeURIComponent(stepId)}/test`,
      {
        method: "POST",
        body: JSON.stringify({
          previous,
          prior,
          input,
          member_id: workflowDefaultMemberId() || undefined,
        }),
      },
    );
    recordWorkflowStepRun(stepId, payload.result);
    // After the step finishes, land on Preview by default.
    openStepInspector(stepId, "preview");
    if (workflowViewMode === "advanced" && advancedSelectedStepId === stepId) {
      advancedModalTab = "output";
    }
    toast(payload.result?.ok ? "Step test passed" : "Step test failed", !payload.result?.ok);
  } finally {
    testingWorkflowStepIds.delete(stepId);
    renderWorkflowBuilder();
  }
}

async function runWorkflowById(workflowId) {
  // Another run already active — ignore. Same id may already be marked
  // in-flight by the Run button (during quiet save) before this call.
  if (workflowRunRequestActive) return;
  if (workflowRunInFlightId && workflowRunInFlightId !== workflowId) return;
  const parsed = readRunInput();
  if (parsed.error) {
    if (workflowRunInFlightId === workflowId) setWorkflowRunInFlight(null);
    toast(parsed.error, true);
    return;
  }
  const input = parsed.input;

  setWorkflowRunInFlight(workflowId);
  // Clear live display while a full run is in flight; saved history stays.
  if (activeWorkflowId === workflowId) {
    workflowStepTestResults = {};
    renderWorkflowBuilder();
    syncWorkflowRunControls();
  }
  workflowRunRequestActive = true;
  let recordedFromRun = false;
  try {
    const payload = await api(`/api/workflows/${encodeURIComponent(workflowId)}/run`, {
      method: "POST",
      body: JSON.stringify({
        input,
        member_id: workflowDefaultMemberId() || undefined,
      }),
    });
    const ok = payload.run?.ok !== false;
    toast(
      ok
        ? `Ran ${payload.run?.results?.length || 0} step(s) · ${payload.execution?.id}`
        : `Run stopped with errors · ${payload.execution?.id}`,
      !ok,
    );
    const stayOnBuilder = activeWorkflowId === workflowId && !workflowView.classList.contains("hidden");
    await refreshTeam();
    if (stayOnBuilder) {
      // Keep the builder open and append run results into saved step history.
      for (const result of payload.run?.results || []) {
        if (result?.step_id) recordWorkflowStepRun(result.step_id, result);
      }
      recordedFromRun = true;
      renderWorkflowBuilder();
      renderWorkflowExecutionPanel();
    } else {
      await showWorkflow(workflowId);
      recordedFromRun = true;
    }
  } finally {
    workflowRunRequestActive = false;
    if (workflowRunInFlightId === workflowId) setWorkflowRunInFlight(null);
    else syncWorkflowRunControls();
    // Restore selected saved runs if the request failed before recording.
    if (!recordedFromRun && activeWorkflowId === workflowId) {
      for (const stepId of Object.keys(workflowStepRunHistory)) {
        syncStepTestResultFromHistory(stepId);
      }
      renderWorkflowBuilder();
    }
  }
}

function renderExecutions() {
  if (!executionsEl) return;
  if (!state.executions.length) {
    executionsEl.innerHTML = `<p class="empty">No executions yet. Start a workflow to create one.</p>`;
    return;
  }
  executionsEl.innerHTML = state.executions
    .map(
      (ex) => `
      <article class="item exec-clickable" role="button" tabindex="0" data-execution-id="${escapeHtml(ex.id)}">
        <div class="item-title">
          <strong>${escapeHtml(ex.id)}</strong>
          <span class="badge ${escapeHtml(ex.status)}">${escapeHtml(ex.status)}</span>
        </div>
        <div class="meta">workflow ${escapeHtml(workflowLabel(ex.workflow_id))} · ${escapeHtml(ex.created_at)}</div>
        <div class="meta">${escapeHtml(ex.config_ref || "")}</div>
      </article>`,
    )
    .join("");
}

function renderTasks() {
  if (!tasksEl) return;
  if (!state.tasks.length) {
    tasksEl.innerHTML = `<p class="empty">No tasks assigned yet.</p>`;
    return;
  }
  tasksEl.innerHTML = state.tasks
    .map(
      (t) => `
      <article class="item">
        <div class="item-title">
          <strong>${escapeHtml(t.title)}</strong>
          <span class="badge ${escapeHtml(t.status)}">${escapeHtml(t.status)}</span>
        </div>
        <div class="meta">${escapeHtml(t.id)} · execution ${escapeHtml(t.execution_id)}</div>
        <div class="meta">member ${escapeHtml(t.member_id)}${
          t.delegate_to ? ` · delegate ${escapeHtml(t.delegate_to)}` : ""
        }${t.requested_by ? ` · from ${escapeHtml(t.requested_by)}` : ""}</div>
      </article>`,
    )
    .join("");
}

function syncTaskSelects() {
  if (!taskForm) return;
  fillSelect(
    document.getElementById("task-execution"),
    state.executions,
    (e) => e.id,
    (e) => `${e.id} (${workflowLabel(e.workflow_id)})`,
    false,
  );
  fillSelect(
    document.getElementById("task-member"),
    state.members,
    (e) => e.id,
    (e) => `${e.name} (${e.id})`,
    false,
  );
  fillSelect(
    document.getElementById("task-delegate"),
    state.members,
    (e) => e.id,
    (e) => `${e.name} (${e.id})`,
    true,
  );
}

async function loadTeamMembers() {
  const payload = await api("/api/members");
  state.members = payload.members || [];
  return state.members;
}

