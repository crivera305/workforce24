export default {
  id: "browser",

  teamSettings: {
    title: "Browser integration",
    needsCredentials: false,
    isConfigured: () => true,
    introHtml: `
      <p class="meta">Every team gets a headless Chromium browser out of the box through the bundled Docker Compose <span class="mono">browser</span> sidecar. Members who are granted Browser tools can navigate pages, read content, click and type, search the web, and capture screenshots.</p>
      <p class="meta">Leave the override blank to use the built-in browser. To connect a hosted CDP provider (Browserless, Browserbase, or Chrome started with <span class="mono">--remote-debugging-port</span>), paste its <span class="mono">http(s)://</span> CDP endpoint below.</p>
    `,
    statusText: () =>
      "Built-in headless browser is available by default. Leave the field blank to use it, or paste a custom CDP endpoint.",
    fields: [
      {
        key: "BROWSER_CDP_URL",
        label: "Custom CDP endpoint (BROWSER_CDP_URL, optional)",
        type: "password",
        placeholder: "Leave blank for the built-in browser (http://browser:9222)",
        trim: true,
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/browser/validate",
    validateLabel: "Test connection",
    validatingMessage: "Connecting to browser…",
    formatValidation: (result) => {
      const where = result?.endpoint ? ` at ${result.endpoint}` : "";
      const who = result?.browser ? ` (${result.browser})` : "";
      return result?.built_in
        ? `Built-in browser ready${who}${where}`
        : `Connected${who}${where}`;
    },
    formatValidationToast: (result, fallback) =>
      result?.built_in ? "Built-in browser is ready" : `Browser connected${result?.browser ? ` — ${result.browser}` : ""}` || fallback,
    docsLink: {
      label: "About CDP endpoints",
      href: "https://chromedevtools.github.io/devtools-protocol/",
    },
    saveLabel: "Save Browser",
    toastSaved: "Browser settings saved for this team",
    afterRender(containerEl, hostCtx) {
      const panel = containerEl?.querySelector?.('[data-team-app-config="browser"]');
      const statusEl = panel?.querySelector?.("[data-team-app-status]");
      if (!panel || !statusEl || typeof hostCtx?.api !== "function") return;
      hostCtx
        .api("/api/browser/status")
        .then((status) => {
          if (!panel.isConnected) return;
          if (status?.ok) {
            const who = status.browser ? ` — ${status.browser}` : "";
            statusEl.textContent = status.built_in
              ? `Built-in browser ready${who} at ${status.endpoint}.`
              : `Custom CDP endpoint reachable${who} at ${status.endpoint}.`;
          } else {
            statusEl.textContent = `Browser not reachable yet: ${
              status?.error || "connection failed"
            }`;
          }
        })
        .catch(() => {
          // Status probe is best-effort; keep the static hint on failure.
        });
    },
  },
};
