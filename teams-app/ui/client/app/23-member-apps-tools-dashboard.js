// 23-member-apps-tools-dashboard.js — Member → Apps & Tools operational dashboard.
// Catalog constants, tool labels, and call-mapping helpers live in 00-member-apps-tools-catalog.js.

function classifyMemberAppToolCall(app, callName) {
  const lower = String(callName || "").toLowerCase();
  const tools = Array.isArray(app?.tools) ? app.tools : [];
  if (!tools.length) return null;
  const rules = MEMBER_TOOL_CALL_RULES[app.id] || [];
  for (const [pattern, toolId] of rules) {
    if (pattern.test(lower) && tools.includes(toolId)) return toolId;
  }
  const appPrefix = String(app.id || "").toLowerCase();
  const suffix = lower.startsWith(appPrefix)
    ? lower.slice(appPrefix.length).replace(/^[_:.\-/]+/, "")
    : lower;
  const normSuffix = memberAppsToolsNormalize(suffix);
  for (const toolId of tools) {
    const tail = String(toolId).toLowerCase().includes(".")
      ? String(toolId).toLowerCase().slice(String(toolId).toLowerCase().indexOf(".") + 1)
      : String(toolId).toLowerCase();
    const normTail = memberAppsToolsNormalize(tail);
    if (!normTail || !normSuffix) continue;
    if (normSuffix === normTail || normSuffix.includes(normTail) || normTail.includes(normSuffix)) {
      return toolId;
    }
  }
  if (tools.length === 1) return tools[0];
  return null;
}

function classifyMemberWorkspaceToolCall(callName) {
  const lower = String(callName || "").toLowerCase().trim();
  const def = MEMBER_WORKSPACE_TOOL_DEFS.find((item) => item.match.test(lower));
  return def ? def.id : null;
}

function classifyMemberToolCall(apps, call) {
  let app = apps.find((item) => item.id === call.app_id) || null;
  if (!app) {
    const lower = String(call.name || "").toLowerCase();
    app =
      apps.find(
        (item) =>
          lower === item.id ||
          lower.startsWith(`${item.id}_`) ||
          lower.startsWith(`${item.id}.`) ||
          lower.startsWith(`${item.id}:`),
      ) || null;
  }
  if (app) {
    return { app_id: app.id, tool_id: classifyMemberAppToolCall(app, call.name) };
  }
  return { app_id: "workspace", tool_id: classifyMemberWorkspaceToolCall(call.name) };
}

function memberAppsToolsStats(calls = []) {
  const list = Array.isArray(calls) ? calls : [];
  const total = list.length;
  const ok = list.filter((call) => call.ok).length;
  const sorted = [...list].sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));
  return {
    total,
    ok,
    failed: total - ok,
    successRate: total ? Math.round((ok / total) * 100) : null,
    lastUsed: sorted[0]?.at || null,
    sorted,
  };
}

function memberAppsToolsConnectionState(app) {
  const teamAppOff = teamEnabledApps.size > 0 && !teamEnabledApps.has(app.id);
  if (teamAppOff) {
    return {
      key: "warn",
      label: "Team app off",
      detail: "Enable this app in Team Settings → Apps before configuring it for this member.",
    };
  }
  const plugin = typeof getIntegration === "function" ? getIntegration(app.id) : null;
  const ms = plugin?.memberSettings;
  if (ms) {
    const data = typeof getMemberIntegrationData === "function" ? getMemberIntegrationData(app.id) : null;
    if (data && data.configured) {
      return {
        key: "ok",
        label: "Connected",
        detail: "This member's app connection is configured and ready to run.",
      };
    }
    if (memberAppsToolsState.integrationPending) {
      return {
        key: "loading",
        label: "Checking connection",
        detail: "Checking this member's app connection settings…",
      };
    }
    return {
      key: "warn",
      label: "Needs setup",
      detail: "Add this member's app connection details in Member Settings → Apps.",
    };
  }
  const needsTeam = typeof teamAppNeedsCredentials === "function" && teamAppNeedsCredentials(app.id);
  const configured =
    typeof teamAppConfigured === "function"
      ? teamAppConfigured(app.id, teamSecretsSnapshot)
      : true;
  if (needsTeam && !configured) {
    return {
      key: "warn",
      label: "Needs setup",
      detail: "Add app credentials in Team Settings → Apps, then refresh this dashboard.",
    };
  }
  return {
    key: "ok",
    label: "Connected",
    detail: "Using the team-level app configuration. No per-member setup is required.",
  };
}

function memberAppChatSuggestions(app) {
  const primary = app?.ui?.chat_suggestions?.primary;
  if (!Array.isArray(primary)) return [];
  return primary
    .map((item) => {
      if (typeof item === "string") return item.trim();
      if (item && typeof item === "object") return String(item.prompt || item.label || item.text || "").trim();
      return "";
    })
    .filter(Boolean)
    .slice(0, 4);
}

function buildMemberAppGroup(app, calls, events) {
  const grantedPermissions = {
    tools: app.assignment?.permissions?.tools ?? app.tools ?? [],
    procedures: app.assignment?.permissions?.procedures ?? app.procedures ?? [],
  };
  const appCalls = calls.filter((call) => call.app_id === app.id);

  const tools = (app.tools || []).map((toolId) => {
    const toolCalls = appCalls.filter((call) => call.tool_id === toolId);
    const label = memberAppsToolsLabelForTool(toolId);
    return {
      id: toolId,
      label,
      description: memberAppsToolsToolDescription(app, toolId, label),
      enabled: memberCapabilityAllowed(grantedPermissions, toolId),
      stats: memberAppsToolsStats(toolCalls),
      calls: toolCalls,
      callNames: [...new Set(toolCalls.map((call) => call.name))].sort(),
    };
  });

  const procedures = (app.procedures || []).map((procedureId) => ({
    id: procedureId,
    label: memberAppsToolsLabelForProcedure(procedureId),
    enabled: memberCapabilityAllowed(grantedPermissions, procedureId),
  }));

  const mark = String(app.ui?.mark || "").trim() || memberAppsToolsInitials(app.name || app.id);
  const color = memberAppsToolsSafeColor(app.ui?.color);
  const workspaceApp =
    typeof enabledConfiguredWorkspaceApps === "function"
      ? enabledConfiguredWorkspaceApps().find((item) => item.id === app.id) || null
      : null;

  return {
    kind: "app",
    id: app.id,
    name: skillDisplayName(app),
    description: String(app.description || "").trim(),
    mark,
    color,
    app,
    tools,
    procedures,
    enabledToolsCount: tools.filter((tool) => tool.enabled).length,
    enabledProceduresCount: procedures.filter((procedure) => procedure.enabled).length,
    calls: appCalls,
    unmappedCalls: appCalls.filter((call) => !call.tool_id),
    events: events.filter((event) => event.app_id === app.id),
    stats: memberAppsToolsStats(appCalls),
    status: memberAppsToolsConnectionState(app),
    workspaceApp,
  };
}

