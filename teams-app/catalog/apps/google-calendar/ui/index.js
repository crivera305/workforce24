// Google Calendar (Composio-backed) Team Settings UI.
// The API key uses the generic declarative secret form; connection status and
// the OAuth Connect Link flow are mounted below it by afterRender.

const APP_ID = "google-calendar";
const boundPanels = new WeakMap();

function appPanel(root) {
  const scope = root && typeof root.querySelector === "function" ? root : document;
  return scope.querySelector(`[data-team-app-config="${APP_ID}"]`);
}

function panelPart(panel, selector) {
  return panel && typeof panel.querySelector === "function"
    ? panel.querySelector(selector)
    : null;
}

function showElement(el, visible) {
  if (!el) return;
  el.hidden = !visible;
  el.style.display = visible ? "" : "none";
}

async function refreshConnectionStatus(panel, hostCtx) {
  const statusEl = panelPart(panel, "[data-google-calendar-status]");
  const connectBtn = panelPart(panel, "[data-google-calendar-connect]");
  const disconnectBtn = panelPart(panel, "[data-google-calendar-disconnect]");
  const linkEl = panelPart(panel, "[data-google-calendar-connect-link]");
  if (!statusEl || !connectBtn || !disconnectBtn) return;
  statusEl.textContent = "Checking connection…";
  showElement(connectBtn, false);
  showElement(disconnectBtn, false);
  if (linkEl) {
    showElement(linkEl, false);
    linkEl.textContent = "";
  }
  try {
    const status = await hostCtx.api("/api/google-calendar/status");
    if (!status.configured) {
      statusEl.textContent =
        "Composio is not configured. A platform administrator must add a Composio Project API key in Super Admin → Integrations.";
      return;
    }
    if (status.connected) {
      const who = status.alias ? ` (${status.alias})` : "";
      statusEl.textContent = `Connected for this team${who}.`;
      showElement(disconnectBtn, true);
      return;
    }
    const state = status.status ? ` (last status: ${status.status})` : "";
    statusEl.textContent = status.error
      ? `Connection check failed: ${status.error}`
      : `Not connected${state}. Click Connect Google Calendar to authorize.`;
    showElement(connectBtn, true);
  } catch (err) {
    statusEl.textContent = `Could not check connection: ${err.message || err}`;
    showElement(connectBtn, true);
  }
}

async function startConnect(panel, hostCtx) {
  const statusEl = panelPart(panel, "[data-google-calendar-status]");
  const connectBtn = panelPart(panel, "[data-google-calendar-connect]");
  const linkEl = panelPart(panel, "[data-google-calendar-connect-link]");
  if (!connectBtn) return;
  connectBtn.disabled = true;
  if (statusEl) statusEl.textContent = "Creating Composio connect link…";
  if (linkEl) {
    showElement(linkEl, false);
    linkEl.textContent = "";
  }
  try {
    const result = await hostCtx.api("/api/google-calendar/connect", {
      method: "POST",
      body: JSON.stringify({}),
    });
    if (result.already_connected) {
      hostCtx.toast?.("Google Calendar is already connected.");
      await refreshConnectionStatus(panel, hostCtx);
      return;
    }
    if (!result.redirect_url) {
      throw new Error("Composio did not return a connect URL.");
    }
    const target = String(result.redirect_url);
    if (linkEl && statusEl) {
      statusEl.textContent = "Redirecting to Google sign-in…";
      showElement(linkEl, true);
      linkEl.textContent = "If you are not redirected, ";
      const anchor = document.createElement("a");
      anchor.href = target;
      anchor.target = "_blank";
      anchor.rel = "noopener noreferrer";
      anchor.textContent = "open the Google sign-in link";
      linkEl.appendChild(anchor);
      linkEl.appendChild(document.createTextNode("."));
    }
    window.location.assign(target);
  } catch (err) {
    if (statusEl) statusEl.textContent = `Could not start connection: ${err.message || err}`;
    hostCtx.toast?.(err.message || "Could not start Google Calendar connection", true);
  } finally {
    connectBtn.disabled = false;
  }
}

