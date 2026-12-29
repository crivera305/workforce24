# Teams App

Control plane for **Teams**: multi-member agents with skills,
workflows, and a HTTP UI. Built on [`@grok/agent-sdk`](https://www.npmjs.com/package/@grok/agent-sdk).

## Products (mental model)

| Product | Role |
| --- | --- |
| **Teams** | One local team = members + skills + workflows under `team/<id>/` |
| **Marketplace** | Browse and install Apps, Members, and Workflows from repo-root `marketplace/` via `/marketplace/v1` |

**Apps are connections to external products** (HubSpot, Slack, FTP, Browser, …). Each first-class app is one drop-in package under `catalog/apps/<id>/` (`app.yaml`, `instructions.md`, `plugin.ts`, `host/`, `ui/`, `test/`, optional `workflows/`). A team enables app ids in `settings.enabled_apps`, then assigns them to members. Only ship catalog apps that have a real integration — no stub apps for products we have not connected. App-specific workflows ship in that package and show up as catalog templates after install. Enabling the app copies those starters onto the team so they can be run immediately. The **Browser** app gives assigned members a headless Chromium over Chrome DevTools Protocol (navigate, read, click/type, web search, screenshots); Docker Compose bundles that browser as the `browser` sidecar.

**Plugin trust boundary.** Each app's `plugin.ts` runs in the Teams control-plane Node process with full filesystem and network privileges. Installing an app from the catalog or Marketplace is equivalent to executing trusted local code — only install packages you trust, and keep Marketplace limited to trusted operators until plugins are isolated in a separate process. Plugin loading isolates per-app import and hook failures (a broken app is skipped with a warning instead of taking down startup), and the registry is invalidated and reloaded after Marketplace install, update, and uninstall.

**Member sandbox and trust boundary.** Members are untrusted prompts running in a trusted control plane. Pi's workspace tools are replaced with confined equivalents: `read`, `write`, `edit`, `grep`, `find`, and `ls` enforce symlink-resolved path containment inside the member's workspace (assigned skill directories are the only read-only exception), and `bash` runs each command inside an OS sandbox — `bubblewrap` on Linux (installed in the Docker image) binds only system paths read-only, the member workspace writable, a private `/tmp`, and read-only skill roots; `sandbox-exec` on macOS denies the state root, checkout, home directory, and workspace parent, then re-allows the workspace and read-only skill roots. The shell environment is cleared to `PATH`, `HOME` (the workspace), `TMPDIR`, `LANG`, and `TERM`; state files (`secrets.json`, chats, logs, other members), the git checkout (`.env.local`), and `TEAMS_*` / provider API keys are unreachable. Network access remains available to the sandboxed shell. When no sandbox backend is available, `bash` fails closed; set `TEAMS_MEMBER_SANDBOX=unsafe` only on a trusted local machine, or `off` to disable the shell. This boundary covers Pi's built-in tools only — app plugins and their host tools still run in-process with full privileges (see the plugin trust boundary above). The control plane itself requires portal login (`TEAMS_UI_USERNAME` / `TEAMS_UI_PASSWORD`) and binds to loopback by default, but is still intended for local, trusted operators.

## Agent stack

The SDKs and harness runtimes present, each with one job:

| Package | Role | Used by |
| --- | --- | --- |
| `@earendil-works/pi-coding-agent` | **Core member harness.** Pi session loop, confined workspace tools, native skills/extensions, sessions, compaction, streaming. | Every non-Cursor/OpenCode provider in member chat (`bot/lib/harness/pi-*.ts`), plus host-side one-shot calls for OpenCode models. |
| `@cursor/sdk` | **Cursor adapter.** Native Cursor Agent runtime where Cursor models are required, registered behind the same `HarnessAdapter` seam. | Cursor-provider member chat (`bot/lib/harness/cursor-adapter.ts`), Builder Studio, and the workflow assistant (`bot/lib/cursor-chat.ts`). |
| `opencode-ai` | **OpenCode adapter.** Native OpenCode CLI runtime with JSON event streaming, resumable sessions, and member app tools bridged over localhost, registered behind the same `HarnessAdapter` seam. | OpenCode-provider member chat (`bot/lib/harness/opencode-adapter.ts`). |
| `@grok/agent-sdk` | **Outer Teams agent scaffold.** `defineAgent`/`defineTool` surface, hooks, evals, and Cursor credential resolution. | `bot/agent.ts`, `bot/tools/`, `bot/hooks/`, `evals/`, and credential lookup in `models.ts`/`cursor-*.ts`. |

Teams UI code calls `bot/lib` directly; it does not route member chat through the Agent SDK loop. Adding provider support should target Pi first, use the Cursor adapter only for Cursor-native behavior, and use the OpenCode adapter for OpenCode-native runs. OpenCode ships through the `opencode-ai` dependency (its CLI binary is installed in `node_modules/.bin`); free OpenCode gateway models work without `OPENCODE_API_KEY`, which is optional for paid models. Host-side OpenCode calls (API mode) use Pi's OpenAI-compatible model runtime against the OpenCode gateway.

## Layout

```text
../marketplace/          # installable apps, members, and workflows (local marketplace webservice)
catalog/                 # installed apps, members, and workflows, plus shared skills
team-seeds/<id>/         # shipped seed team templates (copied to TEAMS_TEAM_ROOT on startup)
bot/                     # Agent SDK agent (tools + lib)
ui/                      # Teams UI + webhooks (Slack)
evals/                   # Agent SDK evals
test/                    # platform Node unit tests (app tests live in catalog/apps/<id>/test/)
docs/                    # contributor guides
```

## First-time setup

Copy [`.env.example`](.env.example) if you want to customize configuration, and
generate the secrets encryption key:

```bash
npm run secrets:init   # creates .env.local (0600) with a random TEAMS_SECRETS_KEY
```

This step is required: the UI server refuses to start without a key, and
credential files are never written in plaintext. See [Secrets at rest](#secrets-at-rest).

### Portal login

Add `TEAMS_UI_USERNAME` and `TEAMS_UI_PASSWORD` to `teams-app/.env.local`
(loaded by `npm run ui` / Docker `env_file`). The UI server **refuses to start**
without both values. Visitors must sign in at `/login`; the session is kept in
an `HttpOnly`, `SameSite=Lax`, HMAC-signed cookie (`TEAMS_UI_SESSION_SECRET`
optional; `TEAMS_UI_SESSION_TTL_HOURS`, default 12; `TEAMS_UI_IDLE_TIMEOUT_MINUTES`,
default 30; `TEAMS_UI_COOKIE_SECURE=1` for HTTPS). `/api/webhooks/*` and
`/api/health` are reachable without a portal login, but webhooks **fail closed**:
they require a configured team `WEBHOOK_SECRET` bearer token or an app-specific
provider signing secret (for example `ELEVENLABS_WEBHOOK_SECRET`), and are
rejected with `401` when no webhook auth is configured. The server logs a startup
warning when webhook-enabled members lack webhook authentication. The top bar has
a **Sign out** button (`POST /logout`).

## Run with Docker (recommended)

Works from either the repo root or `teams-app/`:

```bash
make secrets-init   # one-time: generate TEAMS_SECRETS_KEY in .env.local (or run npm run secrets:init)
make docker-build   # build the Node 22 container image (teams-app:latest)
make docker-up      # start Teams UI on http://teams.localhost:3924 (override with TEAMS_UI_PORT)
make docker-bash    # open an interactive bash shell inside the container
make docker-verify  # typecheck + run tests inside the container
make docker-test    # run tests inside the container
make docker-down    # stop and remove the container
```

Docker mounts only the code/config paths the app needs (`bot/`, `ui/`, `catalog/`, `team-seeds/`, `test/`, `evals/`, `scripts/`, `package.json`, `package-lock.json`, `tsconfig.json`, `.env.example`) plus `../marketplace`, your state directory, and mounted team storage; `.env.local` is passed as environment variables through `env_file`, not bind-mounted. Team blueprints live on the host at `~/.local/state/teams-app-config` (mode `700`), mounted at `/team-config` and selected with `TEAMS_TEAM_ROOT=/team-config`; override the host path with `TEAMS_TEAM_HOST_DIR`. The container runs as non-root (`${TEAMS_UID:-1000}:${TEAMS_GID:-1000}`); on Linux hosts with another uid/gid, set `TEAMS_UID`/`TEAMS_GID` so bind-mounted files stay writable. Runtime state (secrets, kv, executions, per-member workspaces, chats, logs) lives outside the checkout at `~/.local/state/teams-app` (mode `700`), mounted at `/state` in the container; override the host path with `TEAMS_STATE_HOST_DIR`. The UI port is published on `127.0.0.1` only. Local LLM URLs on `127.0.0.1` / `localhost` automatically route to `host.docker.internal` inside the container. For cloud deployments, configure the Local provider Base URL to a reachable remote OpenAI-compatible endpoint (LAN/VPN IP or public HTTPS tunnel such as Cloudflare Tunnel / ngrok); remote URLs are used as-is.

Docker Compose also starts a `browser` Chromium sidecar (container `teams-app-browser`, CDP on the compose network only, not published to the host) and sets `BROWSER_CDP_URL=http://browser:9222` on the `teams-app` service. That makes the Browser app work out of the box for every team. The sidecar runs full Chromium in a virtual X display (Xvfb) instead of Headless Shell, with automation control disabled, so interactive login handoffs (Google/Gmail, SSO) are not rejected as insecure headless automation. For non-Docker runs, start Chrome with `--remote-debugging-port=9222` and set `BROWSER_CDP_URL`, or override the endpoint per team in **Team Settings → Apps → Browser** (any hosted CDP provider works).

## Run locally (two processes)

Node 22.13+ (never Bun).

```bash
# 1) Teams UI + webhooks (main surface for non-technical setup)
npm run secrets:init   # one-time: generate TEAMS_SECRETS_KEY in .env.local
# also set TEAMS_UI_USERNAME and TEAMS_UI_PASSWORD in .env.local
npm run ui
# open http://teams.localhost:3924  (or the URL printed) and sign in at /login

# 2) Optional: Agent SDK playground / agent tools
npm run dev
```

| Need | Command / URL |
| --- | --- |
| Teams UI | `npm run ui` → `/team/<id>/…` |
| Team APIs | `/api/team`, `/api/team/<id>/…` |
| Webhooks | `/api/webhooks/team/<id>/…` |
| Default team | `1` (VisitorHive) |
| Override default | `TEAMS_TEAM_ID` |

Runtime state defaults to `~/.local/state/teams-app` (mode `700`), outside the
git checkout. Local runs load `TEAMS_STATE_ROOT=~/.local/state/teams-app` from
`.env.local` (loaded by `npm run ui` / `npm test`); Docker sets
`TEAMS_STATE_ROOT=/state` and mounts the host state directory there. State
lives at `<state root>/team/<id>/` and is never stored in the checkout.

Team blueprints (portable configuration: `team.yaml`, `schedules.yaml`,
`policies/*.yaml`, `member/`, `workflows/`) live outside the checkout in
mounted host storage: default `~/.local/state/teams-app-config`, override with
`TEAMS_TEAM_ROOT` (absolute path, `~/...`, or relative to `teams-app/`). Docker
mounts `TEAMS_TEAM_HOST_DIR` at `/team-config` and sets
`TEAMS_TEAM_ROOT=/team-config`. Missing seed teams are copied from
`teams-app/team-seeds/` on startup; existing customer and workspace teams are
never overwritten, and runtime-created teams never touch the release repo.

Upgrading an older checkout that still has `teams-app/team/`: move its team
directories into the mounted host directory (the installer does this
automatically, without overwriting existing teams) and remove the checkout
directory:

```bash
mkdir -p ~/.local/state/teams-app-config && chmod 700 ~/.local/state/teams-app-config
mv teams-app/team/* ~/.local/state/teams-app-config/ && rmdir teams-app/team
```

Governance, retention, and PII redaction policies are team config at
`<team config root>/<id>/policies/{governance,retention,pii-redaction}.yaml`
(migrated automatically from legacy encrypted runtime policy files).

Secrets live in `<state root>/team/<id>/secrets.json` (never commit). Per-member
app credentials, workspace files, chats, and logs live under
`<state root>/team/<id>/member/<memberId>/`. Runtime credential files
(`secrets.json`, `github.json`, `ftp.json`, `elevenlabs.json`, `apps/*.json`)
are omitted from the Team Files listing and blocked from the preview API.

### Secrets at rest

Credential files are written atomically with mode `0600` inside `0700` state
directories (enforced by `bot/lib/secrets-store.ts`, not just the Makefile).
Every credential file is stored as an AES-256-GCM envelope with a `key_id`;
plaintext storage is never used and there is no opt-out. A master key from
`TEAMS_SECRETS_KEY` (32 bytes base64 or hex) or `TEAMS_SECRETS_KEY_FILE` (path
to a key file outside the state dir) is **required**: reads and writes fail
closed without one, and the UI server refuses to start. Non-envelope (plaintext
or malformed) secret files are rejected, and encrypted files fail closed when
the key is missing or does not match.

```bash
npm run secrets:init    # generate TEAMS_SECRETS_KEY in .env.local (mode 0600)
# or: make secrets-init
# manual key: cp .env.example .env.local && openssl rand -base64 32
```

Run this once in a fresh checkout before `npm run ui` or `make docker-up`
(`make docker-up` refuses to start without a key). All supported variables are
documented in [`.env.example`](.env.example). For
Docker, `.env.local` is passed through `env_file`. Back up the key separately
from the state directory: losing it makes encrypted credential files
unreadable, and changing it requires re-encrypting them. Encryption at rest
protects backups, copies, and other local users; it does not replace host disk
encryption (FileVault/LUKS) or container isolation, since code running as the
same user/container can read the key too.

Slack Socket Mode attaches to **`ui/server.ts`**, not `bot/channels/`.

### Customer data at rest, retention, and DSAR

All app-managed customer data is encrypted at rest with AES-256-GCM envelopes
derived from `TEAMS_SECRETS_KEY`: SQLite runtime DB fields (KV, event payloads,
task/chat titles, usage queries), chats, execution/event/task YAML, member logs,
memories, knowledge-base documents and text indexes, builder sessions, and
schedule runtime state (`schedules-state.json`; schedule configuration lives in
the team blueprint's `<team config root>/<id>/schedules.yaml`, and
governance/retention/PII policies live in `<team config root>/<id>/policies/*.yaml`). Legacy plaintext state and legacy encrypted
policy files are migrated on server startup or first read; read paths accept
legacy plaintext until then. Agent workspace scratchpads
(`workspace/`) and harness session files (`chats/*.pi.jsonl`) stay under host
disk encryption (FileVault/LUKS) by design.

Per-team retention covers chats, executions, logs, builder sessions, and usage
analytics (`TEAMS_RETENTION_*_DAYS` defaults; `0` disables a category). The UI
server purges expired state hourly, and `team_admin` endpoints under
`/api/team/<id>/data-protection/*` expose status, policy updates, dry-run/manual
purges, member DSAR export/erasure, and an encrypted append-only privacy audit
trail. See [`docs/data-protection.md`](docs/data-protection.md) for the store
list, API payloads, host-disk boundary, and DSAR behavior.

### Encrypted backups, restore testing, and disaster recovery

`bot/lib/backup.ts` creates AES-256-GCM encrypted backups (`TMDATA01`
envelope) of the runtime state root plus consistent SQLite `VACUUM INTO`
snapshots and an optional team-config snapshot from `TEAMS_TEAM_ROOT`. Archives are written
atomically with mode `0600` and a `.sha256` sidecar.

```bash
npm run backup                               # -> <state root>/backups (TEAMS_BACKUP_DIR overrides)
npm run backup -- --team <team-id>           # back up one team's state + config only
npm run backup:verify -- --archive <file>    # decrypt + manifest/checksum validation
npm run backup:drill  -- --archive <file>    # restore to temp dir + PRAGMA integrity_check
npm run backup:restore -- --archive <file> --target /empty/state [--force]
npm run backup:restore -- --archive <file> --target /live/state \
  --team <team-id> --restore-config --config-target /live/team
```

Team-scoped archives record `scope: "team"` and `team_id` in the manifest and
can be restored into a live multi-team instance without touching other teams
(restoring over that same team's existing state/config requires `--force`). The
master key
(`TEAMS_SECRETS_KEY`) is **not** stored in archives — back it up separately.
See [`../compliance/runbooks/backup-and-restore.md`](../compliance/runbooks/backup-and-restore.md)
and [`../compliance/runbooks/dr-runbook.md`](../compliance/runbooks/dr-runbook.md)
for RPO/RTO, key custody, restore drills, and DR procedures.

## Compliance and security program

Governance actions (policy sign-off, role assignments, risk acceptance,
vendor reviews, privacy notice publication, operational task evidence, and
restore-drill results) are recorded from the Super Admin SOC 2 page
(`/admin/compliance/soc2` → **What still needs to be done**) and stored encrypted at rest
under the state root; no repository edits are required. SOC 2 governance
artifacts live in [`../compliance/`](../compliance/README.md):
TSC-mapped policy suite, risk register/assessment, control ownership matrix,
evidence calendar, incident-response and breach-notification runbooks,
tabletop scenario, and backup/DR runbooks. `test/compliance.test.ts` validates
policy metadata, TSC coverage, risk/control links, required artifacts, and
relative links; `test/backup.test.ts` covers backup encryption, verification,
restore, pruning, tamper/wrong-key rejection, and restore drills.

## Observability

Teams emits structured observability with no extra runtime dependencies:

- **Structured logging** — JSON log lines to stdout/stderr (`ts`, `level`, `service`, `msg`, `request_id`, `trace_id`, `span_id`, `team_id`, `user_id`, plus fields). Control verbosity with `TEAMS_LOG_LEVEL` (`debug` | `info` | `warn` | `error` | `silent`, default `info`). Sensitive keys (authorization, cookies, passwords, tokens, API keys) are redacted, and known runtime secrets are scrubbed from error messages/stacks before logging.
- **Request & trace correlation** — every HTTP request gets an `x-request-id` response header (an inbound `x-request-id` is preserved when valid) and a W3C `traceparent` is honored for trace correlation. HTTP requests, webhook/scheduled workflow runs, workflow steps, and member chat turns emit spans; nested async logs inherit the request/trace/span context.
- **Prometheus metrics** — `GET /api/metrics` serves Prometheus text format (`text/plain; version=0.0.4`). It requires a portal session unless `TEAMS_METRICS_TOKEN` is set, in which case `Authorization: Bearer <token>` allows scraping. Metrics cover HTTP traffic/latency, workflow executions, workflow steps, captured errors, and Node process gauges. Route path parameters are normalized (`:id`) to keep label cardinality bounded; `/api/health` and `/api/metrics` are exempt from rate limiting.
- **Error tracking** — unexpected errors are captured with `captureError` (error counter + structured error log) and forwarded as Sentry envelopes when `SENTRY_DSN` is set (works with Sentry SaaS and self-hosted/Community Edition). `uncaughtException` and `unhandledRejection` are captured at process level. Secrets are redacted before events are sent.
- **Tracing export** — set `OTEL_EXPORTER_OTLP_ENDPOINT` or `OTEL_EXPORTER_OTLP_TRACES_ENDPOINT` to export spans as OTLP/HTTP JSON (`/v1/traces`) to an OpenTelemetry collector; optional auth headers via `OTEL_EXPORTER_OTLP_HEADERS`. Spans are also emitted as `debug`-level structured logs when `TEAMS_LOG_LEVEL=debug`.

See [`.env.example`](.env.example) for all observability variables.

## Checks

```bash
npm run verify         # tsc --noEmit then npm test (use this before calling work done)
npm run check          # tsc --noEmit only
npm test               # platform tests + catalog/apps/*/test/
agent-sdk validate --dir .
agent-sdk eval --dir . # needs Cursor credential for model turns
# from the repo root: make docker-verify (runs npm run verify in the container)
```

## Team export & import

From **Team → File system → Export & import team** (or the team-scoped API
below), download a team's configuration (`<team config root>/<id>/`) as a portable
zip and restore it on another instance.

- `GET /api/team/<teamId>/team-settings/export` — download `team-<id>.zip`
- `POST /api/team/<teamId>/team-settings/import/inspect` — inspect a zip without writing
- `POST /api/team/<teamId>/team-settings/import?team_id=<id>&overwrite=1` — import as a new team or replace an existing team's config

The zip contains `manifest.json` plus the config tree (`team.yaml`,
`schedules.yaml`, `policies/`, `member/`, `workflows/`, and optional
`apps/`/`skills/` overrides). `manifest.json` carries `schema_version`, a
pinned dependency `lock` (per-package version and content SHA-256), deduped
`required_secrets` (from enabled apps and providers), and
`required_memberships`. Legacy `users.yaml` files are dead artifacts: they are
never exported and are ignored when importing older zips.

Runtime state under the state root (`secrets.json`, chats, logs, executions) is
never exported or overwritten; re-enter credentials after importing on a fresh
instance. Export and import fail closed if any config file contains a literal
credential. Inspection performs preflight checks and reports
`missing_dependencies` (uninstalled packages, unregistered workflow step types,
and unresolved member/workflow/schedule references); import refuses archives
whose preflight is not clean.

## Extending the catalog

Follow [`docs/adding-skills-apps-workflows.md`](docs/adding-skills-apps-workflows.md).

Workflow display names follow the `<App>: <Action>` convention using a real app
display name (for example `HubSpot: Create Ticket` or `GitHub: Vulnerability
Check`), or `Team: <Action>` for workflows that use only core steps. It is
enforced on create and update by `bot/lib/workflow-naming.ts`; see the
contributor guide for details.

Schemas: [`bot/skills/teams/reference-layout.md`](bot/skills/teams/reference-layout.md).

Coding-agent notes: [`AGENTS.md`](AGENTS.md). Architecture map for local LLMs: [`../CONTEXT.md`](../CONTEXT.md). Visual architecture across all levels: [`../ARCHITECTURE.md`](../ARCHITECTURE.md).

## Seed teams

| Id | Purpose |
| --- | --- |
| `1` | VisitorHive — integrations sandbox (HubSpot / GitHub / Slack) |
| `skin-boutique` | Extra sample team |