function buildMemberWorkspaceGroup(calls, events) {
  const groupCalls = calls.filter((call) => call.app_id === "workspace");
  const tools = MEMBER_WORKSPACE_TOOL_DEFS.map((def) => {
    const toolCalls = groupCalls.filter((call) => call.tool_id === def.id);
    return {
      id: def.id,
      label: def.label,
      description: def.description,
      enabled: true,
      calls: toolCalls,
      callNames: [...new Set(toolCalls.map((call) => call.name))].sort(),
    };
  });

  for (const call of groupCalls) {
    if (tools.some((tool) => tool.id === call.tool_id)) continue;
    const id = call.tool_id || `workspace.${memberAppsToolsNormalize(call.name) || "other"}`;
    let extra = tools.find((tool) => tool.id === id);
    if (!extra) {
      extra = {
        id,
        label: call.name || "Workspace tool",
        description: "Built-in workspace tool invoked by this member.",
        enabled: true,
        calls: [],
        callNames: [],
      };
      tools.push(extra);
    }
    extra.calls.push(call);
    if (call.name && !extra.callNames.includes(call.name)) extra.callNames.push(call.name);
  }

  for (const tool of tools) {
    tool.stats = memberAppsToolsStats(tool.calls);
    tool.calls = tool.stats.sorted;
    tool.callNames = [...new Set(tool.callNames)].sort();
  }

  return {
    kind: "workspace",
    id: "workspace",
    name: "Workspace tools",
    description: "Built-in file, search, and shell tools available inside this member's workspace.",
    mark: "WS",
    color: "",
    app: null,
    tools,
    procedures: [],
    enabledToolsCount: tools.length,
    enabledProceduresCount: 0,
    calls: groupCalls,
    unmappedCalls: [],
    events: events.filter((event) => event.app_id === "workspace"),
    stats: memberAppsToolsStats(groupCalls),
    status: {
      key: "ok",
      label: "Always on",
      detail: "Workspace tools are built into the member harness and confined to the member workspace.",
    },
    workspaceApp: null,
  };
}

function buildMemberAppsToolsModel(detail, payload) {
  const apps = Array.isArray(detail?.apps) ? detail.apps : [];
  const rawCalls = Array.isArray(payload?.calls) ? payload.calls : [];
  const rawEvents = Array.isArray(payload?.events) ? payload.events : [];

  const calls = rawCalls
    .map((call, index) => {
      const classified = classifyMemberToolCall(apps, call);
      return {
        ...call,
        id: call.id || `call-${index}`,
        at: String(call.at || ""),
        name: String(call.name || "tool"),
        ok: call.ok !== false,
        app_id: classified.app_id,
        tool_id: classified.tool_id,
      };
    })
    .sort((a, b) => String(b.at || "").localeCompare(String(a.at || "")));

  const appGroups = apps.map((app) => buildMemberAppGroup(app, calls, rawEvents));
  const workspaceGroup = buildMemberWorkspaceGroup(calls, rawEvents);
  const groups = [...appGroups, workspaceGroup];
  const allTools = groups.flatMap((group) => group.tools);
  const totalCalls = calls.length;
  const okCalls = calls.filter((call) => call.ok).length;

  return {
    member: detail?.member || {},
    apps: appGroups,
    workspace: workspaceGroup,
    groups,
    calls,
    events: rawEvents,
    summary: {
      apps: appGroups.length,
      connectedApps: appGroups.filter((group) => group.status.key === "ok").length,
      enabledTools: allTools.filter((tool) => tool.enabled).length,
      totalTools: allTools.length,
      totalCalls,
      okCalls,
      failedCalls: totalCalls - okCalls,
      successRate: totalCalls ? Math.round((okCalls / totalCalls) * 100) : null,
      lastUsed: calls[0]?.at || null,
    },
  };
}

function memberAppsToolsGroupMatches(group, query) {
  const needle = String(query || "").trim().toLowerCase();
  if (!needle) return { group, tools: group.tools };
  const groupHay = `${group.name} ${group.id} ${group.description}`.toLowerCase();
  if (groupHay.includes(needle)) return { group, tools: group.tools };
  const tools = group.tools.filter((tool) =>
    `${tool.label} ${tool.id} ${tool.description}`.toLowerCase().includes(needle),
  );
  const procedureMatches = group.procedures.some((procedure) =>
    `${procedure.label} ${procedure.id}`.toLowerCase().includes(needle),
  );
  if (tools.length || procedureMatches) return { group, tools };
  return null;
}

function memberAppsToolsMarkHtml(group, size = "") {
  const style = group.color ? ` style="background:${escapeHtml(group.color)}"` : "";
  return `<span class="mta-app-mark${size ? ` mta-app-mark-${size}` : ""}"${style} aria-hidden="true">${escapeHtml(group.mark)}</span>`;
}

function memberAppsToolsStatusBadge(status) {
  return `<span class="mta-status-badge is-${escapeHtml(status.key)}"><span class="mta-status-dot is-${escapeHtml(status.key)}"></span>${escapeHtml(status.label)}</span>`;
}

function memberAppsToolsKpi(label, value, meta) {
  return `<div class="emp-kpi mta-kpi"><span class="meta">${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong>${meta ? `<span class="meta mta-kpi-meta">${escapeHtml(meta)}</span>` : ""}</div>`;
}

function renderMemberAppsToolsAppTabs(group, selectedToolId) {
  const overviewActive = !selectedToolId;
  const tabs = [
    `<button type="button" role="tab" class="team-settings-tab mta-app-tab${overviewActive ? " is-active" : ""}" data-mta-select-app="${escapeHtml(group.id)}" aria-selected="${overviewActive ? "true" : "false"}">Overview</button>`,
    ...group.tools.map((tool) => {
      const active = tool.id === selectedToolId;
      const dot = group.kind === "workspace" ? "is-on" : tool.enabled ? "is-on" : "is-off";
      return `<button type="button" role="tab" class="team-settings-tab mta-app-tab${active ? " is-active" : ""}" data-mta-select-tool="${escapeHtml(group.id)}" data-mta-tool-id="${escapeHtml(tool.id)}" aria-selected="${active ? "true" : "false"}" title="${escapeHtml(tool.id)}">
        <span class="mta-tool-state ${dot}" aria-hidden="true"></span>${escapeHtml(tool.label)}
      </button>`;
    }),
  ].join("");
  return `<div class="team-settings-tabbar mta-app-tabs" role="tablist" aria-label="${escapeHtml(group.name)} tools">${tabs}</div>`;
}

function renderMemberAppsToolsAccordionItem(group, tools, expanded, selectedToolId, options = {}) {
  const selectedTool =
    expanded && selectedToolId
      ? group.tools.find((tool) => tool.id === selectedToolId) || null
      : null;
  const callMeta = `${group.stats.total} call${group.stats.total === 1 ? "" : "s"}${
    group.stats.lastUsed ? ` · last ${formatRelativeWhen(group.stats.lastUsed)}` : ""
  }`;
  const meta =
    group.kind === "app"
      ? `${group.enabledToolsCount} of ${group.tools.length} tools enabled · ${callMeta}`
      : `Always available · ${group.tools.length} tools · ${callMeta}`;

  const bodyHtml = selectedTool
    ? renderMemberAppsToolsToolDashboard(group, selectedTool)
    : renderMemberAppsToolsAppDashboard(group, tools);
  const tabsHtml = expanded && options.tabs ? renderMemberAppsToolsAppTabs(group, selectedTool?.id || "") : "";

  return `<section class="mta-accordion-item${expanded ? " is-open" : ""}" data-mta-group="${escapeHtml(group.id)}">
    <button type="button" class="mta-accordion-trigger" data-mta-toggle-app="${escapeHtml(group.id)}" aria-expanded="${expanded ? "true" : "false"}">
      ${memberAppsToolsMarkHtml(group)}
      <span class="mta-accordion-title">
        <span class="mta-accordion-name">${escapeHtml(group.name)}</span>
        <span class="mta-accordion-meta">${escapeHtml(meta)}</span>
      </span>
      ${memberAppsToolsStatusBadge(group.status)}
      <span class="mta-accordion-chevron" aria-hidden="true">▾</span>
    </button>
    ${expanded ? `<div class="mta-accordion-body">${tabsHtml}${bodyHtml}</div>` : ""}
  </section>`;
}

