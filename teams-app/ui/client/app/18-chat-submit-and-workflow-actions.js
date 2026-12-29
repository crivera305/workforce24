// 18-chat-submit-and-workflow-actions.js — Webhook workflow select, member chat submit, route hashes, workflow delete/duplicate, and listeners. (source lines 12531-13249; concatenated in filename order into /app.js)
function populateWebhookWorkflowSelect(workflows) {
  const sel = document.getElementById("emp-wh-wf-select");
  if (!sel) return;
  const list = workflows.length ? workflows : state.workflows || [];
  sel.innerHTML = list.length
    ? list.map((w) => `<option value="${escapeHtml(w.id)}">${escapeHtml(w.name)} (${escapeHtml(w.id)})</option>`).join("")
    : `<option value="">No workflows yet</option>`;
  sel.disabled = !list.length;
  updateWebhookWorkflowUi();
}

document.getElementById("emp-wh-wf-select")?.addEventListener("change", () => {
  updateWebhookWorkflowUi();
});

document.getElementById("emp-wh-wf-copy-url")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim();
  if (url && url.startsWith("http")) copyToClipboard(url, "workflow webhook URL");
});

document.getElementById("emp-wh-wf-copy-curl")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim();
  if (!url || !url.startsWith("http")) return;
  const raw = (document.getElementById("emp-wh-wf-body")?.value || "{}").replace(/\s+/g, " ").trim();
  const cmd = `curl -X POST "${url}" -H "Content-Type: application/json" -H "Authorization: Bearer ${document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER}" -d '${raw}'`;
  copyToClipboard(cmd, "workflow webhook curl");
});

document.getElementById("emp-wh-wf-try-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!memberWebhookIsEnabled()) {
    toast("Enable Member Webhook first.", true);
    return;
  }
  const url = document.getElementById("emp-wh-wf-url")?.textContent?.trim();
  if (!url || !url.startsWith("http")) return;
  const rawBody = document.getElementById("emp-wh-wf-body")?.value?.trim() || "{}";
  const secret = document.getElementById("emp-wh-secret")?.value?.trim() || "";
  const sendBtn = document.getElementById("emp-wh-wf-send-btn");
  const wrap = document.getElementById("emp-wh-wf-response-wrap");
  const statusEl = document.getElementById("emp-wh-wf-status-badge");
  const latencyEl = document.getElementById("emp-wh-wf-latency");
  const bodyEl = document.getElementById("emp-wh-wf-response-body");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = "Running…";
  }
  const started = performance.now();
  try {
    const headers = { "Content-Type": "application/json" };
    if (secret) headers["Authorization"] = `Bearer ${secret}`;
    const res = await fetch(url, { method: "POST", headers, body: rawBody });
    const elapsed = Math.round(performance.now() - started);
    const text = await res.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {}
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = `${res.status} ${res.statusText || (res.ok ? "OK" : "Error")}`;
      statusEl.className = `badge ${res.ok ? "running" : ""}`;
    }
    if (latencyEl) latencyEl.textContent = `${elapsed} ms`;
    if (bodyEl) bodyEl.textContent = formatted;
  } catch (err) {
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = "Network error";
      statusEl.className = "badge";
    }
    if (latencyEl) latencyEl.textContent = "";
    if (bodyEl) bodyEl.textContent = err.message || String(err);
  } finally {
    if (sendBtn) {
      sendBtn.disabled = !memberWebhookIsEnabled();
      sendBtn.textContent = "Send workflow request";
    }
  }
});

document.getElementById("emp-wh-copy-url")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-url")?.textContent?.trim();
  if (url) copyToClipboard(url, "webhook URL");
});

document.getElementById("emp-wh-copy-curl")?.addEventListener("click", () => {
  const url = document.getElementById("emp-wh-url")?.textContent?.trim();
  if (!url) return;
  const message = document.getElementById("emp-wh-message")?.value?.trim() || "Hello";
  const chatId = document.getElementById("emp-wh-chat-id")?.value?.trim();
  const payload = chatId ? { message, chat_id: chatId } : { message };
  const cmd = `curl -X POST "${url}" -H "Content-Type: application/json" -H "Authorization: Bearer ${document.getElementById("emp-wh-secret")?.value?.trim() || WH_SECRET_PLACEHOLDER}" -d '${JSON.stringify(payload)}'`;
  copyToClipboard(cmd, "curl command");
});

