---
title: Access Control Policy
owner: Security Owner
approver: Management
version: 1.0
effective_date: 2026-12-24
last_reviewed: 2026-12-24
next_review: 2027-12-24
review_cadence: annual
---

# Access Control Policy

## 1. Purpose

Define how access to Workforce24 systems, the Teams portal, infrastructure, source
code, and customer data is granted, authenticated, authorized, reviewed, and
revoked.

## 2. Scope

All human and machine access to production, staging, development, source code,
CI/CD, secrets, backups, and subservice provider consoles.

## 3. Account Management

- **Unique accounts.** Every user has a unique named account; shared accounts
  are prohibited for interactive access.
- **Least privilege.** Access is granted only as required for job duties.
- **Provisioning.** Access requests are approved by the Security Owner or a
  system owner before provisioning and recorded in the access-request log.
- **Privileged access.** Administrative privileges are limited to named
  administrators and require MFA.
- **Termination.** Access must be revoked within 24 hours of termination or
  role change (immediately for involuntary termination). Offboarding checklist
  evidence is retained.
- **Access reviews.** The Security Owner reviews user accounts, roles, and
  privileged access at least quarterly and after material personnel changes.
  Results are recorded using [`templates/access-review.md`](../templates/access-review.md).

## 4. Authentication

- Production portal accounts require a salted password hash (scrypt) and
  support TOTP MFA with hashed single-use recovery codes, WebAuthn passkeys
  (device-bound or synced credentials with mandatory user verification), and
  OIDC SSO.
- MFA is mandatory for production administrators and strongly recommended for
  all production users. `TEAMS_REQUIRE_MFA_FOR_ADMINS=1` enforces TOTP or
  passkey MFA for admin password sign-in (break-glass enrollment is logged as a
  high-severity security event). Passkeys may also be used for passwordless
  sign-in; challenges are single-use, short-lived, origin-bound, and verified
  server-side against the relying-party ID.
- Passkey registrations and removals require password confirmation, are capped
  per account, and emit `auth.passkey_*` security events; resetting MFA removes
  all passkeys as well as TOTP enrollment.
- Passwords meet minimum length/complexity requirements and are never stored or
  logged in plaintext. Login attempts are rate limited.
- Service-to-service access uses scoped credentials/tokens, rotated on a
  defined schedule or immediately on suspected compromise.
- Webhook endpoints fail closed: requests are rejected unless a team webhook
  secret or provider signing secret authenticates them.

## 5. Authorization

- Portal routes enforce a least-privilege role policy (`team_admin` vs
  `member`); members may perform member runtime actions but cannot access
  settings, secrets, users, catalog, marketplace, or data-protection endpoints.
- Every API route is covered by the centralized authorization policy and
  denied by default.
- Tenant isolation is enforced through team-scoped paths and request contexts.

## 6. Session Management

- Sessions are server-side, opaque, HMAC-signed cookies with `HttpOnly`,
  `SameSite=Lax`, and `Secure` on HTTPS.
- Sessions expire after an absolute TTL (default 12 hours) and an idle timeout
  (default 30 minutes), and are revoked immediately on logout, password change,
  MFA reset, disablement, or deletion.
- Session state is stored encrypted at rest.

## 7. Credentials and Key Management

- Application credentials and customer data are encrypted at rest with
  AES-256-GCM envelopes; plaintext credential files are rejected.
- The master key (`TEAMS_SECRETS_KEY` / `TEAMS_SECRETS_KEY_FILE`) is stored
  outside the state directory and outside the git checkout, backed up
  separately, and never logged.
- Key rotation is performed on suspicion of compromise and at least annually
  using `npm run key:rotate` (see the
  [key rotation runbook](../runbooks/key-rotation.md)); documented in the
  [key custody log](../evidence/key-custody-log.md). Loss of the key renders
  encrypted data unreadable, so recovery copies are stored in a controlled,
  access-restricted location.
- Access reviews are exported with `npm run access:review` (roles, MFA state,
  sessions, automated checks) and signed records are retained in the
  [access review log](../evidence/access-review-log.md).
- Secrets are never committed to version control; team export refuses literal
  credentials; secret scanning runs locally/CI before merge.

## 8. Endpoint and Infrastructure Access

- Administrative access to hosts uses unique accounts, MFA where supported, and
  encrypted transport (SSH/HTTPS).
- Production hosts use full-disk encryption and OS-level access controls.
- Access to backups follows the same authorization rules as production data.

## 9. Remote Access

Remote access to production systems is permitted only over encrypted channels
from managed devices with screen lock enabled.

## 10. Compliance

Access-control test evidence includes authentication/RBAC/session automated
tests, configuration reviews, access-review records, and authentication event
logs. Non-compliance is handled under the Information Security Policy.
