# Business Associate Agreement (BAA) Register

Track every counterparty that creates, receives, maintains, or transmits
electronic protected health information (ePHI) on behalf of Workforce24
(subprocessors) and every covered-entity customer whose ePHI Workforce24
processes as a business associate. Execute a written BAA before any ePHI is
exchanged.

**Required fields per counterparty:** counterparty, type (subprocessor or
customer), service / purpose, PHI access, BAA status, execution date, signatory,
owner, and evidence link. Update the baseline table when the counterparty list
changes, then record executed BAAs in the Super Admin HIPAA readiness page
(encrypted at rest) or update this register after legal review.

> **Inventory status (2026-12-26):** rows below were derived from the
> repository's supported providers, app integrations, hosting topology, and
> customer relationship. BAA status is **Pending** until the BAA / Contract
> Owner confirms an executed agreement exists for the actual production
> account. Customer BAAs are executed per covered-entity customer.

| Counterparty | Type | Service / purpose | PHI access | BAA status | Owner |
| --- | --- | --- | --- | --- | --- |
| Cursor (Cursor SDK / model provider) | Subprocessor | AI member chat, builder, and workflow model inference | ePHI may be included in prompts, tool context, and workspace excerpts | Pending | Security Owner |
| OpenAI | Subprocessor | Model provider and app integration | ePHI may be included in prompts, tool context, and outputs | Pending | Security Owner |
| Anthropic | Subprocessor | Model provider | ePHI may be included in prompts, tool context, and outputs | Pending | Security Owner |
| DeepSeek | Subprocessor | Model provider | ePHI may be included in prompts, tool context, and outputs | Pending | Security Owner |
| Hosting / infrastructure provider (production deployment) | Subprocessor | Runs teams-ui container, state root, runtime SQLite, backups | All Service data stored on host/volume | Pending | Operations Lead |
| Sentry (optional observability) | Subprocessor | Error tracking when SENTRY_DSN is configured | Redacted error messages/stacks; may contain limited account IDs | Pending | Engineering Lead |
| OpenTelemetry collector endpoint (optional) | Subprocessor | Trace/metric export when OTLP endpoint is configured | Redacted traces/spans/metrics | Pending | Engineering Lead |
| Slack (customer-enabled app) | Subprocessor | Messaging integration actions when enabled by customer | Channel/message content when enabled | Pending | Security Owner |
| HubSpot (customer-enabled app) | Subprocessor | CRM integration actions when enabled by customer | Contact/company/deal records when enabled | Pending | Security Owner |
| GitHub (customer-enabled app) | Subprocessor | Repository/issue integration actions when enabled by customer | Repository/issue data and credentials | Pending | Security Owner |
| ElevenLabs (customer-enabled app / voice) | Subprocessor | Text-to-speech and voice workflows when enabled | Text prompts and generated audio | Pending | Security Owner |
| Twilio (customer-enabled app) | Subprocessor | SMS/voice messaging actions when enabled | Phone numbers and message content | Pending | Security Owner |
| Runway (customer-enabled app) | Subprocessor | Video/media generation when enabled | Prompts and media inputs/outputs | Pending | Security Owner |
| Edge TTS (optional network TTS) | Subprocessor | Optional speech synthesis when enabled | Text to synthesize | Pending | Engineering Lead |
| Model context protocol (MCP) / external tool endpoints | Subprocessor | Customer/operator-configured external tool servers | Data sent in tool calls per configuration | Pending | Security Owner |
| Customer organizations (Covered Entities) | Customer | Incoming BAA for each customer whose ePHI is processed | Yes when customer is a Covered Entity or Business Associate | Pending | Privacy Owner |

## Categories to cover

The vendor inventory in [`../subprocessor-register.md`](../subprocessor-register.md)
must stay aligned with this register. Add a row here whenever a new
subprocessor can touch ePHI, and update both registers before enabling a new
provider or integration in production.

## Completed BAA execution log

Record executed agreements in the Super Admin HIPAA readiness page (the
encrypted UI record is authoritative); for signed copies, store the reference
in the controlled evidence store and list it here after legal review.

| Date | Counterparty | Signatory | Evidence link |
| --- | --- | --- | --- |
| _pending_ | | | |

## Offboarding

On termination: revoke credentials/access, require return or destruction of
ePHI with written confirmation, update the privacy notice and subprocessor
list, and record completion here. Retain BAA documentation for six years after
termination per
[HIPAA Records Retention Policy](policies/hipaa-records-retention-policy.md).