document.getElementById("emp-wh-try-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  if (!memberWebhookIsEnabled()) {
    toast("Enable Member Webhook first.", true);
    return;
  }
  const url = document.getElementById("emp-wh-url")?.textContent?.trim();
  if (!url) return;
  const message = document.getElementById("emp-wh-message")?.value?.trim() || "";
  const chatId = document.getElementById("emp-wh-chat-id")?.value?.trim() || "";
  const secret = document.getElementById("emp-wh-secret")?.value?.trim() || "";
  const sendBtn = document.getElementById("emp-wh-send-btn");
  const wrap = document.getElementById("emp-wh-response-wrap");
  const statusEl = document.getElementById("emp-wh-status-badge");
  const latencyEl = document.getElementById("emp-wh-latency");
  const bodyEl = document.getElementById("emp-wh-response-body");
  if (sendBtn) {
    sendBtn.disabled = true;
    sendBtn.textContent = "Sending…";
  }
  const started = performance.now();
  try {
    const headers = { "Content-Type": "application/json" };
    if (secret) headers["Authorization"] = `Bearer ${secret}`;
    const payload = chatId ? { message, chat_id: chatId } : { message };
    const res = await fetch(url, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
    });
    const elapsed = Math.round(performance.now() - started);
    const text = await res.text();
    let formatted = text;
    try {
      formatted = JSON.stringify(JSON.parse(text), null, 2);
    } catch {}
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = `${res.status} ${res.statusText || (res.ok ? "OK" : "Error")}`;
      statusEl.className = `badge ${res.ok ? "running" : ""}`;
    }
    if (latencyEl) latencyEl.textContent = `${elapsed} ms`;
    if (bodyEl) bodyEl.textContent = formatted;
  } catch (err) {
    if (wrap) wrap.classList.remove("hidden");
    if (statusEl) {
      statusEl.textContent = "Network error";
      statusEl.className = "badge";
    }
    if (latencyEl) latencyEl.textContent = "";
    if (bodyEl) bodyEl.textContent = err.message || String(err);
  } finally {
    if (sendBtn) {
      sendBtn.disabled = !memberWebhookIsEnabled();
      sendBtn.textContent = "Send test request";
    }
  }
});

document.getElementById("workflow-page-save")?.addEventListener("click", async () => {
  try {
    await saveWorkflowBuilder();
  } catch (err) {
    toast(err.message, true);
  }
});

document.getElementById("workflow-detail-id-copy")?.addEventListener("click", (event) => {
  const btn = event.currentTarget;
  const value = btn.dataset.copyText || "";
  if (!value) return;
  copyText(value).then(
    () => toast(`${btn.dataset.copyLabel || "Workflow ID"} copied`),
    () => toast("Could not copy", true),
  );
});
document.getElementById("workflow-page-run")?.addEventListener("click", async () => {
  if (!activeWorkflowId || isWorkflowRunInFlight()) return;
  setWorkflowRunInFlight(activeWorkflowId);
  try {
    await saveWorkflowBuilder({ quiet: true });
    toast("Running all steps…");
    await runWorkflowById(activeWorkflowId);
  } catch (err) {
    setWorkflowRunInFlight(null);
    toast(err.message, true);
  }
});

document.getElementById("workflow-builder-open-btn")?.addEventListener("click", () => {
  const draft = readBuilderDraftFromDom();
  const wf = draft || workflowBuilderDraft;
  if (!wf?.id) return;
  openBuilderForWorkflow({ id: wf.id, name: wf.name || wf.id });
});

document.querySelector(".wf-view-toggle")?.addEventListener("click", (event) => {
  const btn = event.target.closest("[data-wf-view]");
  if (!btn) return;
  const mode = btn.dataset.wfView === "advanced" ? "advanced" : "studio";
  if (mode === workflowViewMode) return;
  if (mode === "studio" && advancedSelectedStepId) {
    openStepInspector(advancedSelectedStepId);
  }
  setWorkflowViewMode(mode);
  if (mode === "studio" && advancedSelectedStepId) {
    requestAnimationFrame(() => {
      document
        .querySelector(`[data-step-id="${advancedSelectedStepId}"]`)
        ?.scrollIntoView({ behavior: "smooth", block: "center" });
    });
  }
});

