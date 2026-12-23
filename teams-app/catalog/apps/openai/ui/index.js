function formatOpenAIValidationSummary(result) {
  const parts = [];
  if (result.source) parts.push(`key ${result.source === "saved" ? "saved" : "provided"}`);
  if (typeof result.models_count === "number") {
    parts.push(`${result.models_count} model${result.models_count === 1 ? "" : "s"} visible`);
  }
  return parts.join(" · ") || "connected";
}

export default {
  id: "openai",

  teamSettings: {
    title: "OpenAI Image API key",
    introHtml: `<p class="meta">Shared team <span class="mono">OPENAI_API_KEY</span> used for OpenAI Image and chat. This is the same team secret used by <strong>Team Settings → Providers → OpenAI</strong>, so an already-configured provider key shows here as configured. Images use the OpenAI base URL from Providers (or <span class="mono">OPENAI_BASE_URL</span>).</p>`,
    isConfigured: (secrets) => Boolean(secrets.OPENAI_API_KEY),
    statusText: (secrets) =>
      secrets.OPENAI_API_KEY
        ? "OPENAI_API_KEY saved. Images use OpenAI Image."
        : "Add the team's OpenAI API key here — or under Team Settings → Providers → OpenAI — to enable image generation.",
    fields: [
      {
        key: "OPENAI_API_KEY",
        label: "OPENAI_API_KEY",
        type: "password",
        placeholder: "sk-…",
        configuredKey: "OPENAI_API_KEY",
        trim: false,
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/openai/validate",
    validateLabel: "Test key",
    validatingMessage: "Checking with OpenAI…",
    formatValidation: (result) => `Valid (${formatOpenAIValidationSummary(result)})`,
    formatValidationToast: (result) =>
      `OpenAI key ok — ${formatOpenAIValidationSummary(result)}`,
    docsLink: {
      label: "Open OpenAI API keys",
      href: "https://platform.openai.com/api-keys",
    },
    saveLabel: "Save OpenAI",
    toastSaved: "OpenAI API key saved",
  },
};
