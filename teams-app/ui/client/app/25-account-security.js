// 25-account-security.js — Self-service WebAuthn passkey enrollment and management.

function accountB64urlToBuf(value) {
  const raw = String(value || "");
  const pad = raw.length % 4 === 0 ? "" : "=".repeat(4 - (raw.length % 4));
  const b64 = raw.replace(/-/g, "+").replace(/_/g, "/") + pad;
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

function accountBufToB64url(buf) {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

function accountCreationOptions(options) {
  return {
    ...options,
    challenge: accountB64urlToBuf(options.challenge),
    user: { ...options.user, id: accountB64urlToBuf(options.user.id) },
    ...(options.excludeCredentials
      ? {
          excludeCredentials: options.excludeCredentials.map((cred) => ({
            ...cred,
            id: accountB64urlToBuf(cred.id),
          })),
        }
      : {}),
  };
}

function accountSerializeRegistration(credential) {
  const response = credential.response;
  const transports =
    typeof response.getTransports === "function" ? response.getTransports() : undefined;
  return {
    id: credential.id,
    rawId: accountBufToB64url(credential.rawId),
    type: credential.type,
    ...(credential.authenticatorAttachment
      ? { authenticatorAttachment: credential.authenticatorAttachment }
      : {}),
    clientExtensionResults:
      typeof credential.getClientExtensionResults === "function"
        ? credential.getClientExtensionResults()
        : {},
    response: {
      clientDataJSON: accountBufToB64url(response.clientDataJSON),
      attestationObject: accountBufToB64url(response.attestationObject),
      ...(transports ? { transports } : {}),
      ...(typeof response.getPublicKeyAlgorithm === "function"
        ? { publicKeyAlgorithm: response.getPublicKeyAlgorithm() }
        : {}),
    },
  };
}

function formatAccountDate(value) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function renderAccountPasskeys(passkeys = []) {
  const list = document.getElementById("account-passkeys-list");
  const countEl = document.getElementById("account-passkeys-count");
  if (countEl) {
    countEl.textContent = passkeys.length
      ? `${passkeys.length} ${passkeys.length === 1 ? "passkey" : "passkeys"}`
      : "";
  }
  if (!list) return;
  if (!passkeys.length) {
    list.innerHTML = `<p class="empty settings-empty">No passkeys yet. Add one to sign in with Face ID, Touch ID, Windows Hello, or a security key.</p>`;
    return;
  }
  list.innerHTML = passkeys
    .map((passkey) => {
      const meta = [
        formatAccountDate(passkey.created_at) ? `Added ${formatAccountDate(passkey.created_at)}` : "",
        passkey.last_used_at ? `Last used ${formatAccountDate(passkey.last_used_at)}` : "Never used",
        passkey.backed_up ? "Synced" : "",
      ]
        .filter(Boolean)
        .join(" · ");
      return `<div class="item team-user-row" data-account-passkey="${escapeHtml(passkey.id)}">
        <div class="team-user-copy">
          <strong>${escapeHtml(passkey.name || "Passkey")}</strong>
          <span class="meta">${escapeHtml(meta)}</span>
        </div>
        <div class="row-actions">
          <button type="button" class="ghost small danger" data-remove-account-passkey="${escapeHtml(passkey.id)}">Remove</button>
        </div>
      </div>`;
    })
    .join("");
}

async function loadAccountPasskeys() {
  if (!document.getElementById("account-passkeys-list")) return;
  try {
    const payload = await api("/api/auth/passkeys", { method: "GET" });
    renderAccountPasskeys(payload.passkeys || []);
  } catch {
    // Not fatal: the panel is hidden from members or when the session expired.
  }
}

document.getElementById("account-passkey-add-form")?.addEventListener("submit", async (event) => {
  event.preventDefault();
  const form = event.target;
  const btn = document.getElementById("account-passkey-add-btn");
  const passwordInput = document.getElementById("account-passkey-password");
  const nameInput = document.getElementById("account-passkey-name");
  const password = String(passwordInput?.value || "");
  const name = String(nameInput?.value || "").trim();
  if (!window.PublicKeyCredential || !navigator.credentials) {
    toast("This browser does not support passkeys.", true);
    return;
  }
  if (btn) btn.disabled = true;
  try {
    const start = await api("/api/auth/passkeys/options", {
      method: "POST",
      body: JSON.stringify({ password }),
    });
    const credential = await navigator.credentials.create({
      publicKey: accountCreationOptions(start.options),
    });
    if (!credential) throw new Error("Passkey creation was cancelled.");
    const result = await api("/api/auth/passkeys/verify", {
      method: "POST",
      body: JSON.stringify({
        challengeToken: start.challengeToken,
        response: accountSerializeRegistration(credential),
        name,
      }),
    });
    renderAccountPasskeys(result.passkeys || []);
    form.reset();
    toast(`Added passkey${result.passkey?.name ? ` "${result.passkey.name}"` : ""}`);
  } catch (err) {
    toast(err && err.message ? err.message : "Could not add passkey", true);
  } finally {
    if (btn) btn.disabled = false;
  }
});

document.getElementById("account-passkeys-list")?.addEventListener("click", async (event) => {
  const btn = event.target.closest("[data-remove-account-passkey]");
  if (!btn) return;
  const credentialId = btn.dataset.removeAccountPasskey;
  const passwordInput = document.getElementById("account-passkey-password");
  let password = String(passwordInput?.value || "");
  if (!password) {
    password = window.prompt("Confirm your password to remove this passkey:");
    if (!password) return;
  }
  btn.disabled = true;
  try {
    const result = await api(`/api/auth/passkeys/${encodeURIComponent(credentialId)}`, {
      method: "DELETE",
      body: JSON.stringify({ password }),
    });
    renderAccountPasskeys(result.passkeys || []);
    if (passwordInput) passwordInput.value = "";
    toast("Passkey removed");
  } catch (err) {
    toast(err && err.message ? err.message : "Could not remove passkey", true);
    btn.disabled = false;
  }
});

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    loadAccountPasskeys().catch(() => {});
  });
} else {
  loadAccountPasskeys().catch(() => {});
}