function memberAppsToolsFormatValue(value) {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed) return "";
    if (
      (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
      (trimmed.startsWith("[") && trimmed.endsWith("]"))
    ) {
      try {
        return JSON.stringify(JSON.parse(trimmed), null, 2);
      } catch {
        return value;
      }
    }
    return value;
  }
  try {
    return JSON.stringify(value, null, 2);
  } catch {
    return String(value);
  }
}

function memberAppsToolsParseToolJson(value) {
  if (value && typeof value === "object") return value;
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (!trimmed) return null;
  try {
    const parsed = JSON.parse(trimmed);
    return parsed && typeof parsed === "object" ? parsed : null;
  } catch {
    return null;
  }
}

function memberAppsToolsIsImageReference(url, path) {
  const explicitPath = String(path || "").trim();
  if (/\.(?:png|jpe?g|webp|gif)$/i.test(explicitPath)) return true;
  let decoded = String(url || "");
  try {
    decoded = decodeURIComponent(decoded);
  } catch {
    // Keep the raw value when the URL contains a literal percent sign.
  }
  return /\.(?:png|jpe?g|webp|gif)(?:[?&#]|$)/i.test(decoded);
}

function memberAppsToolsSafeImageUrl(rawUrl, fallbackPath, teamId, memberId) {
  const value = typeof rawUrl === "string" ? rawUrl.trim() : "";
  if (value.startsWith("/api/") && !/[\s"'<>\\]/.test(value)) {
    return value;
  }
  const rel = String(fallbackPath || "")
    .trim()
    .replace(/\\/g, "/")
    .replace(/^\.\//, "")
    .replace(/^workspace\//, "");
  if (!rel || rel.startsWith("/") || rel.includes("..") || rel.includes("?")) return "";
  if (!/^[A-Za-z0-9._/-]+\.(?:png|jpe?g|webp|gif)$/i.test(rel)) return "";
  const tid = typeof teamId === "string" ? teamId.trim() : "";
  const mid = typeof memberId === "string" ? memberId.trim() : "";
  if (!tid || !mid) return "";
  return `/api/team/${encodeURIComponent(tid)}/members/${encodeURIComponent(mid)}/workspace/file?path=${encodeURIComponent(rel)}&raw=1`;
}

function memberAppsToolsExtractImages(call, context) {
  const currentContext = context || {};
  const teamId = typeof currentContext.teamId === "string" ? currentContext.teamId : "";
  const memberId = typeof currentContext.memberId === "string" ? currentContext.memberId : "";
  const images = [];
  const seen = new Set();
  const pushImage = (entry) => {
    if (!entry) return;
    let rawUrl = "";
    let path = "";
    let label = "";
    let bytes = 0;
    let revisedPrompt = "";
    if (typeof entry === "string") {
      rawUrl = entry;
    } else if (typeof entry === "object") {
      rawUrl = typeof entry.embed_url === "string" ? entry.embed_url : "";
      if (!rawUrl && typeof entry.url === "string") rawUrl = entry.url;
      path = typeof entry.path === "string" ? entry.path : "";
      label = typeof entry.label === "string" ? entry.label : "";
      bytes = typeof entry.bytes === "number" ? entry.bytes : 0;
      revisedPrompt = typeof entry.revised_prompt === "string" ? entry.revised_prompt : "";
    }
    if (!rawUrl && !path) return;
    if (!memberAppsToolsIsImageReference(rawUrl || path, path)) return;
    const url = memberAppsToolsSafeImageUrl(rawUrl, path, teamId, memberId);
    if (!url || seen.has(url)) return;
    seen.add(url);
    const fileName = path ? path.split("/").pop() || path : `Image ${images.length + 1}`;
    images.push({
      url,
      path,
      label: label || fileName,
      bytes,
      revised_prompt: revisedPrompt,
    });
  };

  const rawOutput = call?.output;
  const output = memberAppsToolsParseToolJson(rawOutput);
  if (output) {
    if (Array.isArray(output.images)) output.images.forEach(pushImage);
    if (Array.isArray(output.screenshots)) output.screenshots.forEach(pushImage);
    if (output.embed_url || output.path) {
      pushImage({ embed_url: output.embed_url, path: output.path, bytes: output.bytes });
    }
    if (typeof output.markdown === "string") {
      const mdPattern = /!\[([^\]]*)\]\(([^)\s]+)\)/g;
      let mdMatch;
      while ((mdMatch = mdPattern.exec(output.markdown))) {
        if (!memberAppsToolsIsImageReference(mdMatch[2], "")) continue;
        pushImage({ embed_url: mdMatch[2], label: mdMatch[1] });
      }
    }
  }
  if (typeof rawOutput === "string" && !output) {
    // Recover image embeds when a long multi-image output was truncated mid-JSON.
    const urlPattern = /"(?:embed_url|url)"\s*:\s*"((?:[^"\\]|\\.)*)"/g;
    let match;
    while ((match = urlPattern.exec(rawOutput))) {
      let decoded = match[1];
      try {
        decoded = JSON.parse(`"${match[1]}"`);
      } catch {
        // Keep the raw fragment when it cannot be decoded as a JSON string.
      }
      if (!memberAppsToolsIsImageReference(decoded, "")) continue;
      pushImage(decoded);
    }
  }
  return images;
}

function memberAppsToolsFormatBytes(bytes) {
  const value = typeof bytes === "number" && Number.isFinite(bytes) ? bytes : 0;
  if (value <= 0) return "";
  if (value >= 1024 * 1024) return `${(value / (1024 * 1024)).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${Math.round(value)} B`;
}

function memberAppsToolsCallImagesHtml(images, call) {
  if (!Array.isArray(images) || !images.length) return "";
  const input = memberAppsToolsParseToolJson(call?.input);
  const prompt = input && typeof input.prompt === "string" ? input.prompt.trim() : "";
  const cards = images
    .map((image, index) => {
      const alt =
        image.revised_prompt ||
        (prompt ? prompt.slice(0, 140) : "") ||
        `Generated image ${index + 1}`;
      const meta = [image.label, memberAppsToolsFormatBytes(image.bytes)]
        .filter(Boolean)
        .join(" · ");
      return `<figure class="mta-call-image-card">
      <a class="mta-call-image-link" href="${escapeHtml(image.url)}" target="_blank" rel="noopener" title="Open ${escapeHtml(image.label)} full size">
        <img class="mta-call-image" src="${escapeHtml(image.url)}" alt="${escapeHtml(alt)}" loading="lazy" decoding="async" />
      </a>
      ${meta ? `<figcaption class="mta-call-image-meta" title="${escapeHtml(meta)}">${escapeHtml(meta)}</figcaption>` : ""}
    </figure>`;
    })
    .join("");
  return `<div class="mta-call-images" data-mta-images="${images.length}">${cards}</div>`;
}

