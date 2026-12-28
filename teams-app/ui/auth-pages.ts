// Auth page templates and browser scripts rendered by ui/auth.ts.
// Keeps session/token/auth logic in auth.ts separate from HTML/CSS/JS shells.
import { randomBytes } from "node:crypto";
import type { PublicKeyCredentialRequestOptionsJSON } from "@simplewebauthn/server";
import {
  LOGIN_MFA_PATH,
  LOGIN_PATH,
  OIDC_LOGIN_PATH,
  PASSKEY_OPTIONS_PATH,
  PASSKEY_VERIFY_PATH,
  safeNextPath,
} from "./auth-paths.js";

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

function renderAuthShell(
  title: string,
  subtitle: string,
  body: string,
): string {
  return `<!doctype html>
<html lang="en" data-color-scheme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
  <meta name="color-scheme" content="dark" />
  <meta name="robots" content="noindex, nofollow" />
  <meta name="theme-color" content="#141714" />
  <title>${escapeHtml(title)} · Workforce24 Teams</title>
  <link rel="icon" href="/landing/favicon.svg" type="image/svg+xml" />
  <link rel="preload" href="/landing/fonts/Inter-var.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/landing/fonts/InstrumentSerif-400.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/landing/fonts/InstrumentSerif-400-italic.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="preload" href="/landing/fonts/JetBrainsMono-var.woff2" as="font" type="font/woff2" crossorigin />
  <link rel="stylesheet" href="/landing/theme.css?v=8" />
  <link rel="stylesheet" href="/landing/auth.css?v=5" />
</head>
<body class="auth-page">
  <header class="auth-top">
    <div class="auth-top-inner">
      <div class="header-brand">
        <a class="brand" href="{{WORKFORCE_URL}}" aria-label="Workforce24 home">
          <span class="brand-name">Workforce24</span>
        </a>
        <nav class="product-switch" aria-label="Products">
          <a href="{{AGENTS_URL}}">
            <svg class="product-switch-ic" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M12 3l1.8 4.7L18.5 9.5l-4.7 1.8L12 16l-1.8-4.7L5.5 9.5l4.7-1.8L12 3Z" />
              <path d="M19 15l.9 2.1L22 18l-2.1.9L19 21l-.9-2.1L16 18l2.1-.9L19 15Z" />
            </svg>
            Agents
          </a>
          <a href="/" aria-current="page">
            <svg class="product-switch-ic" viewBox="0 0 24 24" aria-hidden="true">
              <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
              <circle cx="9" cy="7" r="4" />
              <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
              <path d="M16 3.13a4 4 0 0 1 0 7.75" />
            </svg>
            Teams
          </a>
        </nav>
      </div>
      <div class="auth-top-actions">
        <a class="auth-nav-link" href="{{WORKFORCE_URL}}">← Back to Workforce24</a>
      </div>
    </div>
  </header>

  <main class="auth-main" id="auth-main">
    <div class="auth-grid">
      <section class="auth-aside">
        <p class="auth-eyebrow">Workforce24 Teams · Cloud-hosted or run locally</p>
        <p class="auth-aside-title">
          Members your team can actually <em class="accent">delegate</em> to.
        </p>
        <p class="auth-aside-copy">
          Sign in to shape members, run AI or app-only workflows, and review every step — in
          cloud-hosted Teams, or a workspace you run locally.
        </p>
        <ul class="auth-points">
          <li>
            <span class="auth-point-mark" aria-hidden="true"></span>
            <span><strong>One stack, cloud or local.</strong> SQLite, YAML, and encrypted state — hosted for you or on your machine.</span>
          </li>
          <li>
            <span class="auth-point-mark" aria-hidden="true"></span>
            <span><strong>AI optional.</strong> Mix model steps with app-only tools, or skip models entirely.</span>
          </li>
          <li>
            <span class="auth-point-mark" aria-hidden="true"></span>
            <span><strong>Every run recorded.</strong> Triggers, steps, outputs, and failures stay auditable.</span>
          </li>
        </ul>
      </section>

      <section class="auth-card">
        <h1 id="auth-title">${escapeHtml(title)}</h1>
        <p class="auth-subtitle">${escapeHtml(subtitle)}</p>
        ${body}
      </section>
    </div>
  </main>

  <footer class="auth-foot">Cloud-hosted or run locally · Git-native · AI optional</footer>
</body>
</html>
`;
}

export function newScriptNonce(): string {
  return randomBytes(16).toString("base64");
}

function safeJsonForScript(value: unknown): string {
  return JSON.stringify(value)
    .replaceAll("<", "\\u003c")
    .replaceAll(">", "\\u003e")
    .replaceAll("&", "\\u0026")
    .replaceAll("\u2028", "\\u2028")
    .replaceAll("\u2029", "\\u2029");
}

