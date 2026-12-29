# Adding skills, apps, and workflows

Guide for contributors and coding agents. Follow this so catalog items stay
consistent with the architecture. Deeper schemas:
[`bot/skills/teams/reference-layout.md`](../bot/skills/teams/reference-layout.md).

## Architecture (do not blur)

| Layer | What it is | Where it lives |
| --- | --- | --- |
| **Member** | A worker with a job | `catalog/members/<id>/` installed templates, or `team/<id>/member/<id>/` |
| **App** | Connection to an external product (HubSpot, Slack, FTP, …) | `catalog/apps/<id>/` + host integration code |
| **Skill** | Procedure / SkillMD pack (docx, pdf, …) | `catalog/skills/<id>/` |
| **Workflow** | Ordered process members run | `catalog/workflows/<id>/`, or `catalog/apps/<app>/workflows/<id>/` for app-specific templates (team copies live under `team/<id>/workflows/`) |
| **Execution** | One run of a workflow | `<state root>/team/<id>/executions/` |

Rules:

- **Apps = integrations.** Only add a catalog app when there is a real connection (API/credentials/host code). Do not invent stub “apps” for products we have not integrated.
- Team Settings `enabled_apps` lists app ids. `enabled_skills` lists SkillMD / catalog skills that need a team toggle. A member cannot be assigned an app until it is enabled for the team.
- Member yaml uses `apps: []` for integrations and `skills: []` for procedures.
- Prefer **one product per app** (`hubspot`, `ftp`, `slack`), not generic verbs (`support`, `book`).
- Keep apps independent. Do not import another catalog app or read its secrets. Compose multi-app work in a workflow.
- Chat can run a member's assigned tools and procedures directly. Workflows are for scheduled or multi-app processes.
- Workflows stay separate from executions.
- Secrets never go in Git (state directory / team secrets only).

Ids are lowercase kebab-case: `slack`, `inbound-faq-reply`.
Directory name must match `id` in the yaml.

---

## Apps (first-class catalog integrations)

### Layout

```text
catalog/apps/<app-id>/
  app.yaml            # required
  instructions.md     # required — how the member should behave with this app
  plugin.ts           # required — registers host chat, member tools, workflow steps, secrets
  host/               # API client, chat shortcuts, workflow runners, credentials
  tools/              # Agent SDK tools for this app; stay in the package
  ui/
    routes.ts         # team/member HTTP routes + webhooks
    index.js          # Team Settings / member Apps UI
    styles.css        # optional
  workflows/          # optional app-specific workflow templates
    <workflow-id>/
      workflow.yaml
  test/               # package tests (`*.test.ts`); picked up by `npm test`
```

Back up and import a first-class app by copying the whole package folder, or by installing it from **Marketplace**. `marketplace/` is the package source (the local stand-in for the remote Marketplace service); `catalog/` is the installed state for teams. Change a shipped template in `marketplace/` first, then run `npm run marketplace:sync` to update installed copies in `catalog/`. Shipped packages that are present in `catalog/` must stay byte-identical to their `marketplace/` template; `npm run marketplace:check` (also part of `npm test`) fails on drift. Uninstalling removes a catalog copy while its marketplace template remains available; keep team-specific customizations in `team/<id>/` overrides rather than editing installed catalog copies. Publish installable templates in repo-root `marketplace/apps/<app-id>/`, `marketplace/members/<member-id>/`, and `marketplace/workflows/<workflow-id>/`. App zip roots are the app folder (`hubspot/app.yaml`, `hubspot/plugin.ts`, …). Install extracts apps to `catalog/apps/<app-id>/`, members to `catalog/members/<member-id>/`, and workflows to `catalog/workflows/<workflow-id>/`. Marketplace packages install with one click, then can be disabled or deleted like WordPress plugins. Install, disable, and delete apply to the current team only. If Marketplace is unavailable, already installed catalog packages stay available. The local marketplace webservice is `GET /marketplace/v1`. The host loads `plugin.ts` and reads secret keys from that plugin. App tools stay in `tools/` inside that package. App-specific workflows live in `workflows/` inside that same package and appear as catalog templates after install. Team enablement and credentials stay on the destination team (`team/<id>/team.yaml` + `<state root>/team/<id>/`). `npm test` discovers every `catalog/apps/*/test/*.test.ts` file.