function memberAppsToolsCallHtml(call) {
  const inputText = memberAppsToolsFormatValue(call.input);
  const outputText = memberAppsToolsFormatValue(call.output);
  const chatTitle = call.chat_title ? String(call.chat_title) : "Chat";
  const when = typeof formatLogTime === "function" ? formatLogTime(call.at) : String(call.at || "");
  const chatButton = call.chat_id
    ? `<button type="button" class="mta-link-btn" data-mta-open-chat="${escapeHtml(call.chat_id)}">${escapeHtml(chatTitle)} →</button>`
    : `<span class="meta">${escapeHtml(chatTitle)}</span>`;
  const imagesHtml = memberAppsToolsCallImagesHtml(
    memberAppsToolsExtractImages(call, {
      teamId: typeof activeTeamId === "string" ? activeTeamId : "",
      memberId: typeof activeMemberId === "string" ? activeMemberId : "",
    }),
    call,
  );
  const ioBlock =
    inputText || outputText
      ? `<details class="mta-call-details">
          <summary>Inspect input &amp; output</summary>
          <div class="mta-call-io-grid">
            ${inputText ? `<div><span class="mta-io-label">Input</span><pre class="mta-call-io">${escapeHtml(inputText)}</pre></div>` : ""}
            ${outputText ? `<div><span class="mta-io-label">Output</span><pre class="mta-call-io">${escapeHtml(outputText)}</pre></div>` : ""}
          </div>
        </details>`
      : "";
  return `<article class="mta-call${call.ok ? "" : " is-failed"}">
    <div class="mta-call-head">
      <span class="mta-call-status ${call.ok ? "is-ok" : "is-failed"}">${call.ok ? "OK" : "FAILED"}</span>
      <code class="mta-call-name">${escapeHtml(call.name)}</code>
      <span class="mta-call-time" title="${escapeHtml(call.at)}">${escapeHtml(when)}</span>
      ${chatButton}
    </div>
    ${imagesHtml}
    ${ioBlock}
  </article>`;
}

function memberAppsToolsEventHtml(event) {
  const level = event.level === "error" ? "error" : event.level === "action" ? "action" : "info";
  const when = typeof formatLogTime === "function" ? formatLogTime(event.at) : String(event.at || "");
  return `<li class="mta-event">
    <span class="mta-event-dot is-${level}" aria-hidden="true"></span>
    <div class="mta-event-copy">
      <div class="mta-event-top">
        <strong>${escapeHtml(event.message)}</strong>
        <span class="mta-call-time" title="${escapeHtml(event.at)}">${escapeHtml(when)}</span>
      </div>
      <div class="meta">
        <code>${escapeHtml(event.source)}</code>
        ${event.chat_id ? ` · <button type="button" class="mta-link-btn" data-mta-open-chat="${escapeHtml(event.chat_id)}">Open chat →</button>` : ""}
      </div>
    </div>
  </li>`;
}

function memberAppsToolsSpotlights(group) {
  const definitions = MEMBER_APP_SPOTLIGHTS[group.id] || [];
  if (definitions.length) {
    return definitions.map((definition) => {
      const matched = group.calls.filter((call) =>
        definition.match.test(String(call.name || "").toLowerCase()),
      );
      const ok = matched.filter((call) => call.ok).length;
      const meta = matched.length
        ? `${matched.length} call${matched.length === 1 ? "" : "s"}${matched.length - ok ? ` · ${matched.length - ok} failed` : ""}`
        : "No calls yet";
      return { label: definition.label, value: ok, meta };
    });
  }
  return [
    {
      label: "Successful calls",
      value: group.stats.ok,
      meta: `${group.stats.total} total`,
    },
    {
      label: "Failed calls",
      value: group.stats.failed,
      meta: group.stats.failed ? "Needs attention" : "No errors",
    },
    {
      label: "Tools used",
      value: group.tools.filter((tool) => tool.stats.total > 0).length,
      meta: `of ${group.tools.length} tools`,
    },
  ];
}

function memberAppsToolsEmptyCallsHtml(group) {
  return `<div class="mta-empty-calls">
    <p><strong>No tool calls recorded yet.</strong></p>
    <p class="meta">When this member uses ${escapeHtml(group.name)}, each call appears here with input, output, and a link back to the chat.</p>
    <button type="button" class="ghost small" data-mta-go-chat="${escapeHtml(group.id)}">Open chat</button>
  </div>`;
}