export function authPageCsp(nonce?: string): string {
  const scriptSrc = nonce ? `script-src 'nonce-${nonce}' 'self'` : "script-src 'self'";
  return [
    "default-src 'none'",
    "style-src 'self'",
    "font-src 'self' data:",
    "img-src 'self' data:",
    scriptSrc,
    "connect-src 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    "base-uri 'none'",
  ].join("; ");
}

/**
 * Browser-side WebAuthn helper for the sign-in pages. Supports:
 * - `discoverable`: click fetches `/auth/passkey/login/options` and prompts
 *   for any resident passkey for this site.
 * - `bound`: options and a server-signed challenge token are embedded (used
 *   for the password+passkey second factor or as an alternative to TOTP).
 */
function passkeyClientScript(opts: {
  nonce: string;
  mode: "discoverable" | "bound";
  next: string;
  options?: PublicKeyCredentialRequestOptionsJSON;
  challengeToken?: string;
  buttonId: string;
  errorId: string;
}): string {
  const config = safeJsonForScript({
    mode: opts.mode,
    next: opts.next,
    options: opts.options ?? null,
    challengeToken: opts.challengeToken ?? null,
    buttonId: opts.buttonId,
    errorId: opts.errorId,
  });
  return `<script nonce="${escapeHtml(opts.nonce)}">
(function () {
  const config = ${config};
  const btn = document.getElementById(config.buttonId);
  const errEl = document.getElementById(config.errorId);
  function showError(message) {
    if (!errEl) return;
    errEl.textContent = message;
    errEl.hidden = false;
  }
  function clearError() {
    if (!errEl) return;
    errEl.textContent = "";
    errEl.hidden = true;
  }
  function b64urlToBuf(value) {
    const pad = value.length % 4 === 0 ? "" : "=".repeat(4 - (value.length % 4));
    const b64 = String(value).replace(/-/g, "+").replace(/_/g, "/") + pad;
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return bytes;
  }
  function bufToB64url(buf) {
    const bytes = new Uint8Array(buf);
    let bin = "";
    for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin).replace(/\\+/g, "-").replace(/\\//g, "_").replace(/=+$/, "");
  }
  function requestOptions(options) {
    return {
      ...options,
      challenge: b64urlToBuf(options.challenge),
      ...(options.allowCredentials
        ? {
            allowCredentials: options.allowCredentials.map((c) => ({
              ...c,
              id: b64urlToBuf(c.id),
            })),
          }
        : {}),
    };
  }
  function serializeAssertion(credential) {
    const r = credential.response;
    return {
      id: credential.id,
      rawId: bufToB64url(credential.rawId),
      type: credential.type,
      ...(credential.authenticatorAttachment
        ? { authenticatorAttachment: credential.authenticatorAttachment }
        : {}),
      clientExtensionResults:
        typeof credential.getClientExtensionResults === "function"
          ? credential.getClientExtensionResults()
          : {},
      response: {
        clientDataJSON: bufToB64url(r.clientDataJSON),
        authenticatorData: bufToB64url(r.authenticatorData),
        signature: bufToB64url(r.signature),
        ...(r.userHandle ? { userHandle: bufToB64url(r.userHandle) } : {}),
      },
    };
  }
  if (!btn) return;
  btn.addEventListener("click", async () => {
    clearError();
    if (!window.PublicKeyCredential || !navigator.credentials) {
      showError("This browser does not support passkeys. Use your password instead.");
      return;
    }
    btn.disabled = true;
    try {
      let options = config.options;
      let challengeToken = config.challengeToken;
      if (config.mode === "discoverable") {
        const optRes = await fetch(${safeJsonForScript(PASSKEY_OPTIONS_PATH)}, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ next: config.next }),
        });
        const optData = await optRes.json().catch(() => ({}));
        if (!optRes.ok) throw new Error(optData.error || "Could not start passkey sign-in.");
        options = optData.options;
        challengeToken = optData.challengeToken;
      }
      const assertion = await navigator.credentials.get({
        publicKey: requestOptions(options),
      });
      if (!assertion) throw new Error("Passkey sign-in was cancelled.");
      const res = await fetch(${safeJsonForScript(PASSKEY_VERIFY_PATH)}, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          challengeToken,
          response: serializeAssertion(assertion),
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "Passkey sign-in failed.");
      window.location.assign(data.redirect || config.next || "/");
    } catch (err) {
      showError(err && err.message ? err.message : "Passkey sign-in failed.");
      btn.disabled = false;
    }
  });
})();
</script>`;
}

