# Access Review Log

Record each completed quarterly (and privileged-change) access review here and
attach/store the signed packet produced by `npm run access:review`.

## Instructions

```bash
cd teams-app
npm run access:review -- --format markdown --output /tmp/access-review.md
# or JSON for processing:
npm run access:review -- --format json --output /tmp/access-review.json
```

Review every portal account, role, MFA state, active session, and
infrastructure/vendor access grant. Revoke unneeded access in the same change
window and record the ticket. Sign off using
[`../templates/access-review.md`](../templates/access-review.md).

## Review log

| Review period | Date completed | Reviewer | Accounts reviewed | Findings / revocations | Sign-off packet location | Ticket / evidence link |
| --- | --- | --- | --- | --- | --- | --- |
| _Q4 2026 baseline (scheduled)_ | | | | | | |

## Cadence

- Quarterly: portal users, production hosts, secret/backup access, source code
  and vendor admin access.
- On role change/separation: verify revocation within 24 hours (immediate for
  involuntary separation) and record evidence.