function renderMemberAppsToolsAppDashboard(group, toolsOverride) {
  const visibleTools = Array.isArray(toolsOverride) ? toolsOverride : group.tools;
  const toolCards = visibleTools.length
    ? visibleTools
        .map((tool) => {
          const rate = tool.stats.successRate == null ? "" : ` · ${tool.stats.successRate}% ok`;
          const stateLabel =
            group.kind === "workspace"
              ? "Available"
              : tool.enabled
                ? "Enabled"
                : "Disabled for this member";
          return `<button type="button" class="mta-tool-card${tool.enabled ? "" : " is-disabled"}" data-mta-select-tool="${escapeHtml(group.id)}" data-mta-tool-id="${escapeHtml(tool.id)}">
            <span class="mta-tool-card-top">
              <span class="mta-tool-state ${tool.enabled ? "is-on" : "is-off"}" aria-hidden="true"></span>
              <strong>${escapeHtml(tool.label)}</strong>
              <span class="mta-tool-card-open">Dashboard →</span>
            </span>
            <code class="mta-tool-card-id">${escapeHtml(tool.id)}</code>
            <span class="mta-tool-card-meta">${stateLabel} · ${tool.stats.total} call${tool.stats.total === 1 ? "" : "s"}${rate}</span>
          </button>`;
        })
        .join("")
    : `<p class="mta-muted">No tools are declared for this app yet.</p>`;

  const proceduresHtml = group.procedures.length
    ? group.procedures
        .map(
          (procedure) =>
            `<span class="mta-proc-chip${procedure.enabled ? " is-on" : " is-off"}" title="${procedure.enabled ? "Enabled for this member" : "Disabled for this member"}">
              <span class="mta-status-dot ${procedure.enabled ? "is-on" : "is-off"}" aria-hidden="true"></span>
              ${escapeHtml(procedure.label)}
              <code>${escapeHtml(procedure.id)}</code>
            </span>`,
        )
        .join("")
    : `<p class="mta-muted">This app does not declare procedures.</p>`;

  const spotlightCards = memberAppsToolsSpotlights(group)
    .map(
      (card) => `<div class="mta-spotlight-card">
        <span class="meta">${escapeHtml(card.label)}</span>
        <strong>${escapeHtml(card.value)}</strong>
        <span class="mta-muted">${escapeHtml(card.meta)}</span>
      </div>`,
    )
    .join("");

  const suggestions = group.kind === "app" ? memberAppChatSuggestions(group.app) : [];
  const recentCalls = group.calls.slice(0, 25);
  const events = group.events.slice(0, 15);
  const description = group.description || group.status.detail;
  const configuredAction =
    group.kind === "app"
      ? `<button type="button" class="${group.status.key === "ok" ? "ghost" : "primary"} small" data-mta-open-settings-app="${escapeHtml(group.id)}">Configure in Settings → Apps</button>`
      : "";

  return `<div class="mta-app-dashboard" data-mta-dashboard="app" data-mta-app-id="${escapeHtml(group.id)}">
    <div class="mta-dashboard-head mta-accordion-intro">
      <div class="mta-dashboard-head-copy">
        <p class="mta-dashboard-desc">${escapeHtml(description)}</p>
        <p class="meta">${escapeHtml(group.status.detail)}</p>
      </div>
      <div class="mta-dashboard-actions">
        ${group.workspaceApp ? `<button type="button" class="primary small" data-mta-open-workspace-app="${escapeHtml(group.id)}">Open ${escapeHtml(group.workspaceApp.name)} dashboard</button>` : ""}
        ${configuredAction}
        <button type="button" class="ghost small" data-mta-go-chat="${escapeHtml(group.id)}">Open chat</button>
      </div>
    </div>

    <div class="emp-analytics-kpis mta-kpis">
      ${memberAppsToolsKpi("Tool calls", group.stats.total, group.stats.lastUsed ? `Last ${formatRelativeWhen(group.stats.lastUsed)}` : "No calls yet")}
      ${memberAppsToolsKpi("Success rate", group.stats.successRate == null ? "—" : `${group.stats.successRate}%`, `${group.stats.ok} ok · ${group.stats.failed} failed`)}
      ${memberAppsToolsKpi(
        "Enabled tools",
        group.kind === "app" ? `${group.enabledToolsCount} / ${group.tools.length}` : String(group.tools.length),
        "Permission-gated for this member",
      )}
      ${memberAppsToolsKpi(
        "Procedures",
        group.kind === "app" ? `${group.enabledProceduresCount} / ${group.procedures.length}` : "—",
        group.kind === "app" ? "Playbooks this member can follow" : "Built-in workspace actions",
      )}
    </div>

    <section class="mta-section">
      <div class="mta-section-head">
        <h4>${escapeHtml(group.name)} activity</h4>
        <span class="meta">${group.stats.total} recorded call${group.stats.total === 1 ? "" : "s"}</span>
      </div>
      <div class="mta-spotlight-grid">${spotlightCards}</div>
    </section>

    <section class="mta-section">
      <div class="mta-section-head">
        <h4>Tools</h4>
        <span class="meta">${visibleTools.length} shown · open a tool for its dashboard</span>
      </div>
      <div class="mta-tool-cards">${toolCards}</div>
    </section>

    ${
      group.kind === "app"
        ? `<section class="mta-section">
            <div class="mta-section-head">
              <h4>Procedures</h4>
              <span class="meta">${group.enabledProceduresCount} of ${group.procedures.length} enabled</span>
            </div>
            <div class="mta-proc-list">${proceduresHtml}</div>
          </section>`
        : ""
    }

    ${
      suggestions.length
        ? `<section class="mta-section">
            <div class="mta-section-head"><h4>Try it in chat</h4></div>
            <div class="mta-suggestion-list">
              ${suggestions.map((suggestion) => `<button type="button" class="mta-suggestion" data-mta-suggest="${escapeHtml(suggestion)}">${escapeHtml(suggestion)}</button>`).join("")}
            </div>
          </section>`
        : ""
    }

    <section class="mta-section">
      <div class="mta-section-head">
        <h4>Recent tool calls</h4>
        <span class="meta">${group.calls.length ? `Showing ${recentCalls.length} of ${group.calls.length}` : "No calls recorded"}</span>
      </div>
      <div class="mta-call-list">
        ${recentCalls.length ? recentCalls.map(memberAppsToolsCallHtml).join("") : memberAppsToolsEmptyCallsHtml(group)}
      </div>
      ${
        group.unmappedCalls.length
          ? `<p class="meta mta-unmapped-note">${group.unmappedCalls.length} call${group.unmappedCalls.length === 1 ? "" : "s"} could not be mapped to a specific tool yet.</p>`
          : ""
      }
    </section>

    <section class="mta-section">
      <div class="mta-section-head">
        <h4>App events</h4>
        <span class="meta">${events.length ? `Latest ${events.length}` : "No app log events"}</span>
      </div>
      ${
        events.length
          ? `<ul class="mta-event-list">${events.map(memberAppsToolsEventHtml).join("")}</ul>`
          : `<p class="mta-muted">Logs from this app will appear here once the member runs an action.</p>`
      }
    </section>
  </div>`;
}

function memberAppsToolsProcedureMatchesTool(procedureId, tool) {
  const explicit = memberAppsToolsToolIdForProcedure(procedureId);
  if (explicit) return explicit === String(tool?.id || "");
  const procedureTokens = memberAppsToolsProcedureTokens(procedureId);
  const toolTokens = memberAppsToolsProcedureTokens(tool?.id);
  return toolTokens.some((token) => procedureTokens.includes(token));
}

function renderMemberAppsToolsToolDashboard(group, tool) {
  const relatedProcedures = group.procedures.filter((procedure) =>
    memberAppsToolsProcedureMatchesTool(procedure.id, tool),
  );
  const recentCalls = tool.calls.slice(0, 50);
  const setupNote =
    group.kind === "app" && group.status.key !== "ok"
      ? `<div class="mta-setup-note"><strong>Setup needed.</strong> ${escapeHtml(group.status.detail)}</div>`
      : "";
  const stateLabel =
    group.kind === "workspace"
      ? "Available"
      : tool.enabled
        ? "Enabled for this member"
        : "Disabled for this member";
  const stateClass = tool.enabled ? "is-on" : "is-off";

  return `<div class="mta-app-dashboard mta-tool-dashboard" data-mta-dashboard="tool" data-mta-app-id="${escapeHtml(group.id)}" data-mta-tool-id="${escapeHtml(tool.id)}">
    <div class="mta-tool-dashboard-top">
      <button type="button" class="mta-back-btn" data-mta-select-app="${escapeHtml(group.id)}">← ${escapeHtml(group.name)}</button>
      <span class="meta">Tool dashboard</span>
    </div>

    <div class="mta-dashboard-head">
      ${memberAppsToolsMarkHtml(group, "lg")}
      <div class="mta-dashboard-head-copy">
        <div class="mta-dashboard-title-row">
          <h3>${escapeHtml(tool.label)}</h3>
          <span class="mta-status-badge is-${tool.enabled ? "ok" : "warn"}">
            <span class="mta-status-dot ${stateClass}" aria-hidden="true"></span>${stateLabel}
          </span>
        </div>
        <code class="mta-tool-title-id">${escapeHtml(tool.id)}</code>
        <p class="mta-dashboard-desc">${escapeHtml(tool.description)}</p>
      </div>
      <div class="mta-dashboard-actions">
        ${
          group.kind === "app"
            ? `<button type="button" class="${tool.enabled ? "ghost" : "primary"} small" data-mta-open-settings-app="${escapeHtml(group.id)}">Configure permissions</button>`
            : ""
        }
        <button type="button" class="ghost small" data-mta-go-chat="${escapeHtml(group.id)}">Open chat</button>
      </div>
    </div>

    ${setupNote}

    <div class="emp-analytics-kpis mta-kpis">
      ${memberAppsToolsKpi("Calls", tool.stats.total, tool.stats.lastUsed ? `Last ${formatRelativeWhen(tool.stats.lastUsed)}` : "No calls yet")}
      ${memberAppsToolsKpi("Succeeded", tool.stats.ok, `${tool.stats.total} attempted`)}
      ${memberAppsToolsKpi("Failed", tool.stats.failed, tool.stats.failed ? "Review call output below" : "No errors")}
      ${memberAppsToolsKpi("Success rate", tool.stats.successRate == null ? "—" : `${tool.stats.successRate}%`, tool.stats.total ? "Across recorded calls" : "Awaiting first call")}
      ${memberAppsToolsKpi("Calls in view", recentCalls.length, recentCalls.length ? `Latest ${recentCalls.length}` : "Nothing recent")}
    </div>

    ${
      group.kind === "app"
        ? `<section class="mta-section">
            <div class="mta-section-head">
              <h4>Related procedures</h4>
              <span class="meta">${relatedProcedures.length} linked</span>
            </div>
            <div class="mta-proc-list">
              ${
                relatedProcedures.length
                  ? relatedProcedures
                      .map(
                        (procedure) =>
                          `<span class="mta-proc-chip${procedure.enabled ? " is-on" : " is-off"}">
                            <span class="mta-status-dot ${procedure.enabled ? "is-on" : "is-off"}" aria-hidden="true"></span>
                            ${escapeHtml(procedure.label)}
                            <code>${escapeHtml(procedure.id)}</code>
                          </span>`,
                      )
                      .join("")
                  : `<p class="mta-muted">No procedures are linked to this tool yet.</p>`
              }
            </div>
          </section>`
        : ""
    }

    ${
      tool.callNames.length
        ? `<section class="mta-section">
            <div class="mta-section-head">
              <h4>Live tool names</h4>
              <span class="meta">Names emitted by the member harness</span>
            </div>
            <div class="mta-live-names">
              ${tool.callNames.map((name) => `<code class="mta-live-name">${escapeHtml(name)}</code>`).join("")}
            </div>
          </section>`
        : ""
    }

    <section class="mta-section">
      <div class="mta-section-head">
        <h4>Recent invocations</h4>
        <span class="meta">${tool.stats.total ? `Showing ${recentCalls.length} of ${tool.stats.total}` : "No calls recorded"}</span>
      </div>
      <div class="mta-call-list">
        ${
          recentCalls.length
            ? recentCalls.map(memberAppsToolsCallHtml).join("")
            : `<div class="mta-empty-calls">
                <p><strong>No calls to ${escapeHtml(tool.label)} yet.</strong></p>
                <p class="meta">Ask ${escapeHtml(activeMemberName || "this member")} to use this capability in chat, or enable the matching procedure, and calls will show up here.</p>
                <button type="button" class="ghost small" data-mta-go-chat="${escapeHtml(group.id)}">Open chat</button>
              </div>`
        }
      </div>
    </section>
  </div>`;
}