function passkeyButtonBlock(nonce: string, next: string, mode: "discoverable"): string {
  return `<div class="auth-divider">or</div>
    <button type="button" class="auth-passkey" id="auth-passkey-btn">Sign in with a passkey</button>
    <div class="auth-error" id="auth-passkey-error" role="alert" hidden></div>
    ${passkeyClientScript({
      nonce,
      mode,
      next,
      buttonId: "auth-passkey-btn",
      errorId: "auth-passkey-error",
    })}`;
}

export function renderLoginPage(opts: {
  next: string;
  error?: string;
  username?: string;
  oidc?: { label: string } | null;
  scriptNonce?: string;
}): string {
  const nextPath = safeNextPath(opts.next);
  const next = escapeHtml(nextPath);
  const username = escapeHtml(opts.username ?? "");
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  const sso = opts.oidc
    ? `<div class="auth-divider">or</div>
    <a class="auth-sso" href="${OIDC_LOGIN_PATH}?next=${encodeURIComponent(nextPath)}">Sign in with ${escapeHtml(opts.oidc.label)}</a>`
    : "";
  const passkey = opts.scriptNonce ? passkeyButtonBlock(opts.scriptNonce, nextPath, "discoverable") : "";
  return renderAuthShell(
    "Sign in",
    "Sign in with your Workforce24 account.",
    `${error}
    <form method="post" action="${LOGIN_PATH}">
      <input type="hidden" name="next" value="${next}" />
      <label for="auth-username">Username</label>
      <input id="auth-username" name="username" type="text" value="${username}" autocomplete="username" autocapitalize="none" spellcheck="false" required autofocus />
      <label for="auth-password">Password</label>
      <input id="auth-password" name="password" type="password" autocomplete="current-password" required />
      <button type="submit">Sign in</button>
    </form>${passkey}${sso}`,
  );
}

export function renderMfaPage(opts: {
  next: string;
  challenge: string;
  error?: string;
  username?: string;
  passkey?: {
    options: PublicKeyCredentialRequestOptionsJSON;
    challengeToken: string;
  } | null;
  scriptNonce?: string;
}): string {
  const nextPath = safeNextPath(opts.next);
  const next = escapeHtml(nextPath);
  const challenge = escapeHtml(opts.challenge);
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  const passkeyBlock =
    opts.passkey && opts.scriptNonce
      ? `<div class="auth-divider">or</div>
    <button type="button" class="auth-passkey" id="auth-passkey-btn">Use a passkey instead</button>
    <div class="auth-error" id="auth-passkey-error" role="alert" hidden></div>
    ${passkeyClientScript({
      nonce: opts.scriptNonce,
      mode: "bound",
      next: nextPath,
      options: opts.passkey.options,
      challengeToken: opts.passkey.challengeToken,
      buttonId: "auth-passkey-btn",
      errorId: "auth-passkey-error",
    })}`
      : "";
  return renderAuthShell(
    "Two-factor authentication",
    "Enter the 6-digit code from your authenticator app, or a one-time recovery code.",
    `${error}
    <form method="post" action="${LOGIN_MFA_PATH}">
      <input type="hidden" name="next" value="${next}" />
      <input type="hidden" name="challenge" value="${challenge}" />
      <label for="auth-code">Authentication code</label>
      <input id="auth-code" name="code" type="text" inputmode="text" autocomplete="one-time-code" autocapitalize="characters" spellcheck="false" required autofocus />
      <button type="submit">Verify code</button>
    </form>${passkeyBlock}`,
  );
}

export function renderPasskeyPage(opts: {
  next: string;
  options: PublicKeyCredentialRequestOptionsJSON;
  challengeToken: string;
  error?: string;
  scriptNonce: string;
}): string {
  const nextPath = safeNextPath(opts.next);
  const error = opts.error
    ? `<div class="auth-error" role="alert">${escapeHtml(opts.error)}</div>`
    : "";
  return renderAuthShell(
    "Use your passkey",
    "Confirm it's you with Face ID, Touch ID, Windows Hello, or your security key to finish signing in.",
    `${error}
    <button type="button" class="auth-passkey" id="auth-passkey-btn">Continue with a passkey</button>
    <div class="auth-error" id="auth-passkey-error" role="alert" hidden></div>
    <p class="auth-hint"><a class="auth-back" href="${LOGIN_PATH}?next=${encodeURIComponent(nextPath)}">Use your password instead</a></p>
    ${passkeyClientScript({
      nonce: opts.scriptNonce,
      mode: "bound",
      next: nextPath,
      options: opts.options,
      challengeToken: opts.challengeToken,
      buttonId: "auth-passkey-btn",
      errorId: "auth-passkey-error",
    })}`,
  );
}

