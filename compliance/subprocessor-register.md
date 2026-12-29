# Subprocessor Register

Maintain every vendor/subprocessor that processes, stores, or transmits
customer data (including personal data), or provides critical infrastructure.
Update before enabling a new integration/provider in production and review at
least annually.

**Required fields per vendor:** purpose, data categories, personal data (Y/N),
location/region, DPA status, transfer safeguards, security attestations
(SOC 2/ISO), criticality, risk rating, last review, next review, contract
contact/owner.

> **Inventory status (2026-12-24):** the rows below were derived from the
> repository's supported providers, catalog apps, and optional observability
> configuration. Contract/DPA/attestation fields are **pending completion by the
> Security Owner** with the actual production accounts and executed agreements
> before this list is published or relied on for vendor review. Verify that
> each production-enabled provider and region is reflected here; record the
> review using [`templates/vendor-review.md`](templates/vendor-review.md).

| Vendor | Service / purpose | Data categories | Personal data? | Region / location | DPA / contract status | Transfer safeguards | Attestations / evidence | Criticality | Risk rating | Last review | Next review | Owner |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Cursor (Cursor SDK / model provider) | AI member chat, builder, and workflow model inference | Prompts, tool context, workspace excerpts, outputs, usage metadata | Y (if customer content includes personal data) | United States / per account configuration | Pending — execute DPA/no-training terms | Pending — confirm SCCs/DPF | Pending — obtain SOC 2/security report | High | High | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| OpenAI | Model provider (`openai` provider and app integration) | Prompts, tool context, outputs, usage metadata | Y (if content includes personal data) | United States / per account configuration | Pending | Pending | Pending | High | High | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| Anthropic | Model provider | Prompts, tool context, outputs, usage metadata | Y (if content includes personal data) | United States / per account configuration | Pending | Pending | Pending | High | High | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| DeepSeek | Model provider | Prompts, tool context, outputs, usage metadata | Y (if content includes personal data) | Per account configuration | Pending | Pending | Pending | High | High | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| Local / self-hosted model endpoint | Operator-configured local model inference (`local` provider) | Prompts and outputs remain on operator infrastructure | Per deployment | Operator-hosted | N/A (self-hosted) | N/A | Operator controls | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| Hosting / infrastructure provider (production deployment) | Runs `teams-ui` container (`vh-webserver` / deployment host), state root, runtime SQLite, backups | All Service data stored on host/volume | Y | Per deployment region | Pending — record actual host/cloud provider and DPA | Pending — confirm region/transfer mechanism | Pending — obtain SOC 2/ISO or equivalent; record full-disk encryption attestation | Critical | High | 2026-12-24 (inventory) | 2027-12-24 | Operations Lead |
| Sentry (optional observability) | Error tracking when `SENTRY_DSN` is configured | Redacted error messages/stacks, request/trace metadata | N (redacted); may contain limited account IDs | Per Sentry project region (US/EU) | Pending | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| OpenTelemetry collector endpoint (optional) | Trace/metric export when OTLP endpoint is configured | Request traces, spans, metrics (secrets redacted) | N (redacted); may contain limited account IDs | Per configured collector | Pending — internal or vendor | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| Git host + CI (GitHub Actions / repository host) | Source control, CI `verify`/security gates, Dependabot alerts | Source code, CI logs, test output; no customer team config (team blueprints live in mounted host storage outside the repo) | N (source/config only; verify no customer team config is committed) | United States / host region | Pending — org terms/DPA | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| Slack (customer-enabled app) | Messaging integration actions when enabled by customer | Channel/message content and identifiers needed for configured actions | Y when enabled | Per Slack workspace / US | Customer-controlled integration; review provider terms | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| HubSpot (customer-enabled app) | CRM integration actions when enabled by customer | Contact/company/deal records needed for configured actions | Y when enabled | Per HubSpot account | Customer-controlled integration; review provider terms | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| GitHub (customer-enabled app) | Repository/issue integration actions when enabled by customer | Repository/issue data and credentials | Y when enabled | Per GitHub account | Customer-controlled integration; review provider terms | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| ElevenLabs (customer-enabled app / voice) | Text-to-speech and voice workflows when enabled | Text prompts and generated audio | Y when enabled | Per ElevenLabs account | Pending | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| Twilio (customer-enabled app) | SMS/voice messaging actions when enabled | Phone numbers and message content | Y when enabled | Per Twilio account / US | Pending | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| Runway (customer-enabled app) | Video/media generation when enabled | Prompts, media inputs/outputs | Y when enabled | Per Runway account | Pending | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| Composio (customer-enabled OAuth broker) | OAuth connect/token vaulting and tool execution for apps backed by Composio (e.g., Google Calendar) | OAuth tokens, team-scoped user IDs (`teams:<teamId>`), and external-app data sent in tool calls | Y when enabled | Per Composio account / region | Customer-controlled integration; execute DPA and review provider terms before production use | Pending | Pending | Medium | High | 2026-12-29 (inventory) | 2027-12-29 | Security Owner |
| Google Calendar (customer-enabled app) | Calendar event read/create actions when enabled (via Composio) | Event titles, times, locations, descriptions, attendee emails, and OAuth connection metadata | Y when enabled | Per Google account | Customer-controlled integration; review provider terms | Pending | Pending | Medium | Medium | 2026-12-29 (inventory) | 2027-12-29 | Security Owner |
| Customer-configured FTP server | File transfer integration controlled by customer | Files transferred per configured steps | Per customer | Customer-controlled | Customer responsibility | N/A | N/A | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |
| Browser/Chrome sidecar (self-hosted) | Local/self-hosted browser automation for customer-enabled browser app | Web page content and session state on operator-managed sidecar | Per customer use | Operator/self-hosted | N/A (self-hosted) | N/A | Operator controls | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| Edge TTS (optional network TTS) | Optional speech synthesis via Microsoft Edge TTS endpoint when enabled | Text to synthesize | Y if text includes personal data | Network endpoint | Pending — confirm terms or disable in favor of self-hosted Kokoro | Pending | Pending | Low | Medium | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| Kokoro TTS (self-hosted sidecar) | Local speech synthesis sidecar | Text prompts and audio on operator infrastructure | Per deployment | Operator-hosted | N/A (self-hosted) | N/A | Operator controls | Low | Low | 2026-12-24 (inventory) | 2027-12-24 | Engineering Lead |
| Model context protocol (MCP) / external tool endpoints | Customer/operator-configured external tool servers | Data sent in tool calls per configuration | Per configured endpoint | Per endpoint | Customer/operator responsibility; vendor review required before enabling | Pending | Pending | Medium | Medium | 2026-12-24 (inventory) | 2027-12-24 | Security Owner |