function syncMemberAppsToolsPageChrome(appId = "") {
  const host = document.getElementById("detail-apps-dashboard");
  const section = host?.closest?.('[data-section-page="apps"]');
  if (!section) return;
  // In a single-app view the app header takes the place of the generic Apps & Tools header.
  section.classList.toggle("is-app-view", Boolean(appId));
}

function renderMemberAppsToolsDashboard() {
  const host = document.getElementById("detail-apps-dashboard");
  if (!host) return;
  syncMemberAppsToolsPageChrome(memberAppsToolsRouteAppId());
  if (!activeMemberId) {
    host.innerHTML = "";
    return;
  }
  if (memberAppsToolsState.loading && !memberAppsToolsState.data) {
    host.innerHTML = `<div class="mta-loading"><span class="mta-spinner" aria-hidden="true"></span><p class="meta">Loading tools and dashboards…</p></div>`;
    return;
  }
  if (memberAppsToolsState.error && !memberAppsToolsState.data) {
    host.innerHTML = `<div class="mta-error">
      <p><strong>Could not load Apps &amp; Tools.</strong></p>
      <p class="meta">${escapeHtml(memberAppsToolsState.error)}</p>
      <button type="button" class="primary small" data-mta-retry>Try again</button>
    </div>`;
    return;
  }
  const data = memberAppsToolsState.data;
  if (!data || !data.detail) {
    host.innerHTML = `<p class="mta-muted">No tools data available for this member.</p>`;
    return;
  }

  const model = buildMemberAppsToolsModel(data.detail, data.payload);
  const routeAppId = memberAppsToolsRouteAppId();
  syncMemberAppsToolsPageChrome(routeAppId);
  if (routeAppId) {
    if (memberAppsToolsState.expandedAppId !== routeAppId) memberAppsToolsState.selectedToolId = "";
    memberAppsToolsState.expandedAppId = routeAppId;
  } else {
    memberAppsToolsState.expandedAppId = "";
    memberAppsToolsState.selectedToolId = "";
  }
  const query = memberAppsToolsState.search || "";
  const filtered = model.groups
    .map((item) => memberAppsToolsGroupMatches(item, query))
    .filter(Boolean);

  let expandedAppId = memberAppsToolsState.expandedAppId;
  if (expandedAppId && !model.groups.some((item) => item.id === expandedAppId)) {
    expandedAppId = "";
    memberAppsToolsState.selectedToolId = "";
  } else if (expandedAppId && query.trim() && !filtered.some((item) => item.group.id === expandedAppId)) {
    expandedAppId = "";
    memberAppsToolsState.selectedToolId = "";
  }
  const selectedOpen = Boolean(expandedAppId);
  if (!selectedOpen) memberAppsToolsState.selectedToolId = "";
  memberAppsToolsState.expandedAppId = expandedAppId;

  let mainHtml;
  if (selectedOpen) {
    const entry = filtered.find((item) => item.group.id === expandedAppId) || null;
    if (!entry) {
      memberAppsToolsState.expandedAppId = "";
      memberAppsToolsState.selectedToolId = "";
      mainHtml = "";
    } else {
      const visibleTools = entry.tools.length ? entry.tools : entry.group.tools;
      if (
        memberAppsToolsState.selectedToolId &&
        !visibleTools.some((tool) => tool.id === memberAppsToolsState.selectedToolId)
      ) {
        memberAppsToolsState.selectedToolId = "";
      }
      mainHtml = `<div class="mta-app-view">
        ${renderMemberAppsToolsAccordionItem(
          entry.group,
          visibleTools,
          true,
          memberAppsToolsState.selectedToolId,
          { tabs: true },
        )}
      </div>`;
    }
  }

  const showingList = !memberAppsToolsState.expandedAppId;
  if (showingList) {
    const listHtml = filtered.length
      ? filtered
          .map((item) => renderMemberAppsToolsAccordionItem(item.group, item.group.tools, false, ""))
          .join("")
      : `<div class="mta-empty-search">
          <p><strong>No apps or tools match “${escapeHtml(query)}”.</strong></p>
          <p class="meta">Try a different app name, tool, or procedure.</p>
        </div>`;
    const summary = model.summary;
    host.innerHTML = `<div class="emp-analytics-kpis mta-summary-kpis">
        ${memberAppsToolsKpi("Connected apps", `${summary.connectedApps} / ${summary.apps}`, "Assigned apps ready to run")}
        ${memberAppsToolsKpi("Enabled tools", `${summary.enabledTools} / ${summary.totalTools}`, "Including workspace tools")}
        ${memberAppsToolsKpi("Tool calls", summary.totalCalls, summary.failedCalls ? `${summary.failedCalls} failed` : "No failures")}
        ${memberAppsToolsKpi("Success rate", summary.successRate == null ? "—" : `${summary.successRate}%`, summary.lastUsed ? `Last ${formatRelativeWhen(summary.lastUsed)}` : "No activity yet")}
      </div>
      <div class="mta-list-toolbar">
        <label class="mta-search-wrap mta-search-wide">
          <input type="search" id="mta-tool-search" class="mta-search" placeholder="Search apps, tools, procedures…" value="${escapeHtml(query)}" aria-label="Search apps and tools" autocomplete="off" />
        </label>
        <span class="meta">${filtered.length} app${filtered.length === 1 ? "" : "s"}${query.trim() ? ` matching “${escapeHtml(query)}”` : ""} · click an app to open its dashboard</span>
      </div>
      <div class="mta-accordion">${listHtml}</div>`;
    return;
  }

  host.innerHTML = mainHtml;
}

