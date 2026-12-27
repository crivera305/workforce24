// 19d2-kb-retrieval.js — Knowledge Base usage analytics, retrieval tester, and tab switching.
async function loadKnowledgeUsage() {
  if (!activeTeamId) return;
  const token = ++kbState.usageToken;
  const teamId = activeTeamId;
  kbState.usageLoading = true;
  kbState.usageError = "";
  kbRenderUsage();
  try {
    const summary = await api("/api/knowledge-base/usage");
    if (token !== kbState.usageToken || teamId !== activeTeamId) return;
    kbState.usage = summary;
  } catch (err) {
    if (token !== kbState.usageToken) return;
    kbState.usageError = err.message || "Could not load usage.";
  } finally {
    if (token === kbState.usageToken) {
      kbState.usageLoading = false;
      if (kbState.listing) kbRenderDocList();
      kbRenderUsage();
    }
  }
}

function kbRenderUsage() {
  const host = kbEl("kb-usage-summary");
  if (!host) return;
  if (kbState.usageLoading && !kbState.usage) {
    host.innerHTML = `<div class="kb-empty"><p class="meta">Loading usage analytics…</p></div>`;
    return;
  }
  if (kbState.usageError && !kbState.usage) {
    host.innerHTML = `<div class="kb-empty"><strong>Could not load usage</strong><p class="meta">${escapeHtml(kbState.usageError)}</p></div>`;
    return;
  }
  if (!kbState.usage) {
    host.innerHTML = `<div class="kb-empty"><p class="meta">No usage analytics yet.</p></div>`;
    return;
  }
  host.innerHTML = resourceUsageSummaryHtml(kbState.usage, { resourceType: "knowledge" });
}

/* -------------------------------------------------------------------------- */
/* Retrieval test                                                             */
/* -------------------------------------------------------------------------- */

function kbRenderRetrievalResults() {
  const host = kbEl("kb-retrieval-results");
  if (!host) return;
  const stateR = kbState.retrieval;
  if (stateR.loading) {
    host.innerHTML = `<p class="meta kb-retrieval-placeholder">Searching knowledge base…</p>`;
    return;
  }
  if (stateR.error) {
    host.innerHTML = `<p class="kb-form-error">${escapeHtml(stateR.error)}</p>`;
    return;
  }
  if (!stateR.ran || !stateR.results) {
    host.innerHTML = `
      <div class="kb-retrieval-placeholder">
        <strong>See what your agents can retrieve</strong>
        <p class="meta">Try queries like <button type="button" class="kb-example-query" data-kb-example="refund policy">refund policy</button>, <button type="button" class="kb-example-query" data-kb-example="onboarding checklist">onboarding checklist</button>, or <button type="button" class="kb-example-query" data-kb-example="pricing">pricing</button>.</p>
      </div>
    `;
    return;
  }
  const hits = Array.isArray(stateR.results.hits) ? stateR.results.hits : [];
  if (!hits.length) {
    host.innerHTML = `
      <div class="kb-retrieval-placeholder">
        <strong>No matching documents</strong>
        <p class="meta">No accessible documents matched "${escapeHtml(stateR.query || "")}". Try broader keywords or upload the document first.</p>
      </div>
    `;
    return;
  }
  host.innerHTML = `
    <div class="kb-retrieval-summary meta">${hits.length} result${hits.length === 1 ? "" : "s"} for "${escapeHtml(stateR.query || "")}"</div>
    <div class="kb-hit-list">
      ${hits
        .map((hit) => {
          const scope = hit.scope;
          const memberId = hit.member_id || "";
          return `
          <article class="kb-hit">
            <div class="kb-hit-head">
              ${kbFileIconHtml(hit.file_type)}
              <div class="kb-hit-title">
                <button type="button" class="kb-hit-name" data-kb-preview data-kb-scope="${escapeHtml(scope)}" data-kb-member="${escapeHtml(memberId)}" data-kb-path="${escapeHtml(hit.path)}">${escapeHtml(hit.name)}</button>
                <span class="meta">${escapeHtml(hit.path)} · updated ${escapeHtml(kbFormatDate(hit.updated_at))}</span>
              </div>
              <div class="kb-hit-badges">
                ${kbTierBadgeHtml(scope, memberId, hit.member_name)}
                <span class="kb-hit-score" title="Relevance score">score ${Math.round(hit.score)}</span>
              </div>
            </div>
            <p class="kb-hit-snippet">${escapeHtml(hit.snippet || "No text preview available.")}</p>
          </article>
        `;
        })
        .join("")}
    </div>
  `;
}

async function kbRunRetrieval(queryOverride) {
  const queryInput = kbEl("kb-retrieval-query");
  const scopeSelect = kbEl("kb-retrieval-scope");
  const memberSelect = kbEl("kb-retrieval-member");
  const query = String(queryOverride ?? queryInput?.value ?? "").trim();
  if (queryInput && queryOverride !== undefined) queryInput.value = query;
  if (!query) {
    toast("Enter a question or keywords to test retrieval.", true);
    queryInput?.focus();
    return;
  }
  const scope = scopeSelect?.value || "all";
  const memberId = memberSelect?.value || "";
  if (scope === "member" && !memberId) {
    toast("Select a member to test member-only retrieval.", true);
    return;
  }
  kbState.retrieval = { results: null, loading: true, error: "", ran: true, query };
  kbRenderRetrievalResults();
  try {
    const result = await api("/api/knowledge-base/retrieve", {
      method: "POST",
      body: JSON.stringify({
        query,
        scope,
        member_id: memberId || undefined,
        limit: 10,
      }),
    });
    kbState.retrieval = {
      results: result,
      loading: false,
      error: "",
      ran: true,
      query: result.query || query,
    };
  } catch (err) {
    kbState.retrieval = { results: null, loading: false, error: err.message, ran: true, query };
  }
  kbRenderRetrievalResults();
  loadKnowledgeUsage();
}

function kbSwitchTab(tab) {
  kbState.tab = tab === "retrieval" || tab === "usage" ? tab : "sources";
  kbApplyTabVisibility();
  if (kbState.tab === "retrieval") {
    kbSyncMembers();
    kbRenderRetrievalResults();
    kbEl("kb-retrieval-query")?.focus();
  }
  if (kbState.tab === "usage") {
    loadKnowledgeUsage();
  }
}