## Categories to cover

From the product architecture, review at minimum any vendors actually enabled
in production:

- **AI/model providers** (e.g., Cursor, OpenAI, Anthropic, DeepSeek, or local
  model endpoints) — process member prompts/outputs and tool context
- **Hosting / database / backup storage** — host state root, SQLite backups,
  logs
- **Observability** — Sentry, OpenTelemetry collector, metrics/logging platform
  (ensure PII/secret redaction)
- **Source control / CI**
- **App integrations enabled by customers** (e.g., HubSpot, Slack, GitHub,
  ElevenLabs, Twilio, Google Calendar, FTP, Browser/Chrome sidecar) and OAuth
  brokers such as Composio — may process customer data only when enabled by the
  customer
- **TTS/voice** (Kokoro self-hosted sidecar, Edge TTS if enabled)

For each: obtain current SOC 2/ISO report or security documentation, confirm
breach-notification timelines and data-use restrictions (especially no training
on customer data unless contractually agreed), execute DPA with SCCs/DPF where
applicable, and record the review using
[`templates/vendor-review.md`](templates/vendor-review.md).

## Completed vendor review log

| Date | Vendor | Reviewer | Outcome / actions | Evidence link |
| --- | --- | --- | --- | --- |
| _pending_ | | | | |

## Offboarding

On vendor termination: revoke credentials/access, require data return/deletion
and confirm, update the privacy notice/subprocessor list, and record completion
here.
