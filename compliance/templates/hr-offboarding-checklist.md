# Personnel Offboarding Security Checklist

Complete on every separation. Revoke access within 24 hours (immediately for
involuntary termination) and record timestamps in
[`../evidence/hr-training-log.md`](../evidence/hr-training-log.md).

**Personnel:** ____________________ **Role:** ____________________
**Separation type:** ☐ voluntary ☐ involuntary **Last working day:** ____________
**Manager:** ____________________

## Immediate access revocation (within 24h / immediately)

- [ ] Portal accounts disabled/deleted; active sessions revoked (admin API or
      user management).
- [ ] SSO/OIDC identity disabled; MFA recovery codes revoked.
- [ ] Source control, CI/CD, package registry access removed.
- [ ] Production host/SSH/container access removed; SSH keys removed.
- [ ] Secret manager/cloud console access removed; shared credentials rotated
      if exposure is possible.
- [ ] Vendor/app admin accounts and integrations owned by personnel reassigned
      or revoked.
- [ ] Email/chat/support accounts disabled per HR policy.
- [ ] Record exact revocation timestamp per system: ____________________

## Data and device handling

- [ ] Company devices returned and wiped; encrypted storage keys recovered.
- [ ] Any company/customer data on personal devices deleted.
- [ ] Knowledge transfer completed; documentation/ownership transferred.
- [ ] Customer/admin roles reassigned; access review updated.

## Sign-off

- **Security/Operations verifier:** date __________ name __________
- **Manager confirmation:** date __________ name __________
- **Evidence stored at:** ____________________
- Follow-up: if revocation exceeds 24 hours, log an exception/incident.
