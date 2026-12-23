let slackHealthState = null;

function esc(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function describeSlackHealth(health) {
  const level = health?.level || "down";
  if (level === "ok") {
    return {
      level,
      title: "Slack is healthy",
      problem: health?.detail || "Socket Mode connected.",
      steps: [],
    };
  }
  if (!health?.hasBotToken && !health?.hasAppToken) {
    return {
      level: "down",
      title: "Slack is not configured",
      problem: "No Slack bot or app tokens are saved for this team.",
      steps: [
        "Open the Slack Support Ops settings below.",
        "Paste SLACK_BOT_TOKEN (xoxb-…) from your Slack app’s OAuth page.",
        "Paste SLACK_APP_TOKEN (xapp-…) with connections:write from Basic Information → App-Level Tokens.",
        "Enable Socket Mode and subscribe to the app_mention bot event.",
        "Click Save Slack, then confirm the top-bar Slack pill turns green.",
      ],
    };
  }
  if (!health?.hasBotToken) {
    return {
      level: "down",
      title: "Missing Slack bot token",
      problem: "SLACK_BOT_TOKEN is not saved, so Team cannot post or download Slack files.",
      steps: [
        "In Slack → your app → OAuth & Permissions, copy the Bot User OAuth Token (xoxb-…).",
        "Paste it into SLACK_BOT_TOKEN below.",
        "Click Save Slack.",
      ],
    };
  }
  if (!health?.hasAppToken) {
    return {
      level: "down",
      title: "Missing Slack app token",
      problem: "SLACK_APP_TOKEN is not saved, so Socket Mode cannot listen for @mentions.",
      steps: [
        "In Slack → your app → enable Socket Mode.",
        "Basic Information → App-Level Tokens → create a token with connections:write (xapp-…).",
        "Paste it into SLACK_APP_TOKEN below.",
        "Click Save Slack and keep the Team UI server running.",
      ],
    };
  }
  if (!health?.connected) {
    return {
      level: "down",
      title: "Slack Socket Mode is down",
      problem:
        health?.lastError ||
        health?.detail ||
        "Tokens are saved, but Socket Mode is not connected — @mentions will not get replies.",
      steps: [
        "Confirm the Team UI server is running (port 3924).",
        "Confirm Socket Mode is enabled on the Slack app.",
        "Confirm SLACK_APP_TOKEN still has connections:write.",
        "Click Save Slack to restart the inbound listener, or restart the Team UI server.",
      ],
    };
  }
  const missingScopes = [];
  if (health?.filesRead === false) missingScopes.push("files:read");
  if (health?.filesWrite === false) missingScopes.push("files:write");
  if (missingScopes.length) {
    const problems = [];
    if (health?.filesRead === false) problems.push("attachments from Slack cannot be downloaded");
    if (health?.filesWrite === false) problems.push("generated images/videos cannot be uploaded to Slack");
    const steps = [
      "Open your Slack app → OAuth & Permissions.",
      `Under Bot Token Scopes, add ${missingScopes.join(" and ")}.`,
      "Reinstall the app to the workspace (required after adding scopes).",
      "Copy the new Bot User OAuth Token (xoxb-…).",
      "Paste it into SLACK_BOT_TOKEN below and click Save Slack.",
    ];
    if (health?.filesRead === false) {
      steps.push("Re-attach the image in Slack (or ask again) after the top-bar pill turns green.");
    }
    if (health?.filesWrite === false) {
      steps.push("Retry the image/video request after the top-bar pill turns green.");
    }
    return {
      level: "warn",
      title: `Slack needs ${missingScopes.join(" and ")}`,
      problem: `Socket Mode is connected, but the bot token is missing ${missingScopes.join(" and ")} — ${problems.join("; ")}.`,
      steps,
    };
  }
  return {
    level,
    title: "Slack needs attention",
    problem: health?.detail || "Slack reported a problem.",
    steps: [
      "Review the Slack credentials below.",
      "Click Validate bot token, then Save Slack.",
      "If @mentions still fail, restart the Team UI server and check the Slack pill again.",
    ],
  };
}

function renderSlackHealthAlert(health) {
  const info = describeSlackHealth(health);
  if (info.level === "ok") {
    return `<div class="slack-health-alert is-ok" data-slack-health-alert>
      <strong>${esc(info.title)}</strong>
      <p>${esc(info.problem)}</p>
    </div>`;
  }
  const steps = info.steps
    .map((step, i) => `<li><span class="slack-health-step-num">${i + 1}</span>${esc(step)}</li>`)
    .join("");
  return `<div class="slack-health-alert is-${esc(info.level)}" data-slack-health-alert role="status">
    <strong>${esc(info.title)}</strong>
    <p>${esc(info.problem)}</p>
    <ol class="slack-health-steps">${steps}</ol>
  </div>`;
}

function applySlackHealthAlert(health = slackHealthState) {
  const host = document.querySelector("[data-slack-health-alert]");
  if (host && health) {
    const wrap = document.createElement("div");
    wrap.innerHTML = renderSlackHealthAlert(health);
    const next = wrap.firstElementChild;
    if (next) host.replaceWith(next);
  }
  const row = document.querySelector('[data-team-app-id="slack"]');
  if (row && row.classList.contains("is-on")) {
    row.classList.remove("is-health-ok", "is-health-attention");
    row.classList.add(health?.level === "ok" ? "is-health-ok" : "is-health-attention");
  }
}

function renderPill(pill, health) {
  if (!pill) return;
  slackHealthState = health;
  const info = describeSlackHealth(health);
  const level = info.level || "down";
  pill.classList.remove("is-ok", "is-warn", "is-down", "is-unknown");
  pill.classList.add(level === "ok" ? "is-ok" : level === "warn" ? "is-warn" : "is-down");
  const label = pill.querySelector(".hs-status-label");
  if (label) label.textContent = "Slack";
  pill.title = `${info.title}\n${info.problem}${info.steps.length ? `\nFix: ${info.steps[0]}` : ""}`;
  pill.setAttribute("aria-label", `Slack status: ${info.title}. ${info.problem}`);
  applySlackHealthAlert(health);
}

async function refreshSlackStatus(pill, ctx) {
  if (!ctx.getTeamId()) {
    pill.classList.remove("is-ok", "is-warn", "is-down");
    pill.classList.add("is-unknown");
    pill.title = "Select a team to check Slack.";
    return;
  }
  try {
    const health = await ctx.api("/api/slack/status");
    renderPill(pill, health);
  } catch (err) {
    renderPill(pill, {
      level: "down",
      detail: err.message || "Failed to check Slack status.",
      connected: false,
      hasBotToken: false,
      hasAppToken: false,
      filesRead: null,
      filesWrite: null,
    });
  }
}

let activePillEl = null;

export default {
  id: "slack",

  stepIcons: {
    "slack.send_channel": "#",
    "slack.send_dm": "@",
    "slack.send_thread": "↳",
  },

  statusWidget: {
    mount(toolbarEl, ctx) {
      toolbarEl.classList.remove("hidden");
      const pill = document.createElement("button");
      pill.type = "button";
      pill.className = "hs-status-pill is-unknown";
      pill.id = "slack-status-pill";
      pill.title = "Checking Slack…";
      pill.setAttribute("aria-live", "polite");
      pill.innerHTML = `<span class="hs-status-dot" aria-hidden="true"></span><span class="hs-status-label">Slack</span>`;
      toolbarEl.appendChild(pill);
      activePillEl = pill;

      const onClick = async () => {
        if (!ctx.getTeamId()) {
          ctx.toast("Open a team first.", true);
          return;
        }
        try {
          if (!slackHealthState) await refreshSlackStatus(pill, ctx);
          const info = describeSlackHealth(slackHealthState || { level: "down" });
          const opened = await ctx.focusTeamAppSettings("slack");
          if (!opened) {
            ctx.toast("Opened Apps, but Slack settings did not load. Refresh and try again.", true);
            return;
          }
          applySlackHealthAlert(slackHealthState);
          const alert = document.querySelector("[data-slack-health-alert]");
          alert?.scrollIntoView({ behavior: "smooth", block: "center" });
          if (info.level !== "ok") {
            ctx.toast(`${info.title}: ${info.problem}`, true);
          } else {
            ctx.toast(`Slack: ${info.problem}`);
          }
        } catch (err) {
          ctx.toast(err.message || "Could not open Slack settings.", true);
        }
      };
      pill.addEventListener("click", onClick);
      refreshSlackStatus(pill, ctx);

      return {
        refresh: () => refreshSlackStatus(pill, ctx),
        destroy: () => {
          pill.removeEventListener("click", onClick);
          pill.remove();
          if (activePillEl === pill) activePillEl = null;
        },
      };
    },
  },

  teamSettings: {
    title: "Slack credentials",
    headerHtml: () =>
      slackHealthState
        ? renderSlackHealthAlert(slackHealthState)
        : `<div data-slack-health-alert class="slack-health-alert is-unknown"><strong>Checking Slack…</strong><p>Live status will appear here.</p></div>`,
    introHtml: `
      <p class="meta">Outbound posts use the bot token. Inbound @mentions also need an app-level token so Socket Mode can listen.</p>
      <p class="meta">In Slack: open your app → enable <strong>Socket Mode</strong> → <strong>Basic Information → App-Level Tokens</strong> create a token with <span class="mono">connections:write</span>. Subscribe to <span class="mono">app_mentions:read</span> (and Event Subscriptions / bot events: <span class="mono">app_mention</span>). To read images/files people attach in Slack, add bot scope <span class="mono">files:read</span>. To send generated images/videos from a member back into Slack, also add bot scope <span class="mono">files:write</span>. Reinstall the app after changing scopes, then save a fresh bot token here.</p>
    `,
    isConfigured: (secrets) => Boolean(secrets.SLACK_BOT_TOKEN && secrets.SLACK_APP_TOKEN),
    healthClass: (on) => {
      if (!on) return "";
      return slackHealthState?.level === "ok" ? "is-health-ok" : "is-health-attention";
    },
    attentionBadge: (on) => {
      if (on && slackHealthState && slackHealthState.level !== "ok") {
        return `<span class="badge pending">needs attention</span>`;
      }
      return null;
    },
    statusText: (secrets) => {
      const botConfigured = Boolean(secrets.SLACK_BOT_TOKEN);
      const appConfigured = Boolean(secrets.SLACK_APP_TOKEN);
      if (botConfigured && appConfigured) {
        return "Bot + app tokens saved — inbound @mentions enabled when Socket Mode is on.";
      }
      if (botConfigured) {
        return "Bot token saved. Add SLACK_APP_TOKEN (xapp-…) to answer @mentions in Slack.";
      }
      return "Add Slack tokens to connect this app.";
    },
    fields: [
      {
        key: "SLACK_BOT_TOKEN",
        label: "SLACK_BOT_TOKEN",
        type: "password",
        placeholder: "xoxb-…",
        configuredKey: "SLACK_BOT_TOKEN",
        trim: false,
      },
      {
        key: "SLACK_APP_TOKEN",
        label: "SLACK_APP_TOKEN",
        type: "password",
        placeholder: "xapp-…",
        configuredKey: "SLACK_APP_TOKEN",
        trim: false,
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/slack/validate",
    validateLabel: "Validate bot token",
    validatingMessage: "Checking with Slack…",
    buildValidatePayload: (values) => ({ SLACK_BOT_TOKEN: values.SLACK_BOT_TOKEN.trim() }),
    formatValidation: (result) => {
      const who = [result.user, result.team].filter(Boolean).join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    formatValidationToast: (result) => {
      const who = [result.user, result.team].filter(Boolean).join(" · ");
      return who ? `Slack token ok — ${who}` : "Slack token ok";
    },
    docsLink: { label: "Open Slack apps", href: "https://api.slack.com/apps" },
    saveLabel: "Save Slack",
    toastSaved: "Slack credentials saved",
    afterRender: () => {
      applySlackHealthAlert(slackHealthState);
    },
    onSaved: async (ctx) => {
      if (activePillEl) {
        await refreshSlackStatus(activePillEl, ctx);
        applySlackHealthAlert(slackHealthState);
      }
    },
  },
};