document.getElementById("workflow-builder")?.addEventListener("click", async (event) => {
  const advSelect = event.target.closest("[data-adv-select]");
  if (advSelect) {
    const stepId = advSelect.dataset.advSelect;
    if (!stepId) return;
    if (advancedSelectedStepId === stepId) {
      closeAdvancedModal();
      return;
    }
    advancedSelectedStepId = stepId;
    advancedModalTab = "details";
    if (stepId !== "__trigger__") openStepInspector(stepId, "logs");
    renderWorkflowBuilder();
    scrollAdvancedStepIntoView(stepId);
    return;
  }

  const advModalTabBtn = event.target.closest("[data-wf-adv-modal-tab]");
  if (advModalTabBtn) {
    const next = advModalTabBtn.dataset.wfAdvModalTab === "output" ? "output" : "details";
    if (next !== advancedModalTab) {
      advancedModalTab = next;
      renderWorkflowBuilder();
    }
    return;
  }

  if (event.target.closest("[data-wf-adv-close-inspector]")) {
    closeAdvancedModal();
    return;
  }

  if (event.target.closest("#wf-add-input-row-adv")) {
    document.getElementById("wf-add-input-row")?.click();
    syncAdvancedChromeMirrors();
    return;
  }

  if (event.target.closest("#add-workflow-step")) {
    readBuilderDraftFromDom();
    const typeEl = document.getElementById("add-step-type");
    const type = typeEl?.value || sortedWorkflowStepTypes()[0]?.type;
    if (!type || !workflowBuilderDraft) return;
    const meta = stepTypeMeta(type);
    const id = newStepId(workflowBuilderDraft.steps);
    workflowBuilderDraft.steps = [
      ...(workflowBuilderDraft.steps || []),
      {
        id,
        name: meta.label,
        type,
        config: Object.fromEntries(
          (meta.fields || []).map((f) => [f.key, f.defaultValue ?? ""]),
        ),
      },
    ];
    await ensureWorkflowOptionsForFields(meta.fields);
    renderWorkflowBuilder();
    return;
  }

  const addStepPrevBtn = event.target.closest("[data-add-step-prev]");
  if (addStepPrevBtn) {
    const stepId = addStepPrevBtn.dataset.addStepPrev;
    const box = document.querySelector(`[data-step-prev-rows="${stepId}"]`);
    if (box) {
      const row = document.createElement("div");
      row.className = "wf-run-input-row";
      row.innerHTML = `
        <input type="text" class="wf-input-key" data-prev-key="${escapeHtml(stepId)}" placeholder="Field (e.g. text)" />
        <input type="text" class="wf-input-val" data-prev-val="${escapeHtml(stepId)}" placeholder="Sample value" />
        <button type="button" class="wf-icon-btn" data-remove-step-prev="${escapeHtml(stepId)}" title="Remove field">✕</button>
      `;
      box.appendChild(row);
      row.querySelector(".wf-input-key")?.focus();
      readStepPrevObject(stepId);
    }
    return;
  }

  const removeStepPrevBtn = event.target.closest("[data-remove-step-prev]");
  if (removeStepPrevBtn) {
    const stepId = removeStepPrevBtn.dataset.removeStepPrev;
    removeStepPrevBtn.closest(".wf-run-input-row")?.remove();
    readStepPrevObject(stepId);
    return;
  }

  const presetsBtn = event.target.closest("[data-toggle-presets]");
  if (presetsBtn) {
    event.preventDefault();
    const fieldWrap = presetsBtn.closest(".wf-field");
    const panel = fieldWrap?.querySelector(".wf-var-panel");
    if (panel) {
      const open = panel.classList.toggle("hidden") === false;
      presetsBtn.setAttribute("aria-expanded", open ? "true" : "false");
    }
    return;
  }

  const insertBtn = event.target.closest("[data-insert-token]");
  if (insertBtn) {
    event.preventDefault();
    const target = document.querySelector(
      `[data-step-config="${insertBtn.dataset.targetStep}"][data-config-key="${insertBtn.dataset.targetKey}"]`,
    );
    insertTextAtCursor(target, insertBtn.dataset.insertToken || "");
    return;
  }

  const inspectorTabBtn = event.target.closest("[data-wf-inspector-tab]");
  if (inspectorTabBtn) {
    const stepId =
      inspectorTabBtn.dataset.wfInspectorStep ||
      inspectorTabBtn.closest("[data-wf-inspector-for]")?.dataset.wfInspectorFor;
    if (stepId) {
      let tab = inspectorTabBtn.dataset.wfInspectorTab || "logs";
      if (tab === "output") tab = "preview";
      openStepInspector(stepId, tab);
      renderWorkflowBuilder();
    }
    return;
  }

  const toggleInspectorBtn = event.target.closest("[data-toggle-wf-inspector]");
  if (toggleInspectorBtn) {
    toggleStepInspector(toggleInspectorBtn.dataset.toggleWfInspector);
    renderWorkflowBuilder();
    return;
  }

  const closeInspectorBtn = event.target.closest("[data-close-wf-inspector]");
  if (closeInspectorBtn) {
    closeStepInspector(
      closeInspectorBtn.dataset.closeWfInspector ||
        closeInspectorBtn.closest("[data-wf-inspector-for]")?.dataset.wfInspectorFor,
    );
    renderWorkflowBuilder();
    return;
  }

  const openInspectorBtn = event.target.closest("[data-open-wf-inspector]");
  if (openInspectorBtn) {
    const tab = openInspectorBtn.dataset.wfInspectorTab || null;
    openStepInspector(openInspectorBtn.dataset.openWfInspector, tab);
    renderWorkflowBuilder();
    return;
  }

  const testBtn = event.target.closest("[data-test-step]");
  if (testBtn) {
    try {
      await testWorkflowStepById(testBtn.dataset.testStep);
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }

  const removeBtn = event.target.closest("[data-remove-step]");
  if (removeBtn) {
    readBuilderDraftFromDom();
    const stepId = removeBtn.dataset.removeStep;
    workflowBuilderDraft.steps = (workflowBuilderDraft.steps || []).filter((s) => s.id !== stepId);
    delete workflowStepTestResults[stepId];
    delete workflowStepRunHistory[stepId];
    delete workflowStepSelectedRunId[stepId];
    persistWorkflowStepRunHistory();
    renderWorkflowBuilder();
    return;
  }

  const upBtn = event.target.closest("[data-move-step-up]");
  const downBtn = event.target.closest("[data-move-step-down]");
  if (upBtn || downBtn) {
    readBuilderDraftFromDom();
    const stepId = (upBtn || downBtn).dataset.moveStepUp || (upBtn || downBtn).dataset.moveStepDown;
    const steps = [...(workflowBuilderDraft.steps || [])];
    const index = steps.findIndex((s) => s.id === stepId);
    if (index < 0) return;
    const swapWith = upBtn ? index - 1 : index + 1;
    if (swapWith < 0 || swapWith >= steps.length) return;
    [steps[index], steps[swapWith]] = [steps[swapWith], steps[index]];
    workflowBuilderDraft.steps = steps;
    renderWorkflowBuilder();
  }
});

document.getElementById("workflow-builder")?.addEventListener("change", (event) => {
  const runSelect = event.target.closest("[data-step-run-select]");
  if (!runSelect) return;
  const stepId = runSelect.dataset.stepRunSelect;
  const runId = runSelect.value;
  if (!stepId || !runId) return;
  selectWorkflowStepRun(stepId, runId);
  openStepInspector(stepId, getStepInspectorTab(stepId) || "preview");
  if (workflowViewMode === "advanced" && advancedSelectedStepId === stepId) {
    advancedModalTab = "output";
  }
  renderWorkflowBuilder();
});

document.getElementById("workflow-builder")?.addEventListener("input", (event) => {
  const prevInput = event.target.closest("[data-prev-key], [data-prev-val]");
  if (!prevInput) return;
  const stepId = prevInput.dataset.prevKey || prevInput.dataset.prevVal;
  if (stepId) readStepPrevObject(stepId);
});

document.getElementById("workflow-builder")?.addEventListener("dragstart", (event) => {
  const chip = event.target.closest("[data-insert-token]");
  if (!chip || !event.dataTransfer) return;
  event.dataTransfer.setData("text/plain", chip.dataset.insertToken || "");
  event.dataTransfer.effectAllowed = "copy";
});

document.getElementById("workflow-builder")?.addEventListener("change", async (event) => {
  const configSelect = event.target.closest("[data-step-config][data-config-key]");
  if (configSelect && workflowBuilderDraft) {
    readBuilderDraftFromDom();
    const stepId = configSelect.dataset.stepConfig;
    const key = configSelect.dataset.configKey;
    const step = (workflowBuilderDraft.steps || []).find((s) => s.id === stepId);
    if (step && key === "provider") {
      const provider =
        String(step.config?.provider || "").trim() || memberDefaultProviderForWorkflow();
      step.config = { ...(step.config || {}), model: "" };
      await ensureWorkflowAiModels(provider, true);
      renderWorkflowBuilder();
      return;
    }
  }

  const typeSelect = event.target.closest("[data-step-type]");
  if (!typeSelect || !workflowBuilderDraft) return;
  readBuilderDraftFromDom();
  const stepId = typeSelect.dataset.stepType;
  const step = (workflowBuilderDraft.steps || []).find((s) => s.id === stepId);
  if (!step) return;
  const meta = stepTypeMeta(step.type);
  step.name = meta.label;
  const nextConfig = {};
  for (const field of meta.fields || []) {
    nextConfig[field.key] = step.config?.[field.key] ?? field.defaultValue ?? "";
  }
  step.config = nextConfig;
  await ensureWorkflowOptionsForFields(meta.fields);
  if ((meta.fields || []).some((f) => f.options === "ai-models" || f.options === "ai-providers")) {
    const provider =
      String(step.config?.provider || "").trim() || memberDefaultProviderForWorkflow();
    await ensureWorkflowAiModels(provider);
  }
  renderWorkflowBuilder();
});

document.body.addEventListener("click", async (event) => {
  if (event.target.closest("[data-onboarding-continue]")) {
    event.preventDefault();
    finishOnboardingAndContinue();
    return;
  }
  const btn = event.target.closest("[data-start-workflow]");
  if (!btn) return;
  // Member detail pages still use Start execution → full run when steps exist.
  try {
    await runWorkflowById(btn.dataset.startWorkflow);
  } catch (err) {
    toast(err.message, true);
  }
});

document.querySelectorAll("[data-chat-scope]").forEach((btn) => {
  btn.addEventListener("click", () => {
    setMemberChatScope(btn.getAttribute("data-chat-scope")).catch((err) => toast(err.message, true));
  });
});

document.getElementById("new-chat-btn").addEventListener("click", () => {
  if (!activeMemberId || chatBusy) return;
  if (typeof memberDictationCancel === "function") memberDictationCancel();
  setMemberChatViewMode("home");
  if (activeMemberSection !== "chat") {
    navigate(teamHash(`${memberBasePath()}/${activeMemberId}/chat`));
  } else {
    syncMemberChatUrl(null);
  }
  closeMemberSidebarDrawer();
  setTimeout(() => document.getElementById("mw-hero-input")?.focus(), 40);
});

document.getElementById("chat-list")?.addEventListener("click", handleMemberChatListClick);
document.getElementById("exec-chat-list")?.addEventListener("click", handleMemberChatListClick);
document.getElementById("mw-chat-list-main")?.addEventListener("click", handleMemberChatListClick);

async function submitMemberChatText(rawMessage, pendingAttachments = [], attachmentScope = "thread") {
  if (typeof memberDictationCancel === "function") memberDictationCancel();
  const ctx = currentChatContext();
  if (!ctx.memberId || chatBusy) return;
  let message = typeof rawMessage === "string" ? rawMessage : String(rawMessage ?? "");
  // Browser automation can sometimes leave a literal "undefined" prefix in the
  // textarea value. Strip it so we don't send it as user content.
  if (message.startsWith("undefined")) {
    message = message.slice("undefined".length);
  }
  message = message.trim();
  const pending = Array.isArray(pendingAttachments) ? pendingAttachments.slice() : [];
  if (!message && !pending.length) return;

  let attachments = [];
  if (pending.length) {
    try {
      await Promise.all(pending.map((item) => item.promise || Promise.resolve()));
      const failed = pending.find((item) => item.status !== "ready" || !item.attachment);
      if (failed) throw new Error(failed.error || `Could not upload ${failed.name}.`);
      attachments = pending.map((item) => item.attachment);
    } catch (err) {
      toast(err?.message || "Image upload failed", true);
      return;
    }
  }

  let chatId = ctx.chatId;
  if (!chatId) {
    try {
      chatId = await ensureChatThreadForContext(ctx);
    } catch (err) {
      toast(err?.message || "Could not start a new chat.", true);
      return;
    }
  }
  if (!chatId) return;

  const input = document.getElementById("chat-input");
  const sendBtn = document.getElementById("chat-send");
  const form = document.getElementById("chat-form");
  memberVoiceStop();
  chatBusy = true;
  memberChatExpandedTool = null;
  appendOptimisticChatTurn(message, pending);
  form?.classList.add("busy");
  if (sendBtn) {
    sendBtn.disabled = true;
  }
  if (input) input.disabled = true;
  try {
    const result = await streamMemberChatMessage(
      ctx.memberId,
      chatId,
      message,
      (ev) => {
        if (ev.type === "tool_call" && ev.tool_call) {
          upsertLiveChatTool(ev.tool_call);
        } else if (ev.type === "text_delta" && ev.delta) {
          appendLiveChatTextDelta(ev.delta);
        }
      },
      attachments,
    );
    memberChatLiveTools = [];
    memberChatLiveText = "";
    memberChatLastError = null;
    renderChatMessages(result.chat.messages || []);
    clearSentChatPendingAttachments(attachmentScope, pending);
    memberVoiceMaybeAutoSpeakReply(ctx.memberId, result.chat.messages || []);
    if (activeMemberId === ctx.memberId) {
      const detail = await api(`/api/members/${encodeURIComponent(ctx.memberId)}`);
      renderChatList(detail.chats || []);
      syncMemberWorkspaceTopbar();
    } else if (result.chat) {
      const cached = (Array.isArray(memberChatsCache) ? memberChatsCache : []).find(
        (c) => c.id === result.chat.id,
      );
      if (cached) {
        cached.title = result.chat.title || cached.title;
        cached.updated_at = result.chat.updated_at || cached.updated_at;
      }
    }
    if (typeof syncChatPopoutHeader === "function") syncChatPopoutHeader();
  } catch (err) {
    clearChatThinking();
    memberChatLiveTools = [];
    memberChatLiveText = "";
    const msg = err?.message || "Member chat request failed";
    memberChatLastError = { message: msg, retryText: message };
    if (ctx.memberId && chatId) {
      await api(
        `/api/members/${encodeURIComponent(ctx.memberId)}/chats/${encodeURIComponent(chatId)}`,
      )
        .then((full) => {
          if (full?.chat?.messages) {
            memberChatMessagesCache = full.chat.messages;
          }
        })
        .catch((err) => {
          console.warn("[member-chat] failed to reload chat after error:", err);
        });
    }
    renderChatMessages(memberChatMessagesCache);
    toast(msg, true);
  } finally {
    chatBusy = false;
    form?.classList.remove("busy");
    if (sendBtn) {
      sendBtn.disabled = false;
    }
    if (input) {
      input.disabled = false;
      syncComposerSendReady(input, sendBtn);
      input.focus();
    }
  }
}

document.getElementById("chat-messages")?.addEventListener("click", (event) => {
  const target = event.target instanceof Element ? event.target : null;
  if (!target) return;

  if (target.closest("#chat-retry-btn")) {
    const retryText = memberChatLastError?.retryText;
    if (retryText) {
      submitMemberChatText(retryText);
    }
    return;
  }

  const pill = target.closest(".chat-tool-pill");
  if (pill) {
    const scopeKey = pill.dataset.chatToolScope || "";
    const idx = Number(pill.dataset.chatToolIdx);
    if (!scopeKey || !Number.isInteger(idx)) return;
    if (
      memberChatExpandedTool &&
      memberChatExpandedTool.scopeKey === scopeKey &&
      memberChatExpandedTool.idx === idx
    ) {
      memberChatExpandedTool = null;
    } else {
      memberChatExpandedTool = { scopeKey, idx };
    }
    if (scopeKey === "live") {
      renderChatLiveTools();
    } else {
      renderChatMessages(memberChatMessagesCache);
    }
  }
});

document.getElementById("detail-analytics")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-open-analytics-turn]");
  if (!btn || !activeMemberId) return;
  const chatId = btn.dataset.chatId;
  const messageAt = btn.dataset.messageAt || null;
  if (!chatId) return;
  try {
    await openMemberChatThread(chatId, messageAt);
  } catch (err) {
    toast(err.message, true);
  }
});

