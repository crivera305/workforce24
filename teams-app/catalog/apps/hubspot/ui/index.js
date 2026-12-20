export default {
  id: "hubspot",

  teamSettings: {
    title: "HubSpot credentials",
    introHtml: `
      <p class="meta">Create or open a HubSpot <strong>legacy private app</strong> with CRM scopes (contacts, deals, tickets, notes), then paste its access token here.</p>
      <p class="meta">Log in to your HubSpot <strong>account</strong> (not the public docs site), then open <strong>Development → Legacy apps</strong> → app → <strong>Auth</strong> → copy the access token. New integrations can also use <strong>Development → Keys</strong>.</p>
    `,
    isConfigured: (secrets) => Boolean(secrets.HUBSPOT_ACCESS_TOKEN),
    statusText: (secrets) =>
      secrets.HUBSPOT_ACCESS_TOKEN
        ? "Private app access token saved."
        : "Add a HubSpot private app access token to connect this app.",
    fields: [
      {
        key: "HUBSPOT_ACCESS_TOKEN",
        label: "HUBSPOT_ACCESS_TOKEN",
        type: "password",
        placeholder: "pat-…",
        configuredKey: "HUBSPOT_ACCESS_TOKEN",
        trim: false,
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/hubspot/validate",
    validateLabel: "Validate token",
    validatingMessage: "Checking with HubSpot…",
    formatValidation: (result) => {
      const who = [result.hub_domain, result.portal_id ? `portal ${result.portal_id}` : null]
        .filter(Boolean)
        .join(" · ");
      return who ? `Valid (${result.source}): ${who}` : `Valid (${result.source})`;
    },
    formatValidationToast: (result) => {
      const who = [result.hub_domain, result.portal_id ? `portal ${result.portal_id}` : null]
        .filter(Boolean)
        .join(" · ");
      return who ? `HubSpot token ok — ${who}` : "HubSpot token ok";
    },
    docsLink: { label: "Log in to HubSpot", href: "https://app.hubspot.com/login" },
    saveLabel: "Save HubSpot",
    toastSaved: "HubSpot credentials saved",
  },
};