Skills (procedures / SkillMD) stay under `catalog/skills/<id>/skill.yaml`.

### `app.yaml`

```yaml
id: hubspot
name: HubSpot
version: 1.0.0
description: Work CRM contacts, deals, and tickets — create records, update pipelines, and log notes.
software:
  - HubSpot                  # product name(s); UI shows these as the app label
tools:
  - hubspot.contact
  - hubspot.deal
  - hubspot.ticket
  - hubspot.note
procedures:
  - hubspot.contact.find-or-create
  - hubspot.deal.update-stage
  - hubspot.ticket.open
  - hubspot.note.log-activity
```

| Field | Purpose |
| --- | --- |
| `id` | Stable id; must match folder name |
| `name` | Human label |
| `version` | Required package version, such as `1.0.0`. Marketplace install and update read this field |
| `description` | One-line what it does |
| `software` | External product name(s) (drives Apps UI labeling) |
| `tools` | Capability ids this app exposes (allowlisted per member assignment) |
| `procedures` | Named playbooks the app teaches (allowlisted per assignment) |
| `ui` | Visual config: `mark`, `color`, `step_color`, `wizard_mark`, `chat_suggestions` |

### `instructions.md`

Write for the **member model**, not for engineers.

- Scope: what this app connection owns
- How to work: numbered steps
- Do not: invent records, skip required properties, duplicate contacts, etc.

Good examples of real integrations: `catalog/apps/hubspot/`, `catalog/apps/ftp/`,
`catalog/apps/slack/`, `catalog/apps/github/`.

### `plugin.ts` — the app extension contract

Required — an app package is a set of named capability contributions declared on
a single plugin object. Author it with `defineAppPlugin(...)` from
`bot/lib/app-plugin.js`; the host validates the same contract when loading
`catalog/apps/<id>/plugin.ts` and skips a non-conforming plugin with a warning
instead of crashing startup. Unknown fields are rejected so typos surface
immediately.

The same contract is enforced when a package is installed from the Marketplace
or uploaded as a zip: the staged package is loaded and validated before it moves
into `catalog/apps/<id>/`. A plugin that violates the contract, fails to import,
or imports another app package is rejected with a clear error, and any
previously installed copy stays untouched.

| Field | Type | Purpose |
| --- | --- | --- |
| `id` | `string` | Must match the app id (lowercase kebab-case) |
| `chatOrder` | `number` (optional) | Sort order for host chat shortcuts; lower runs first |
| `secretKeys` | `string[]` (optional) | Secret credential key names the app needs |
| `publicSecretKeys` | `string[]` (optional) | Non-secret values exposed on `getSecretStatus` as `${KEY}_VALUE` |
| `credentialPatterns` | `{ label, re }[]` (optional) | Literal credential shapes this app owns; core refuses saving them into team/catalog config |
| `credentialFiles` | `string[]` (optional) | Per-member credential JSON basenames (e.g. `github.json`) hidden from file preview |
| `workflowSteps` | `WorkflowStepTypeDef[]` (optional) | Custom step types for this app (defined in `host/workflow.ts`); each `type` must be namespaced `<app-id>.<name>` and unique |
| `executeWorkflowStep` | `(step, ctx, helpers) => Promise<unknown>` (optional) | Runtime handler for this app's custom step types (requires `workflowSteps`) |
| `buildMemberTools` | `(ctx) => MemberAppTool[]` (optional) | Permission-gated tools exposed to assigned members (harness-neutral) |
| `buildPiExtensions` | `(ctx) => ExtensionFactory[]` (optional) | Extra Pi extension factories loaded into the member session |
| `tryHostChat` | `(args) => Promise<HostChatResult | null>` (optional) | Handle shortcut messages from chat |
| `memberContextLines` | `(memberId) => string[]` (optional) | Inject context lines into member instructions |
| `afterMemberTurn` | `(turn) => void | Promise<void>` (optional) | Best-effort hook after a member finishes a turn |
| `handleTeamRoute` | `(ctx) => Promise<boolean>` (optional) | Team/member HTTP routes owned by the app (validators, settings, webhooks) |
| `webhookAdapter` | `{ matches, authorize, prepareWorkflow }` (optional) | Webhook authentication and payload adapter |
| `onBoot` | `() => void | Promise<void>` (optional) | Runs once when the UI server boots |
| `onTeamSecretsUpdated` | `(teamId) => void | Promise<void>` (optional) | Runs after team credentials are saved |