async function memberAppsToolsOpenChat() {
  if (!activeMemberId) return;
  const chatPath = teamHash(`${memberBasePath()}/${activeMemberId}/chat`);
  setMemberChatViewMode("home");
  if (currentPath() !== chatPath) {
    navigate(chatPath);
    return;
  }
  const input = document.getElementById("mw-hero-input");
  if (input) input.focus();
}

async function memberAppsToolsPrefillChat(prompt) {
  const text = String(prompt || "").trim();
  if (!activeMemberId || !text) return;
  await memberAppsToolsOpenChat();
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const input = document.getElementById("mw-hero-input");
    const chatPage = document.getElementById("member-chat-page");
    if (input && chatPage && chatPage.dataset.chatMode === "home") {
      input.value = text;
      input.dispatchEvent(new Event("input", { bubbles: true }));
      if (typeof syncComposerSendReady === "function") {
        syncComposerSendReady(input, document.getElementById("mw-hero-send"));
      }
      input.focus();
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 80));
  }
}

async function loadMemberAppsToolsDashboard({ force = false } = {}) {
  const host = document.getElementById("detail-apps-dashboard");
  if (!host || !activeMemberId) return;
  const memberId = activeMemberId;
  const routeAppId = memberAppsToolsRouteAppId();
  if (memberAppsToolsState.memberId !== memberId) {
    memberAppsToolsState = {
      memberId,
      expandedAppId: routeAppId,
      selectedToolId: "",
      search: "",
      data: null,
      loading: true,
      error: "",
      seq: memberAppsToolsState.seq + 1,
      integrationPending: true,
    };
  } else {
    if (force) memberAppsToolsState.error = "";
    if (memberAppsToolsState.expandedAppId !== routeAppId) {
      memberAppsToolsState.selectedToolId = "";
    }
    memberAppsToolsState.expandedAppId = routeAppId;
    memberAppsToolsState.integrationPending = true;
  }
  const seq = ++memberAppsToolsState.seq;
  memberAppsToolsState.loading = true;
  if (!memberAppsToolsState.data) {
    host.innerHTML = `<div class="mta-loading"><span class="mta-spinner" aria-hidden="true"></span><p class="meta">Loading tools and dashboards…</p></div>`;
  } else {
    host.classList.add("is-refreshing");
  }

  try {
    const detail = await api(`/api/members/${encodeURIComponent(memberId)}?executions=0`);
    const assignedIds = new Set((detail.apps || []).map((app) => app.id));
    const integrationPromise = loadMemberIntegrationData(memberId, assignedIds)
      .catch((err) => {
        console.warn("[member-apps] integration data failed:", err?.message || err);
      })
      .then(() => {
        if (memberAppsToolsState.memberId !== memberId) return;
        memberAppsToolsState.integrationPending = false;
        if (
          seq === memberAppsToolsState.seq &&
          !memberAppsToolsState.loading &&
          memberAppsToolsState.data &&
          activeMemberSection === "apps"
        ) {
          renderMemberAppsToolsDashboard();
        }
      });
    const [payload] = await Promise.all([
      api(`/api/members/${encodeURIComponent(memberId)}/tools`),
      Promise.race([
        integrationPromise,
        new Promise((resolve) => setTimeout(resolve, 500)),
      ]),
    ]);
    if (seq !== memberAppsToolsState.seq || activeMemberId !== memberId) return;
    if (detail.member?.id && activeMemberId === memberId) {
      memberDetailCache = detail;
      if (detail.member.name) activeMemberName = detail.member.name;
    }
    memberAppsToolsState.data = { detail, payload };
    memberAppsToolsState.loading = false;
    memberAppsToolsState.error = "";
    host.classList.remove("is-refreshing");
    renderMemberAppsToolsDashboard();
  } catch (err) {
    if (seq !== memberAppsToolsState.seq || activeMemberId !== memberId) return;
    memberAppsToolsState.loading = false;
    memberAppsToolsState.error = err?.message || String(err);
    memberAppsToolsState.integrationPending = false;
    host.classList.remove("is-refreshing");
    if (!memberAppsToolsState.data) {
      host.innerHTML = `<div class="mta-error">
        <p><strong>Could not load Apps &amp; Tools.</strong></p>
        <p class="meta">${escapeHtml(memberAppsToolsState.error)}</p>
        <button type="button" class="primary small" data-mta-retry>Try again</button>
      </div>`;
    } else {
      toast(memberAppsToolsState.error, true);
    }
  }
}

function syncMemberSidebarAppsExpanded() {
  const panel = document.getElementById("mw-side-apps-panel");
  const toggle = document.getElementById("mw-nav-apps-toggle");
  const group = document.getElementById("mw-nav-apps-group");
  if (!panel || !toggle) return;
  panel.hidden = !memberSidebarAppsExpanded;
  toggle.setAttribute("aria-expanded", memberSidebarAppsExpanded ? "true" : "false");
  group?.classList.toggle("is-expanded", memberSidebarAppsExpanded);
}