wireChatComposerAttachments("thread");

document.getElementById("chat-input")?.addEventListener("input", () => {
  syncComposerSendReady(document.getElementById("chat-input"), document.getElementById("chat-send"));
});

document.getElementById("chat-form").addEventListener("submit", async (event) => {
  event.preventDefault();
  if (typeof memberDictationCancel === "function") memberDictationCancel();
  const ctx = currentChatContext();
  if (!ctx.memberId || chatBusy) return;
  const input = document.getElementById("chat-input");
  const raw = input.value;
  const pending = chatPendingAttachments.thread.slice();
  if (!raw.trim() && !pending.length) {
    input.focus();
    return;
  }
  if (pending.length) {
    try {
      await readyChatPendingAttachments("thread");
    } catch (err) {
      toast(err?.message || "Image upload failed", true);
      return;
    }
  }
  input.value = "";
  syncComposerSendReady(input, document.getElementById("chat-send"));
  await submitMemberChatText(raw, pending, "thread");
});

document.getElementById("chat-input").addEventListener("keydown", (event) => {
  if (handleMemberSlashMenuKeydown(event)) return;
  if (event.key === "Enter" && !event.shiftKey) {
    event.preventDefault();
    document.getElementById("chat-form").requestSubmit();
  }
});


// HubSpot Sidebar navigation links
// Workspace links need a team. On Super Admin there is none selected, so open the default one.
function workspaceHashFor(rest = "") {
  const teamId = activeTeamId || defaultTeamId || teamList[0]?.id || null;
  return teamId ? `/team/${encodeURIComponent(teamId)}${rest}` : "/admin";
}