```ts
import { defineAppPlugin } from "../../../bot/lib/app-plugin.js";
import { buildMemberTools } from "./host/member-tools.js";
import { executeAppWorkflowStep, workflowSteps } from "./host/workflow.js";

export default defineAppPlugin({
  id: "<app-id>",
  chatOrder: 20,           // lower = first in host chat shortcuts
  secretKeys: ["APP_TOKEN"],
  publicSecretKeys: ["APP_URL"],  // exposed as `${KEY}_VALUE` on getSecretStatus
  workflowSteps,
  executeWorkflowStep: executeAppWorkflowStep,
  buildMemberTools,
});
```

For a new capability, prefer extending an app package through these fields over
adding host code under `bot/lib/`: member-facing tools belong in
`buildMemberTools` (the harness exposes them as custom tools for both Pi and
Cursor), deterministic I/O belongs in `executeWorkflowStep`, and product
knowledge belongs in `instructions.md` or `memberContextLines`.

### What you must ship with a new app

An app is not just yaml. It needs a working connection:

1. `catalog/apps/<id>/` — `app.yaml` + `instructions.md` + `plugin.ts` + `host/` + `ui/` + `test/` (+ `tools/` for this app's Agent SDK tools, + `workflows/` for app-specific templates)
2. Host integration — `catalog/apps/<id>/host/`, gated by `isAppEnabled("<id>")`
3. Credentials / settings — secrets declared on the plugin + `ui/` only if the product needs them
4. Workflow step types (optional) — export them from `catalog/apps/<id>/host/workflow.ts` and register them on the plugin

Do not invent new step types in yaml alone. Unregistered `type` values are rejected.
Do not add catalog entries for products we have not integrated yet.

### Checklist: new app

1. Confirm the integration exists (or land host code in the same change).
2. Create `catalog/apps/<id>/app.yaml`, `instructions.md`, `plugin.ts`, `host/`, `ui/`, and `test/`.
3. Prefer one software product per app; keep tools/procedures specific.
4. Gate runtime with `isAppEnabled("<id>")`.
5. Reference the id from member templates only after the app exists.
6. Install from **Apps → Apps for Install** (or drop the folder in `catalog/apps/<id>/`), then enable it under **Team Settings → Apps** before assign. Installed packages show on **Apps → Installed Apps**.
7. Assignment optionally narrows `tools` / `procedures` via
   `team/<id>/member/<member-id>/assigned-apps/<id>.yaml`.

### Team override

Place the same id under `team/<id>/apps/<id>/` to override catalog for that team only.
Resolution order: **team first, then catalog**.

---

## Workflows

### Layout

Shared, often multi-app workflows:

```text
catalog/workflows/<workflow-id>/
  workflow.yaml       # required
  instructions.md     # optional
```

App-specific workflows ship with the app package:

```text
catalog/apps/<app-id>/workflows/<workflow-id>/
  workflow.yaml       # required; id matches the folder
```

Use `ai.run`, `set_value`, `http.request`, `approval.request`, `workflow.exit`, and that app's own step types. Keep multi-app workflows in `catalog/workflows/`. Workflow ids stay unique across both trees. When a team enables the app, those starter workflows are copied onto `team/<id>/workflows/` so they can be run immediately. Deleting a copied starter keeps it from coming back.

**Naming convention.** Workflow display names must follow `"<App>: <Action>"`, where `<App>` is an installed (or marketplace/team) app display name and `<Action>` describes what the workflow does — for example `HubSpot: Create Ticket` or `GitHub: Vulnerability Check`. Workflows that use only core steps and are not tied to an app use the reserved prefix `Team` (for example `Team: Daily Activity Review`). App-packaged workflows must use their own app's display name; shared multi-app workflows use the primary app's display name. Catalog template ids stay kebab-case and are independent of the display name (team-created workflow ids are generated UUIDs). The name is validated by `assertWorkflowName` (`bot/lib/workflow-naming.ts`) on create and update from the API, Teams UI, and Builder; app-packaged workflow names are additionally checked against their own app's display name by tests. In YAML, quote names that contain a colon.

### `workflow.yaml`

```yaml
id: pr-review-risk-brief
name: 'GitHub: PR Review & Risk Brief'
description: >-
  Summarize pull-request risk for an engineering reviewer.
members: []                 # leave empty in catalog; teams assign members
inputs:
  - key: pr_url
    label: Pull request URL
    required: true
    placeholder: "https://github.com/owner/repo/pull/123"
steps:
  - name: Gather PR context
    type: ai.run
    config:
      prompt: >-
        Inspect {{input.pr_url}} with GitHub tools and note risk areas.
  - name: Draft risk brief
    type: ai.run
    config:
      prompt: >-
        Using the context below, draft a short PR risk brief.
        {{previous.text}}
```

| Field | Purpose |
| --- | --- |
| `inputs` | Run-time values; steps use `{{input.<key>}}` |
| `steps` | Ordered Zapier-style steps (no authored `id` — order is identity) |
| `steps[].type` | Must be a registered `WorkflowStepType` |
| `steps[].config` | Type-specific fields; strings may use templates |

### Templates in step config

- `{{input.<key>}}` — run input
- `{{previous.*}}` — previous step output (commonly `{{previous.text}}`)
- `{{steps.<n>.output.*}}` — earlier step by 1-based position (e.g. `{{steps.1.output.text}}`)
- Inside `workflow.foreach`: `{{item}}`, `{{item.<field>}}` (or the configured `item_var` name), plus `{{loop.index}}` (1-based), `{{loop.index0}}`, `{{loop.first}}`, `{{loop.last}}`, and `{{loop.length}}`

Do not author `steps[].id` or `{{steps.<id>…}}`. Step identity is position only; the runtime assigns `step-1`…`step-N` in memory.

### Choosing a step type

| Use | When |
| --- | --- |
| `ai.run` | Default for reasoning, drafting, deciding — uses the assigned member's model |
| Host step (`hubspot.get_ticket`, `github.list_prs`, …) | Deterministic I/O against an enabled app |
| `set_value` | Wire/test values without calling a model |
| `http.request` (`HTTP: request`) | Built-in step to call any HTTP/JSON API or webhook with templated `method`, `url`, `headers`, `query`, `body`, and `response_path`. For auth, set `auth` (`bearer`, `api_key`, or `basic`) and `auth_secret` to a team-secret or env-var name — each step names its own secret, so a workflow can call multiple endpoints with different credentials without storing secrets in `workflow.yaml`. |
| `approval.request` (`Approval: request`) | Pause the run until an operator approves or rejects it, then resume after approval |
| `workflow.exit` (`Workflow: Exit`) | End the run successfully when reached; remaining steps are not run |
| `workflow.foreach` + `workflow.end_foreach` (`Workflow: For each` / `Workflow: End each`) | Bounded loop over a JSON array: place the body steps between the two markers. Set `items` (a JSON array or a template that resolves to one), `max_iterations` (integer 1–100, default 25; fails if `items` has more entries), and optional `item_var` (default `item`). Blocks cannot be nested and `approval.request` is not supported inside a loop; a `workflow.exit` in the body stops the whole run early. The loop step outputs `count`, `total`, `results`, and `text`. |

Any step may set `config.when` (“Only run when”). If the rendered value is falsy, that step is soft-skipped and the run continues. Pair `workflow.exit` with `when` for a conditional early stop — for example Ticket Autopilot exits when `{{steps.1.output.empty}}` after listing Open tickets, instead of gating every later step.

Every executable step also supports bounded error handling via `config.on_error`:

- `fail` (default) — stop the workflow when the step throws.
- `continue` — record the failure in the step logs, return a handled error output (`handled_error`, `error`, `text`) so later steps can inspect `{{previous.handled_error}}` / `{{previous.error}}`, and keep going.
- `retry` — retry the step up to `retry_attempts` times (integer 0–10, default 2) with `retry_delay_ms` between attempts (integer 0–60000, default 500). If retries are exhausted the step still fails and `on_error` falls back to stopping the workflow.

Control flow stays deliberately reviewable: loops are driven by an explicit JSON array with a visible `max_iterations` bound, with no arbitrary scripting or unbounded loops.

A workflow cannot start until every required input and every required step field is filled.
Prefer `ai.run` for judgment; prefer host steps for side effects that must not be invented.

### Checklist: new workflow

1. Create `catalog/workflows/<id>/workflow.yaml`, or `catalog/apps/<app-id>/workflows/<id>/workflow.yaml` when the workflow belongs to one app.
2. Name it `"<App>: <Action>"` using a real app display name (e.g. `HubSpot: Create Ticket`), or `"Team: <Action>"` when it uses only core steps.
3. Declare `inputs` for anything a run must supply.
4. Use only registered step types (see `bot/lib/workflow-steps.ts` / `workflowStepTypes()`).
5. Keep catalog `members: []`; teams assign who runs it.
6. If steps need a new integration, add the skill/app **and** register the step type first.
7. Wire into member docs when it is a recommended path.
8. Smoke: create from UI or API, fill inputs, run one execution.

### Team override

Same id under `team/<id>/workflows/<id>/` overrides catalog for that team.

---

## Members (templates)

Members are not skills, but they **consume** them.

Publish templates in `marketplace/members/<template-id>/`. After install, the package lives in:

```text
catalog/members/<template-id>/
  member.yaml
  instructions.md
  permissions.yaml
  assigned-skills/          # optional stubs
    <skill-id>.yaml
```

```yaml
# member.yaml
id: software-engineer
name: Software Engineer
description: Builds, debugs, and reviews software changes…
delegation:
  autonomous: false
apps:
  - github
  - hubspot          # only apps that exist in catalog + have a real integration
skills: []
```

- List only app ids that exist in the catalog.
- Creating a team member from a template **copies** the template; apps/workflows still resolve by id.
- Do not put secrets or runtime state in the template.

---

## Quick reference: where logic belongs

| Concern | Put it in |
| --- | --- |
| Tone, coding standards, “never invent” | Member `instructions.md` / workspace knowledge files |
| Enable/disable an integration | App id in `settings.enabled_apps` |
| Enable/disable a SkillMD skill | Skill id in `settings.enabled_skills` |
| Real product I/O (HubSpot, FTP, Slack, …) | `catalog/apps/<id>/host/` + `isAppEnabled` — only for apps we actually integrate |
| Repeatable multi-step job | `workflow.yaml` |
| Who can use which app tools | Member + `assigned-apps` permissions |
| One run’s history | Execution under `<state root>/team/<id>/executions/` |

---

## Validation loop

From `teams-app/`:

```bash
npm run verify
agent-sdk validate --dir .
# optional: exercise a workflow via Teams UI → Workflows → Run
```

Do not mark a catalog change done until a team can enable the app (if host-backed),
assign the app to a member, and run a related workflow without inventing files
off this schema.
