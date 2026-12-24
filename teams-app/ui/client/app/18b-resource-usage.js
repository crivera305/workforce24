// 18b-resource-usage.js — Shared rendering for Knowledge Base and Memory usage analytics (searches, search hits, and references).

function resourceUsageItemKey(resourceType, target) {
  const scope = target?.scope === "member" ? "member" : "team";
  const memberId = scope === "member" ? target.member_id || target.memberId || "" : "";
  const location =
    resourceType === "knowledge"
      ? target.path || target.id || ""
      : target.id || target.path || "";
  return `${scope}:${memberId}:${location}`;
}

function resourceUsageItemMap(summary) {
  const map = new Map();
  const items = Array.isArray(summary?.items) ? summary.items : [];
  for (const item of items) {
    if (item && item.key) map.set(item.key, item);
  }
  return map;
}

function resourceUsageItemForSummary(summary, resourceType, target) {
  if (!summary || !Array.isArray(summary.items)) return null;
  const key = resourceUsageItemKey(resourceType, target);
  return summary.items.find((item) => item && item.key === key) || null;
}

function resourceUsageTierHtml(item) {
  if (item.scope === "team") return `<span class="kb-badge kb-badge-team">Team</span>`;
  const owner = item.member_name || kbMemberName(item.member_id) || item.member_id || "Member";
  return `<span class="kb-badge kb-badge-member" title="Private to ${escapeHtml(owner)}">Member</span>`;
}

function resourceUsageLocation(item, resourceType) {
  const location = resourceType === "knowledge" ? item.path || "" : item.id || "";
  if (item.scope === "member") {
    const owner = item.member_name || kbMemberName(item.member_id) || item.member_id || "Member";
    return `${owner}${location ? ` · ${location}` : ""}`;
  }
  return location || (resourceType === "memory" ? "Shared memory" : "Team knowledge");
}

function resourceUsageInlineHtml(usage) {
  if (!usage) return `<span class="kb-usage-inline is-unused">No usage yet</span>`;
  const refs = Number(usage.references) || 0;
  const hits = Number(usage.impressions) || 0;
  const opRefs = Number(usage.operator_references) || 0;
  const opHits = Number(usage.operator_impressions) || 0;
  const pills = [];
  if (refs || hits) {
    pills.push(
      `<span class="kb-usage-pill" title="Explicit references by member agents">Refs ${refs}</span>`,
    );
    pills.push(
      `<span class="kb-usage-pill" title="Times returned in member-agent search results">Hits ${hits}</span>`,
    );
  }
  if (opRefs || opHits) {
    pills.push(
      `<span class="kb-usage-pill is-operator" title="Portal previews and retrieval-test hits (not counted as member usage)">Portal ${opRefs + opHits}</span>`,
    );
  }
  if (!pills.length) return `<span class="kb-usage-inline is-unused">No usage yet</span>`;
  const tips = [];
  if (usage.last_referenced_at) {
    tips.push(`Last referenced ${kbFormatDate(usage.last_referenced_at)}`);
  }
  if (usage.last_searched_at) {
    tips.push(`Last seen in search ${kbFormatDate(usage.last_searched_at)}`);
  }
  return `<span class="kb-usage-inline" title="${escapeHtml(tips.join(" · "))}">${pills.join("")}</span>`;
}

function resourceUsageSourceHtml(item, fallbackLabel) {
  if (item.source === "agent") {
    const name =
      item.actor_name ||
      (item.actor_member_id ? kbMemberName(item.actor_member_id) : "") ||
      "Member agent";
    return `<span class="usage-source usage-source-agent">${escapeHtml(name)}</span>`;
  }
  return `<span class="usage-source usage-source-operator">${escapeHtml(fallbackLabel || "Portal test")}</span>`;
}