document.getElementById("hs-nav-home")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/home"));
});

document.getElementById("hs-nav-builder")?.addEventListener("click", (e) => {
  e.preventDefault();
  // Builder is an ambient tool drawer available on every page, not its own route.
  toggleBuilder();
});

document.getElementById("hs-nav-members")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/members"));
});

document.getElementById("hs-nav-workflows")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/workflows"));
});

document.getElementById("hs-nav-executions")?.addEventListener("click", (e) => {
  e.preventDefault();
  workspaceExecFilters.day = "";
  navigate(workspaceHashFor("/executions"));
});

document.getElementById("hs-nav-schedules")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/schedules"));
});

document.getElementById("hs-nav-onboarding")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/onboarding"));
});

document.getElementById("dash-open-onboarding")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/onboarding"));
});

document.getElementById("dash-add-app")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/apps/install"));
});

document.getElementById("hs-nav-users")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/users"));
});

document.getElementById("hs-nav-marketplace")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/marketplace"));
});

document.getElementById("hs-nav-settings")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/settings"));
});

document.getElementById("hs-nav-files")?.addEventListener("click", (e) => {
  e.preventDefault();
  navigate(workspaceHashFor("/files"));
});

function goToWorkspaceExecutions() {
  workspaceExecFilters.day = "";
  navigate(workspaceHashFor("/executions"));
}

function applyWorkspaceExecDayFilter(dateKey, { status = "" } = {}) {
  const day = String(dateKey || "").trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return;
  const onExecutionsPage = Boolean(executionsViewEl && !executionsViewEl.classList.contains("hidden"));
  const sameDay = onExecutionsPage && workspaceExecFilters.day === day;
  if (status) {
    // Error heatmap: clicking the same error day clears both the day and error filter.
    if (sameDay && workspaceExecFilters.status === status) {
      workspaceExecFilters.day = "";
      workspaceExecFilters.status = "";
    } else {
      workspaceExecFilters.day = day;
      workspaceExecFilters.status = status;
    }
  } else if (sameDay) {
    workspaceExecFilters.day = "";
  } else {
    workspaceExecFilters.day = day;
  }
  hideContribTooltip();
  resetTablePage("ws-exec");
  setWorkspaceExecTab("details");
  if (onExecutionsPage) {
    const source = workspaceExecutionsCache.length ? workspaceExecutionsCache : state.executions || [];
    renderExecutionContributionGraph(source);
    renderWorkspaceExecutions(source);
    return;
  }
  navigate(workspaceHashFor("/executions"));
}

