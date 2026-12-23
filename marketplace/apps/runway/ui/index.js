function formatRunwayValidationSummary(result) {
  const parts = [];
  if (result.source) parts.push(`key ${result.source === "saved" ? "saved" : "provided"}`);
  if (typeof result.credit_balance === "number") {
    parts.push(`${result.credit_balance} credit${result.credit_balance === 1 ? "" : "s"} available`);
  }
  return parts.join(" · ") || "connected";
}

export default {
  id: "runway",

  teamSettings: {
    title: "Runway API key",
    introHtml: `<p class="meta">Shared team <span class="mono">RUNWAYML_API_SECRET</span> used by the Runway app to generate real AI videos from prompts and images (Seedance, Muse Video, PixVerse, Kling). Create an API key in the Runway Dev portal; generation is billed to that Runway account per second of video.</p>`,
    isConfigured: (secrets) => Boolean(secrets.RUNWAYML_API_SECRET),
    statusText: (secrets) =>
      secrets.RUNWAYML_API_SECRET
        ? "RUNWAYML_API_SECRET saved. Members can generate videos with the Runway app."
        : "Add the team's Runway Dev API secret to enable AI video generation.",
    fields: [
      {
        key: "RUNWAYML_API_SECRET",
        label: "RUNWAYML_API_SECRET",
        type: "password",
        placeholder: "key_…",
        configuredKey: "RUNWAYML_API_SECRET",
        trim: false,
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/runway/validate",
    validateLabel: "Test key",
    validatingMessage: "Checking with Runway…",
    formatValidation: (result) => `Valid (${formatRunwayValidationSummary(result)})`,
    formatValidationToast: (result) =>
      `Runway key ok — ${formatRunwayValidationSummary(result)}`,
    docsLink: {
      label: "Open Runway Dev API keys",
      href: "https://dev.runway.com/",
    },
    saveLabel: "Save Runway",
    toastSaved: "Runway API key saved",
  },
};
