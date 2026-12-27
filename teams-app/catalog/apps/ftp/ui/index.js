export default {
  id: "ftp",

  teamSettings: {
    title: "FTP team defaults",
    introHtml: `<p class="meta">Optional shared FTP defaults. Each member can set its own FTP connection under <strong>Member → Apps → FTP</strong>; members without their own values inherit these.</p>`,
    needsCredentials: false,
    isConfigured: () => true,
    statusText: (secrets) =>
      secrets.FTP_HOST && secrets.FTP_USER && secrets.FTP_PASSWORD
        ? "Team FTP defaults saved. Members without their own FTP settings inherit them."
        : "Optional: add a host, username, and password for the team default FTP connection.",
    fields: [
      {
        key: "FTP_HOST",
        label: "Host",
        type: "text",
        placeholder: "ftp.example.com",
        valueKey: "FTP_HOST_VALUE",
      },
      {
        key: "FTP_PORT",
        label: "Port",
        type: "text",
        placeholder: "21",
        valueKey: "FTP_PORT_VALUE",
      },
      {
        key: "FTP_SECURE",
        label: "Encryption",
        type: "select",
        defaultValue: "explicit",
        valueKey: "FTP_SECURE_VALUE",
        options: [
          { value: "explicit", label: "FTPS — explicit (AUTH TLS)" },
          { value: "implicit", label: "FTPS — implicit (port 990)" },
          { value: "none", label: "Plain FTP (not recommended)" },
        ],
      },
      {
        key: "FTP_USER",
        label: "Username",
        type: "text",
        placeholder: "uploader",
        valueKey: "FTP_USER_VALUE",
      },
      {
        key: "FTP_PASSWORD",
        label: "FTP_PASSWORD",
        type: "password",
        placeholder: "password",
        configuredKey: "FTP_PASSWORD",
        trim: false,
      },
      {
        key: "FTP_ROOT",
        label: "Root folder",
        type: "text",
        placeholder: "/incoming (blank = whole account)",
        valueKey: "FTP_ROOT_VALUE",
      },
    ],
    validateEndpoint: "/api/team-settings/secrets/ftp/validate",
    validateLabel: "Test connection",
    validatingMessage: "Connecting to FTP…",
    formatValidation: (result) =>
      `Connected to ${result.host}:${result.port} as ${result.user} (root ${result.root || "/"})`,
    formatValidationToast: (result) => `FTP connection ok — ${result.host}:${result.port}`,
    saveLabel: "Save FTP defaults",
    toastSaved: "Team FTP defaults saved",
  },

  memberSettings: {
    title: "FTP connection",
    introHtml: `<p class="meta">This member uploads and downloads inside this FTP account. Remote paths are relative to the root folder below.</p>`,
    statusText: (cfg) =>
      cfg?.configured
        ? `Connected as ${cfg.user} to ${cfg.host}:${cfg.port} (root ${cfg.root || "/"}).`
        : cfg?.host
          ? "Add the username and password to finish connecting."
          : "Add the FTP server host, username, and password for this member.",
    fields: [
      { key: "host", label: "Host", type: "text", placeholder: "ftp.example.com" },
      { key: "port", label: "Port", type: "text", placeholder: "21" },
      {
        key: "secure",
        label: "Encryption",
        type: "select",
        defaultValue: "explicit",
        options: [
          { value: "explicit", label: "FTPS — explicit (AUTH TLS)" },
          { value: "implicit", label: "FTPS — implicit (port 990)" },
          { value: "none", label: "Plain FTP (not recommended)" },
        ],
      },
      { key: "user", label: "Username", type: "text", placeholder: "uploader" },
      {
        key: "password",
        label: "Password",
        type: "password",
        placeholder: "password",
        configuredKey: "passwordConfigured",
        autocomplete: "new-password",
        trim: false,
      },
      {
        key: "root",
        label: "Root folder",
        type: "text",
        defaultValue: "/",
        placeholder: "/incoming (blank = whole account)",
      },
    ],
    renderFields: (data, renderField) => {
      const byKey = Object.fromEntries(
        [
          { key: "host", label: "Host", type: "text", placeholder: "ftp.example.com" },
          {
            key: "port",
            label: "Port",
            type: "text",
            placeholder: data?.secure === "implicit" ? "990" : "21",
          },
          {
            key: "secure",
            label: "Encryption",
            type: "select",
            defaultValue: "explicit",
            options: [
              { value: "explicit", label: "FTPS — explicit (AUTH TLS)" },
              { value: "implicit", label: "FTPS — implicit (port 990)" },
              { value: "none", label: "Plain FTP (not recommended)" },
            ],
          },
          { key: "user", label: "Username", type: "text", placeholder: "uploader" },
          {
            key: "password",
            label: "Password",
            type: "password",
            placeholder: "password",
            configuredKey: "passwordConfigured",
            autocomplete: "new-password",
            trim: false,
          },
          {
            key: "root",
            label: "Root folder",
            type: "text",
            defaultValue: "/",
            placeholder: "/incoming (blank = whole account)",
          },
        ].map((f) => [f.key, f]),
      );
      return `
        ${renderField(byKey.host)}
        <div class="grid-2">${renderField(byKey.port)}${renderField(byKey.secure)}</div>
        <div class="grid-2">${renderField(byKey.user)}${renderField(byKey.password)}</div>
        ${renderField(byKey.root)}
      `;
    },
    validateLabel: "Test connection",
    validatingMessage: "Connecting to FTP server…",
    formatValidation: (res) =>
      `Connected to ${res.host}:${res.port} (root ${res.root}) — ${res.entries ?? 0} entries`,
    saveLabel: "Save FTP",
    toastSaved: "Member FTP settings saved",
  },
};