async function disconnectAccount(panel, hostCtx) {
  const statusEl = panelPart(panel, "[data-google-calendar-status]");
  const disconnectBtn = panelPart(panel, "[data-google-calendar-disconnect]");
  if (!window.confirm("Disconnect Google Calendar for this team? Composio will revoke the stored connection.")) {
    return;
  }
  if (disconnectBtn) disconnectBtn.disabled = true;
  if (statusEl) statusEl.textContent = "Disconnecting Google Calendar…";
  try {
    const result = await hostCtx.api("/api/google-calendar/disconnect", {
      method: "POST",
      body: JSON.stringify({}),
    });
    const count = Number(result.disconnected || 0);
    hostCtx.toast?.(
      count > 0 ? `Disconnected Google Calendar (${count}).` : "Google Calendar was not connected.",
    );
    await refreshConnectionStatus(panel, hostCtx);
  } catch (err) {
    if (statusEl) statusEl.textContent = `Could not disconnect: ${err.message || err}`;
    hostCtx.toast?.(err.message || "Could not disconnect Google Calendar", true);
  } finally {
    if (disconnectBtn) disconnectBtn.disabled = false;
  }
}

function bindConnectionWidget(containerEl, hostCtx) {
  const panel = appPanel(containerEl);
  if (!panel || boundPanels.has(panel)) return;

  const actions = panelPart(panel, ".form-actions");
  const statusNode = panelPart(panel, "[data-team-app-status]");
  const card = document.createElement("div");
  card.className = "team-app-config";
  card.dataset.googleCalendarConnectionWidget = "true";
  card.style.marginTop = "12px";
  card.innerHTML = `
    <strong>Connection</strong>
    <p class="meta" data-google-calendar-status aria-live="polite">Checking connection…</p>
    <div class="form-actions">
      <button type="button" class="ghost" data-google-calendar-refresh>Refresh status</button>
      <button type="button" class="ghost" data-google-calendar-connect style="display:none" hidden>Connect Google Calendar</button>
      <button type="button" class="ghost danger" data-google-calendar-disconnect style="display:none" hidden>Disconnect</button>
    </div>
    <p class="meta" data-google-calendar-connect-link style="display:none" hidden></p>
  `;
  if (actions?.parentNode === panel) {
    panel.insertBefore(card, actions);
  } else if (statusNode?.parentNode) {
    statusNode.parentNode.insertBefore(card, statusNode.nextSibling);
  } else {
    panel.appendChild(card);
  }

  const controller = new AbortController();
  card.addEventListener(
    "click",
    (event) => {
      if (event.target.closest?.("[data-google-calendar-refresh]")) {
        event.preventDefault();
        void refreshConnectionStatus(panel, hostCtx);
        return;
      }
      if (event.target.closest?.("[data-google-calendar-connect]")) {
        event.preventDefault();
        void startConnect(panel, hostCtx);
        return;
      }
      if (event.target.closest?.("[data-google-calendar-disconnect]")) {
        event.preventDefault();
        void disconnectAccount(panel, hostCtx);
      }
    },
    { signal: controller.signal },
  );
  boundPanels.set(panel, controller);
  void refreshConnectionStatus(panel, hostCtx);
}

export default {
  id: APP_ID,

  teamSettings: {
    title: "Google Calendar via Composio",
    introHtml: `
      <p class="meta">Connect Google Calendar through <strong>Composio</strong>. A platform administrator configures the shared Composio Project API key once in <strong>Super Admin → Integrations</strong>; teams do not enter the key here. After that, click <strong>Connect Google Calendar</strong> to authorize this team's Google account. Composio stores and refreshes OAuth tokens; Teams only keeps a team-scoped connection.</p>
    `,
    needsCredentials: true,
    isConfigured: (secrets) => Boolean(secrets.COMPOSIO_API_KEY),
    statusText: (secrets) =>
      secrets.COMPOSIO_API_KEY
        ? "Composio is configured by a platform administrator. Connect or check the Google Calendar account below."
        : "Not configured. A platform administrator must add a Composio Project API key in Super Admin → Integrations.",
    fields: [],
    afterRender: bindConnectionWidget,
  },
};
