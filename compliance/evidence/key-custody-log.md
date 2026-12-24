# Key Custody and Rotation Log

Record master-key custody, rotation, recovery testing, and destruction events.
Keep secret key material out of this file — record only key IDs/fingerprints.

**Fields:** date (UTC), event (creation/custody change/rotation/recovery
test/destruction), operator, key ID & data fingerprint, reason, method/command,
backup archives, verification result, approver, ticket/incident reference.

| Date (UTC) | Event | Operator | Key ID / fingerprint | Reason | Method / command | Verification | Backup / recovery copy location | Approver | Reference |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-24 | Key management tooling and key rotation procedure established | Security Owner (repository baseline) | _Record deployment fingerprint from `/api/data-protection/status`_ | Annual rotation / compromise readiness | `npm run key:rotate -- --dry-run` then apply; see [key-rotation runbook](../runbooks/key-rotation.md) | Automated dry-run/apply/verify tests in `npm run verify` | Recovery copy to be recorded in secret manager (outside git/state root) | Management | RISK-02 |

> The first production entry must record the actual deployment key fingerprint
> and confirm the offline recovery copy location. Perform and log rotation at
> least annually and on suspected compromise; destroy retired keys after old
> backups expire and record the destruction date.
