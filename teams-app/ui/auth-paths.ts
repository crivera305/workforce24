// Shared auth route paths and safe redirect normalization.
export const LOGIN_PATH = "/login";
export const LOGIN_MFA_PATH = "/login/mfa";
export const LOGOUT_PATH = "/logout";
export const OIDC_LOGIN_PATH = "/auth/oidc/login";
export const OIDC_CALLBACK_PATH = "/auth/oidc/callback";
export const PASSKEY_OPTIONS_PATH = "/auth/passkey/login/options";
export const PASSKEY_VERIFY_PATH = "/auth/passkey/login/verify";

export function safeNextPath(raw: string | null | undefined): string {
  const value = (raw ?? "").trim();
  if (!value) return "/";
  if (!value.startsWith("/") || value.startsWith("//") || value.includes("\\")) return "/";
  if (/[\u0000-\u001f\u007f]/.test(value)) return "/";
  if (value === LOGIN_PATH || value.startsWith(`${LOGIN_PATH}?`) || value === LOGOUT_PATH) {
    return "/";
  }
  return value;
}
