# DSAR Register

Track data-subject access, erasure, correction, and portability requests
received under GDPR, CCPA/CPRA, and customer contracts. Do not store unnecessary
personal data or exported content in this register; link to the controlled
request record.

**Response SLAs:** acknowledge within 5 business days; complete within 30 days
(extension only where legally permitted and communicated). Identity verification
is required before export/erasure.

| Request ID | Received (UTC) | Subject / member | Type (access/erasure/correction/portability) | Identity verified | Acknowledged | Due date | Completed (UTC) | Outcome | Audit entry ID | Notes |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| _None recorded_ | | | | | | | | | | |

## Handling procedure

1. Log the request immediately and assign an ID (`DSAR-YYYYMMDD-NN`).
2. Verify the requester's authority (customer admin/account owner or verified
   data subject); do not disclose data without verification.
3. For member data:
   - Export: `POST /api/team/<teamId>/data-protection/dsar/export` with
     `{ "member_id": "<id>" }` (team_admin only). Deliver securely (encrypted
     channel or short-lived controlled location).
   - Erasure: `POST /api/team/<teamId>/data-protection/dsar/erase` with
     `{ "member_id": "<id>", "confirm": "<id>" }`. Contact the Privacy Owner
     first if a legal hold or backup retention obligation applies.
4. Portal user account data is handled via `/api/auth/users` (update/delete
   subject to contract/legal holds).
5. Record the audit-trail entry ID from
   `<state root>/data-protection/audit.ndjson` (`dsar.export` / `dsar.erase`)
   and confirmation sent to the requester.
6. Escalate complex requests (legal holds, third-party data, minors, litigation)
   to the Privacy Owner and legal counsel.
7. Review open/closed requests quarterly for SLA compliance and trends.