function resourceUsageSummaryHtml(summary, options = {}) {
  const resourceType = options.resourceType === "memory" ? "memory" : "knowledge";
  const plural = resourceType === "memory" ? "memories" : "documents";
  const singular = resourceType === "memory" ? "memory" : "document";
  const totals = summary?.totals || {};
  const items = Array.isArray(summary?.items) ? summary.items : [];
  const recentSearches = Array.isArray(summary?.recent_searches) ? summary.recent_searches : [];
  const recentReferences = Array.isArray(summary?.recent_references) ? summary.recent_references : [];
  const agentSearches = Number(totals.agent_searches) || 0;
  const operatorSearches = Number(totals.operator_searches) || 0;
  const agentReferences = Number(totals.agent_references) || 0;
  const operatorReferences = Number(totals.operator_references) || 0;
  const zeroResult = Number(totals.zero_result_searches) || 0;
  const uniqueMembers = Number(totals.unique_members) || 0;
  const portalTotal = operatorSearches + operatorReferences;
  const topItem = items[0];

  const kpis = `
    <div class="usage-kpis">
      <div class="usage-kpi">
        <span class="usage-kpi-label">Agent searches</span>
        <strong class="usage-kpi-value">${agentSearches}</strong>
        <span class="usage-kpi-sub meta">${zeroResult} with no results</span>
      </div>
      <div class="usage-kpi">
        <span class="usage-kpi-label">Agent references</span>
        <strong class="usage-kpi-value">${agentReferences}</strong>
        <span class="usage-kpi-sub meta">Explicit reads by members</span>
      </div>
      <div class="usage-kpi">
        <span class="usage-kpi-label">Active members</span>
        <strong class="usage-kpi-value">${uniqueMembers}</strong>
        <span class="usage-kpi-sub meta">Searched or referenced</span>
      </div>
      <div class="usage-kpi">
        <span class="usage-kpi-label">Most useful ${singular}</span>
        <strong class="usage-kpi-value usage-kpi-item">${topItem ? escapeHtml(topItem.name) : "—"}</strong>
        <span class="usage-kpi-sub meta">${
          topItem
            ? `${Number(topItem.references) || 0} references · ${Number(topItem.impressions) || 0} search hits`
            : "No member usage yet"
        }</span>
      </div>
    </div>
  `;

  const noteParts = [
    `Every member search query, each ${singular} returned in results, and every explicit ${singular} reference is tracked.`,
  ];
  if (portalTotal > 0) {
    noteParts.push(
      `Portal activity (${operatorSearches} retrieval test${operatorSearches === 1 ? "" : "s"}, ${operatorReferences} preview${operatorReferences === 1 ? "" : "s"}) is tracked separately and not counted as member usage.`,
    );
  }

  const rankHead = `
    <div class="usage-rank-head" aria-hidden="true">
      <span>#</span>
      <span>${resourceType === "memory" ? "Memory" : "Document"}</span>
      <span>Tier</span>
      <span>Search hits</span>
      <span>References</span>
      <span>Members</span>
      <span>Last used</span>
    </div>
  `;
  const rankRows = items
    .slice(0, 15)
    .map((item, index) => {
      const lastUsed = item.last_referenced_at || item.last_searched_at || "";
      return `
        <div class="usage-rank-row">
          <span class="usage-rank-num">${index + 1}</span>
          <div class="usage-item-main">
            <span class="usage-item-name">${escapeHtml(item.name || "Untitled")}</span>
            <span class="usage-item-loc meta">${escapeHtml(resourceUsageLocation(item, resourceType))}</span>
          </div>
          <div class="usage-item-tier">${resourceUsageTierHtml(item)}</div>
          <div class="usage-stat"><strong>${Number(item.impressions) || 0}</strong><span class="meta">hits</span></div>
          <div class="usage-stat"><strong>${Number(item.references) || 0}</strong><span class="meta">refs</span></div>
          <div class="usage-stat"><strong>${Number(item.unique_members) || 0}</strong><span class="meta">members</span></div>
          <div class="usage-last meta">${lastUsed ? escapeHtml(kbFormatDate(lastUsed)) : "—"}</div>
        </div>
      `;
    })
    .join("");
  const rankSection = items.length
    ? `<div class="usage-rank-list">${rankHead}${rankRows}</div>`
    : `<div class="usage-empty"><strong>No member usage yet</strong><p class="meta">When member agents search or reference ${plural}, they appear here ranked by usefulness.</p></div>`;

  const searchRows = recentSearches
    .map((search) => {
      const hits = Array.isArray(search.top_hits) ? search.top_hits : [];
      const top = hits[0];
      const topLabel =
        search.result_count === 0
          ? "No matching results"
          : top
            ? `${top.name}${hits.length > 1 ? ` +${hits.length - 1} more` : ""}`
            : `${search.result_count} result${search.result_count === 1 ? "" : "s"}`;
      return `
        <div class="usage-activity-row">
          <span class="usage-activity-time meta">${escapeHtml(kbFormatDate(search.at))}</span>
          <div class="usage-activity-main">
            <span class="usage-activity-title">${escapeHtml(search.query || "(empty query)")}</span>
            <span class="usage-activity-sub meta">${escapeHtml(topLabel)}</span>
          </div>
          <span class="usage-activity-result ${search.result_count === 0 ? "is-zero" : ""}">${search.result_count} result${search.result_count === 1 ? "" : "s"}</span>
          ${resourceUsageSourceHtml(search, "Retrieval test")}
        </div>
      `;
    })
    .join("");
  const searchSection = recentSearches.length
    ? `<div class="usage-activity-list">${searchRows}</div>`
    : `<div class="usage-empty"><p class="meta">No searches tracked yet.</p></div>`;

  const referenceRows = recentReferences
    .map((ref) => {
      const itemLike = {
        scope: ref.scope,
        member_id: ref.member_id,
        path: ref.path,
        id: ref.id,
        member_name: null,
      };
      return `
        <div class="usage-activity-row">
          <span class="usage-activity-time meta">${escapeHtml(kbFormatDate(ref.at))}</span>
          <div class="usage-activity-main">
            <span class="usage-activity-title">${escapeHtml(ref.name || "Untitled")}</span>
            <span class="usage-activity-sub meta">${escapeHtml(resourceUsageLocation(itemLike, resourceType))}</span>
          </div>
          ${resourceUsageSourceHtml(ref, "Portal preview")}
        </div>
      `;
    })
    .join("");
  const referenceSection = recentReferences.length
    ? `<div class="usage-activity-list">${referenceRows}</div>`
    : `<div class="usage-empty"><p class="meta">No references tracked yet.</p></div>`;

  return `
    <div class="usage-dashboard">
      ${kpis}
      <p class="usage-note meta">${escapeHtml(noteParts.join(" "))}</p>
      <section class="usage-section" aria-label="Most useful ${plural}">
        <div class="usage-section-head">
          <div>
            <h3>Most useful ${plural}</h3>
            <p class="meta">Ranked by agent references (weighted ×5) plus search-result hits. Unused ${plural} stay at the bottom or have no entries yet.</p>
          </div>
        </div>
        ${rankSection}
      </section>
      <div class="usage-two-col">
        <section class="usage-section" aria-label="Recent searches">
          <div class="usage-section-head">
            <div>
              <h3>Recent searches</h3>
              <p class="meta">What members asked, and the top ${singular} returned.</p>
            </div>
          </div>
          ${searchSection}
        </section>
        <section class="usage-section" aria-label="Recent references">
          <div class="usage-section-head">
            <div>
              <h3>Recent references</h3>
              <p class="meta">Specific ${plural} read or previewed.</p>
            </div>
          </div>
          ${referenceSection}
        </section>
      </div>
    </div>
  `;
}
