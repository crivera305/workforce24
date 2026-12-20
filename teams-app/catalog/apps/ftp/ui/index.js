export default {
  id: "ftp",

  teamSettings: {
    needsCredentials: false,
    isConfigured: () => true,
    noticeHtml: `<p class="meta">FTP is enabled at the team level. Configure the server host, credentials, and root folder per member under <strong>Member → Apps</strong>.</p>`,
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