/** App id from a member Apps & Tools URL: /members/:id/apps/:appId (or /app/:appId alias). */
function memberAppsToolsRouteAppId(pathname = currentPath()) {
  const match = String(pathname || "").match(/\/members\/[^/]+\/(?:apps|app)\/([^/?#]+)/);
  if (!match) return "";
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

function memberAppsToolsAppPath(memberId, appId = "") {
  const base = `${memberBasePath()}/${encodeURIComponent(memberId)}/apps`;
  return appId ? `${base}/${encodeURIComponent(appId)}` : base;
}

function syncMemberSidebarAppsActive() {
  const activeAppId =
    activeMemberSection === "apps" && typeof memberAppsToolsRouteAppId === "function"
      ? memberAppsToolsRouteAppId()
      : "";
  document.querySelectorAll("#mw-side-apps-panel [data-mw-side-app]").forEach((row) => {
    const isActive = !!activeAppId && row.dataset.mwSideApp === activeAppId;
    row.classList.toggle("active", isActive);
    if (isActive) row.setAttribute("aria-current", "page");
    else row.removeAttribute("aria-current");
  });
}

function toggleMemberSidebarApps() {
  memberSidebarAppsExpanded = !memberSidebarAppsExpanded;
  try {
    localStorage.setItem(MEMBER_SIDEBAR_APPS_KEY, String(memberSidebarAppsExpanded));
  } catch {}
  syncMemberSidebarAppsExpanded();
}

/** Apps + accessible tools groups mirrored from the Apps & Tools dashboard. */
function memberSidebarAppsGroups(apps = []) {
  const groups = (Array.isArray(apps) ? apps : []).map((app) => {
    const permissionTools = app?.assignment?.permissions?.tools;
    const tools = Array.isArray(permissionTools)
      ? permissionTools
      : Array.isArray(app?.tools)
        ? app.tools
        : [];
    return {
      id: app.id,
      name: skillDisplayName(app),
      mark: String(app.ui?.mark || "").trim() || memberAppsToolsInitials(app.name || app.id),
      color: memberAppsToolsSafeColor(app.ui?.color),
      tools: tools.map((toolId) => ({ id: toolId, label: memberAppsToolsLabelForTool(toolId) })),
    };
  });
  groups.push({
    id: "workspace",
    name: "Workspace tools",
    mark: "WS",
    color: "",
    tools: MEMBER_WORKSPACE_TOOL_DEFS.map((def) => ({ id: def.id, label: def.label })),
  });
  return groups;
}

function renderMemberSidebarAppsNav(apps = []) {
  const panel = document.getElementById("mw-side-apps-panel");
  if (!panel) return;
  const groups = memberSidebarAppsGroups(apps);
  const activeAppId =
    activeMemberSection === "apps" && typeof memberAppsToolsRouteAppId === "function"
      ? memberAppsToolsRouteAppId()
      : "";
  panel.innerHTML = groups
    .map((group) => {
      const style = group.color ? ` style="background:${escapeHtml(group.color)}"` : "";
      const toolCount = group.tools.length;
      const active = group.id === activeAppId;
      return `<button type="button" class="mw-side-app-row${active ? " active" : ""}" data-mw-side-app="${escapeHtml(group.id)}" aria-current="${active ? "page" : "false"}" title="Open ${escapeHtml(group.name)} dashboard">
        <span class="mw-side-app-mark"${style} aria-hidden="true">${escapeHtml(group.mark)}</span>
        <span class="mw-side-app-name">${escapeHtml(group.name)}</span>
        <span class="mw-side-app-count" title="${toolCount} tool${toolCount === 1 ? "" : "s"} accessible">${toolCount}</span>
      </button>`;
    })
    .join("");
  syncMemberSidebarAppsExpanded();
  syncMemberSidebarAppsActive();
}

function openMemberAppsToolsApp(appId = "", toolId = "") {
  if (!activeMemberId) return;
  if (memberAppsToolsState.memberId !== activeMemberId) {
    memberAppsToolsState = {
      memberId: activeMemberId,
      expandedAppId: appId || "",
      selectedToolId: toolId || "",
      search: "",
      data: null,
      loading: false,
      error: "",
      seq: memberAppsToolsState.seq,
      integrationPending: false,
    };
  } else {
    memberAppsToolsState.expandedAppId = appId || "";
    memberAppsToolsState.selectedToolId = toolId || "";
    memberAppsToolsState.search = "";
  }
  const target = teamHash(memberAppsToolsAppPath(activeMemberId, appId || ""));
  if (currentPath() === target) {
    if (activeMemberSection !== "apps") {
      showMember(activeMemberId, "apps", null, appId || "").catch((err) => toast(err.message, true));
    } else if (memberAppsToolsState.data?.detail?.member?.id === activeMemberId) {
      renderMemberAppsToolsDashboard();
      syncMemberSidebarAppsActive();
    } else {
      loadMemberAppsToolsDashboard().catch((err) => toast(err.message, true));
    }
    return;
  }
  navigate(target);
}

document.getElementById("mw-nav-apps-toggle")?.addEventListener("click", () => {
  toggleMemberSidebarApps();
});

document.getElementById("mw-side-apps-panel")?.addEventListener("click", (event) => {
  const item = event.target.closest?.("[data-mw-side-app]");
  if (!item || !activeMemberId) return;
  const appId = item.dataset.mwSideApp || "";
  if (typeof closeMemberSidebarDrawer === "function") closeMemberSidebarDrawer();
  openMemberAppsToolsApp(appId);
});

function openMemberAppsSettingsAppsTab() {
  if (!activeMemberId) return;
  activeMemberSettingsTab = "apps";
  const target = teamHash(`${memberBasePath()}/${activeMemberId}/settings/apps`);
  if (currentPath() === target) {
    showMember(activeMemberId, "settings/apps").catch((err) => toast(err.message, true));
    return;
  }
  navigate(target);
}

document.getElementById("detail-apps-dashboard")?.addEventListener("click", async (event) => {
  const retry = event.target.closest?.("[data-mta-retry]");
  if (retry) {
    await loadMemberAppsToolsDashboard({ force: true }).catch((err) => toast(err.message, true));
    return;
  }
  const toggleApp = event.target.closest?.("[data-mta-toggle-app]");
  if (toggleApp) {
    const appId = toggleApp.dataset.mtaToggleApp || "";
    openMemberAppsToolsApp(memberAppsToolsState.expandedAppId === appId ? "" : appId);
    return;
  }
  const selectTool = event.target.closest?.("[data-mta-select-tool]");
  if (selectTool) {
    openMemberAppsToolsApp(
      selectTool.dataset.mtaSelectTool || "",
      selectTool.dataset.mtaToolId || "",
    );
    return;
  }
  const selectApp = event.target.closest?.("[data-mta-select-app]");
  if (selectApp) {
    openMemberAppsToolsApp(selectApp.dataset.mtaSelectApp || "");
    return;
  }
  const settingsBtn = event.target.closest?.("[data-mta-open-settings-app]");
  if (settingsBtn) {
    openMemberAppSettingsFromHeader(
      settingsBtn.dataset.mtaOpenSettingsApp || memberAppsToolsState.expandedAppId,
    );
    return;
  }
  const dashboardBtn = event.target.closest?.("[data-mta-open-workspace-app]");
  if (dashboardBtn) {
    navigate(workspaceHashFor(`/apps/${encodeURIComponent(dashboardBtn.dataset.mtaOpenWorkspaceApp || "")}`));
    return;
  }
  const chatBtn = event.target.closest?.("[data-mta-open-chat]");
  if (chatBtn && chatBtn.dataset.mtaOpenChat) {
    try {
      await openMemberChatThread(chatBtn.dataset.mtaOpenChat);
    } catch (err) {
      toast(err.message, true);
    }
    return;
  }
  const suggestBtn = event.target.closest?.("[data-mta-suggest]");
  if (suggestBtn) {
    await memberAppsToolsPrefillChat(suggestBtn.dataset.mtaSuggest || "");
    return;
  }
  const goChat = event.target.closest?.("[data-mta-go-chat]");
  if (goChat) {
    await memberAppsToolsOpenChat();
  }
});

document.getElementById("detail-apps-dashboard")?.addEventListener("input", (event) => {
  if (event.target?.id !== "mta-tool-search") return;
  memberAppsToolsState.search = event.target.value || "";
  if (memberAppsToolsState.search.trim() && memberAppsToolsState.expandedAppId) {
    memberAppsToolsState.expandedAppId = "";
    memberAppsToolsState.selectedToolId = "";
  }
  const caret = event.target.selectionStart;
  renderMemberAppsToolsDashboard();
  const input = document.getElementById("mta-tool-search");
  if (input) {
    input.focus();
    try {
      input.setSelectionRange(caret, caret);
    } catch {
      // ignore
    }
  }
});

document.getElementById("mta-open-settings-apps")?.addEventListener("click", () => {
  openMemberAppsSettingsAppsTab();
});

document.getElementById("mta-refresh-tools")?.addEventListener("click", () => {
  loadMemberAppsToolsDashboard({ force: true }).catch((err) => toast(err.message, true));
});
