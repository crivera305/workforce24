# AI Workforce — QA Bug Report

**App:** `orchestrator` Workforce UI (`npm run ui`) — Node/TS server + vanilla SPA
**URL tested:** `http://127.0.0.1:3924` (hash routing, `#/admin` and `#/orgs/<id>/…`)
**Date:** 2026-12-10
**Method:** Full click-through in a real browser (1440×900 desktop + 390×844 mobile emulation), plus direct API probing of every route the UI calls.
**Result:** 34 defects — 6 critical, 9 high, 12 medium, 7 low. No uncaught JS exceptions or failed network requests were logged during normal navigation; every defect below is a logic, data-integrity, layout, or UX bug.

---

## Coverage

| Area | Routes exercised |
| --- | --- |
| **Super Admin** | `#/admin`, `#/admin/employees`, `#/admin/workflows`, `#/admin/apps`, `#/admin/workflows/intake` (template editor) |
| **Workspace** | `#/orgs/:id` (Dashboard), `/employees`, `/employees/:id` × all 10 sections (chat, workspace, settings, permissions, apps, workflows, instructions, logs, analytics), `/workflows/new`, `/workflows/:id` |
| **Org Admin** | `#/orgs/:id/admin` (Profile), `/admin/users`, `/admin/providers`, `/admin/apps` |
| **Org switcher** | Both orgs (`1` = VisitorHive, `skin-boutique` = Skin Boutique) + a throwaway org created and deleted during the run |
| **Interactive controls** | Sidebar nav (all items), top-bar search, notification bell, gear, org pill, Super Admin link, Upgrade button, every form (create/edit/delete org, employee, template, workflow template, app, user), all toggles (provider, app, skill, delegation), all buttons in employee header/section nav, workflow builder (add/reorder/delete/test/save/run/AI-assist), workspace file view/delete/copy-path, chat send/new-chat/chat-list, log filters, analytics refresh |
| **API** | Every `/api/*` route incl. 4xx/5xx paths, malformed JSON, path traversal, duplicate ids, unknown ids |
| **Other** | Mobile viewport, deep-link/hash edge cases, browser back/forward, refresh (F5) on deep links |

---

## CRITICAL

### 1. Workflow executions never leave `running` — the Executions KPI, dashboard, and history are permanently wrong

**Where:** `ui/server.ts:1014-1050` (`POST /workflows/:id/run`), `bot/lib/runtime.ts:57-105`
**Severity:** Critical — data integrity

`startExecution()` writes `status: "running"` and a `state.yaml` with `status: running`. `runWorkflowSteps()` then runs the chain and the route records `step-succeeded` / `step-failed` events — but **no code path anywhere ever writes a terminal status**. Grep for `execution-completed`, `status: "completed"`, or `status: "failed"` in `bot/` and `ui/` returns nothing outside `cursor-login.ts`.

**Reproduced:**
- Ran `ticket-autopilot` (14 steps) from Software Engineer → Workflows → Run. Step 1 succeeded (16.5 s), step 2 failed with `Ticket ID is required`. Events on disk: `000001-execution-started`, `000002-step-succeeded`, `000003-step-failed`. `state.yaml` still `status: running`.
- All five pre-existing executions in org `1` (`EX-00001`…`EX-00005`), created 2026-12-08…12-10, are still `running` days later.

**Impact:** Dashboard card shows "5 running", the `executions` list never ages out, there is no way to distinguish a successful run from a crashed one, and any retry/history logic that keys off status is broken. A failed pipeline looks identical to one that is still working.

**Fix:** Write `state.status` and `execution.status` (`completed` / `failed` / `cancelled`) plus an `execution-completed` event after `runWorkflowSteps` returns, in both the success and the throw path.

---

### 2. Every catalog employee template has an empty `role`, so template-created employees get a blank role

**Status: ✅ RESOLVED (2026-12-10)** — `role` was removed from the employee model entirely instead of being populated. See "Resolution for #2" at the end of this section.

**Where:** `catalog/employees/*/employee.yaml` (`role: ''` in all 25), `ui/public/app.js:2032-2057` (`syncCreateFormFromTemplate`), `index.html:392`
**Severity:** Critical — affects every new employee created from the default path

All 25 catalog templates ship `role: ''`:

```
catalog/employees/customer-support-specialist/employee.yaml
  role: ''
```

**Reproduced:** Employees → New employee → pick "Customer Support Specialist". The Name and Description prefill, **Role stays empty**. Because `syncCreateFormFromTemplate()` sets `required = !template` (`app.js:2038-2042`), the empty Role field is not even required, so the form submits.

Result via API: `{"name":"Customer Support Specialist","role":""}`.
The dashboard then renders ` · cursor/auto` with a leading separator and no role (`renderDashboard` → `${escapeHtml(e.role)} · …`).
The employee's own header falls back to the literal label "Employee" instead of a role.

**Fix:** Populate `role` in the catalog YAML (the id is the natural default, mirroring what `createCatalogEmployeeTemplate` does with `role: "general"`), and/or derive `role` from the template id server-side in `createEmployee` when the template's role is blank.

**Resolution for #2 (2026-12-10) — `role` removed from the app.** `role` carried no behaviour: it only fed a badge, a filter, an eyebrow label, and a prompt line that was always blank for the default path. It was deleted end-to-end rather than populated:

- **Model:** dropped from `EmployeeDef` (`bot/lib/types.ts`). `readEmployee` deletes the stale key so older `employee.yaml` files still load.
- **Backend:** `createEmployee`, `updateEmployee`, `CatalogEmployeeTemplate`, `createCatalogEmployeeTemplate`, `updateCatalogEmployeeTemplate` no longer accept or return `role`. The employee-chat system prompt no longer emits `- Role:` and the delegation roster drops the ` · role` suffix.
- **API:** `POST /api/employees` now requires `name` + `description` (no `role`); `POST`/`PATCH /api/catalog/employees` ignore `role`. The `create_employee` tool schema drops `role` and requires `name` + `description` unless `template` is set.
- **UI:** removed the Role input from the New-employee form and the Settings form, the `#detail-role` eyebrow, the "All roles" filter, the role badge on employee cards, and the role line in the dashboard Team row — which also fixes the dangling ` · ` separator reported as #28.
- **Data:** `role:` stripped from all 25 catalog templates and every org employee file.
- **Verified:** `tsc --noEmit` and `node --check` clean, `agent-sdk validate` reports no diagnostics; in the browser at `http://127.0.0.1:3924/#/orgs/1/employees` there is no Role field, no role filter, and no `role` text; creating an employee from a template wrote a YAML without `role`, the new profile rendered, and saving Settings persisted a rename — all with zero console errors.

The org-user role (`member` / `org_admin` in Users & permissions) is unrelated and unchanged.

---

### 3. Selecting a provider that has no credentials reports the *provider is disabled* — a wrong and unactionable error

**Where:** `ui/server.ts:721-731`, `bot/lib/org-settings.ts:576-580` (`providerCatalog`)
**Severity:** Critical — blocks onboarding; misleads on every employee page

`providerCatalog()` returns only providers that are **both enabled and have a secret**. `/api/models?provider=cursor` then compares the requested provider against that *credential-filtered* list and returns **400 `Provider "cursor" is disabled in Organization Settings.`**

**Reproduced:** In a fresh org (all three providers enabled, no API keys saved), opening any employee's **Settings** section fires `/api/models?provider=cursor` → 400 → sticky red toast *"Provider "cursor" is disabled in Organization Settings."* The provider genuinely **is** enabled (the Org Admin → AI Providers panel shows Cursor ON). The real cause is a missing `CURSOR_API_KEY`.

Knock-on effects observed:
- **Saving Instructions shows an error toast even though the save succeeded.** The PATCH persisted (`instructions.md` written correctly) but `showEmployee()` → `loadModelsForProvider()` failed, so the user sees a red failure after a successful save.
- The model dropdown still lists 58 models (populated from a fallback), so the page half-works while screaming failure.

**Fix:** Return `400 Provider "cursor" is not configured. Add CURSOR_API_KEY …` by checking `listEnabledProviders()` for the "disabled" case and `providerSecretConfigured()` for the "not configured" case separately.

---

### 4. Workspace has no Workflows list page — the sidebar item goes to Home

**Where:** `ui/public/app.js:4871-4874`, `index.html:79-85`
**Severity:** Critical — dead navigation

```js
document.getElementById("hs-nav-workflows")?.addEventListener("click", (e) => {
  e.preventDefault();
  location.hash = workspaceHashFor("");   // ← Home, not /workflows
});
```

**Reproduced:** From any workspace page, click **Workflows** in the sidebar. URL becomes `#/orgs/1` and the Dashboard renders. Navigating directly to `#/orgs/1/workflows` also renders the Dashboard (`routeFromHash` has no `/workflows` list branch — only `/workflows/new` and `/workflows/:id`).

**Impact:** There is no way to see the org's workflows. Workflows are only reachable by (a) knowing the exact id, or (b) opening an employee profile that happens to have one linked. `state.workflows` is loaded but only ever rendered inside the employee detail page.

---

### 5. Chat silently discards the user's typed draft when a reply arrives

**Where:** `ui/public/app.js:4808-4843`
**Severity:** Critical — data loss while typing

```js
const result = await api(`…/messages`, { … });
input.value = "";        // ← unconditional, on completion
```

**Reproduced:** Send "msg one", then immediately start typing "DRAFT I AM TYPING" in the textarea while the assistant is replying. When the reply lands (~4 s), the textarea is wiped: `draftLost: true`.

Additionally the send button is **not disabled** while a request is in flight (`busyState: {btn:"Sending…", disabled:false}`), and a second submit during that window is silently swallowed by the `if (… || chatBusy) return;` guard — so pressing Enter on that draft does nothing and gives no feedback.

**Fix:** Clear only the text that was actually sent (compare against the submitted text), and `disabled` the textarea/button while `chatBusy`.

---

### 6. Mobile layout is unusable — fixed 220 px sidebar + 390 px page, content squeezed into ~170 px

**Where:** `ui/public/styles.css:291-305, 374-379` — no breakpoint collapses the sidebar
**Severity:** Critical on any viewport < ~700 px

**Reproduced at 390×844 (iPhone-class):** measured element boxes:

| Element | x | width |
| --- | --- | --- |
| `.hs-topbar` | 0 | 390 |
| `.hs-search-box` | 146 | 250 (overflows top bar; right edge 396) |
| `.hs-shell` | 0 | 390 |
| `.hs-sidebar` | 0 | **220** |
| `.hs-main-canvas` | 220 | **170** |
| Chat column (`.chat-main`) | 241 | 293 (overflows its 170 px parent) |
| `#admin-orgs` | 291 | 275 |

The only related media query is `@media (max-width: 800px) { .chat-shell { grid-template-columns: 1fr } }` (`styles.css:959`), which does not touch the sidebar. Result: every content area is a narrow sliver, cards and the chat log are clipped, and horizontal overflow appears (`docScrollWidth` 678 vs `innerWidth` 678 after reflow, with content painted outside its container).

**Fix:** Collapse `.hs-sidebar` to an icon rail or off-canvas drawer at ≤ 800 px and let `.hs-main-canvas` take 100 %.

---

## HIGH

### 7. "← All workflows" / "Back" returns to a stale page from an earlier navigation

**Where:** `ui/public/app.js:4578-4580`, `4384-4400`; mutable module-global `workflowReturnHash`
**Reproduced:** Open a workflow from the employee Workflows tab (sets `workflowReturnHash = #/orgs/x/employees/y/workflows`), then use the sidebar to open a different workflow and press **← All workflows**. You are thrown back to the *previous employee's* Workflows tab. Confirmed: from `#/orgs/1/workflows/intake` the back button landed on `#/orgs/qa-test-org/employees/…/workflows`.
Also, on a cold load of `#/orgs/1/workflows/intake`, back goes to `#/admin/workflows` — the Super Admin template list — which the user never visited.
**Fix:** Derive the return target from the current route (org workflow → `#/orgs/:id/employees…` or a real list page; catalog → `#/admin/workflows`) instead of a global that survives navigation.

### 8. Global search state leaks across pages **and organizations**

**Where:** `ui/public/app.js:4887-4896`, `213-231`
**Reproduced:**
1. On Super Admin (`#/admin`), type "eng" in "Find in Workforce…". Nothing happens — no navigation, no result list (`activeOrgId` is null so the `location.hash` branch is skipped).
2. Open org 1 → Employees: the list is pre-filtered to "Showing 1 of 3 employees" by the leftover query, which the user never applied on this page.
3. Search "hubspot" in org 1, then switch to a different org → "Showing 0 of 2 employees / No employees match these filters." — a filter from another org is still active, and the local search box still shows it.

The search is also labelled as a global "Find in Workforce…" but only filters the Employees list, and it is a no-op on every page that is not the employee list.

### 9. Executions and Workflows KPI cards are dead; executions have no detail view at all

**Where:** `index.html:342-357` (`kpi-employees` is a `<button>`; the other two are `<div>`), `app.js:1064-1086`, `app.js:4925-4936`
**Reproduced:** Only the Employees card is clickable (`cursor: pointer`, navigates). Workflows and Executions cards have `cursor: auto` and no handler. Dashboard "Recent executions" rows are plain `<div>`s with no click handler, and there is **no** `GET /api/executions/:id` route (returns `404 not_found`). A user cannot inspect why a run failed — even though the step-level events exist on disk.

### 10. Duplicate employee ids / names silently collide

**Where:** `bot/lib/org.ts` `duplicateEmployee`, `ui/public/app.js:3986-3994`
**Reproduced:** Duplicate "Customer Support Specialist" twice in a row → ids `…-copy-2` then `…-copy-2-copy`, all sharing the identical display name "Customer Support Specialist (copy)". The org list then shows three indistinguishable rows, and the delegation panel (keyed by name) reads `Customer Support Specialist (copy) can delegate to Customer Support Specialist` with no way to tell them apart.
Also: duplicating copies `role`, but a duplicate created *before* the role was set keeps the blank role (ties into #2).

### 11. Deleting a provider silently rewrites the org's default provider, and the UI shows the old value

**Where:** `ui/public/app.js:2312-2341` (`setOrgProviderEnabled`), `index.html:293-307`
**Reproduced:** Org Admin → AI Providers → turn **Cursor** off. Server result: `default_provider` silently changed from `cursor` to **`openai`** (`enabled_providers: ["openai","anthropic"]`). The Profile panel immediately still displayed **"Default provider: Cursor"** (`#org-default-provider-single-name`), and the "single provider" label was shown even though two providers were enabled.
Users are never told their default provider changed, and the displayed value contradicts the stored value.

### 12. No way to delete a workflow

**Where:** `ui/server.ts` — `workflowMatch` handles only `GET`/`PATCH` (lines 962-988); no `DELETE`
**Reproduced:** `DELETE /api/orgs/1/workflows/:id` → `404 {"error":"not_found"}`. The workflow builder has Save, Run, Add step, and per-step delete — but no "Delete workflow", even though `deleteEmployee` carefully cleans up workflow references for the reverse case. Test/scratch workflows (created from the New-workflow form) are permanent.

### 13. All validation and "not found" errors return HTTP 500

**Where:** `ui/server.ts:446-450, 708-711, 1148-1152` — one `catch` maps every thrown `Error` to 500
**Reproduced (measured status codes):**

| Request | Expected | Actual |
| --- | --- | --- |
| `POST /api/org/users` bad email | 400 | **500** `A valid email address is required.` |
| `POST /api/orgs` duplicate id | 409 | **500** `Organization "1" already exists.` |
| `POST /api/orgs` invalid JSON body | 400 | **500** `Expected property name …` |
| `PATCH /api/orgs/1` blank name | 400 | **500** |
| `GET /api/employees/zzz` (unknown) | 404 | **500** |
| `GET /api/employees/:id/chats/chat-nope` | 404 | **500** |
| `POST /api/employees` invalid id | 400 | **500** |
| `PATCH /api/workflows/zzz` | 404 | **500** |
| `POST /api/events` bad `event_id` | 400 | **500** |

Only three routes use proper codes (`409` for duplicate workflow, `400` for missing names, `404` for unknown org). Any client or monitor treating 5xx as "server is broken" will page on routine user input errors.

### 14. Chat renders raw markdown — assistant replies show literal `**bold**` and backticks

**Where:** `ui/public/app.js:1375-1392` (`renderChatMessages` uses `escapeHtml` only), `styles.css:1036-1043` (`white-space: pre-wrap`)
**Reproduced:** Software Engineer reply bubble content begins literally:
`**Step 1/14: memory**` / `` `AI/memory.md` doesn't exist in the workspace… ``
The project already ships a markdown renderer (`renderMarkdown`, `app.js:384`) used by the workflow step inspector — chat just doesn't use it. Every employee reply that contains headings, bold, lists, or code (i.e. most long replies) is unreadable.

### 15. Long workflow runs block the HTTP request with no progress feedback

**Where:** `ui/server.ts:1014-1050` — `startExecution` + `runWorkflowSteps` are awaited inline
**Reproduced:** Running the 14-step `ticket-autopilot` pipeline holds the request open for minutes (measured 16.5 s for step 1 alone, then a failure). The UI shows only "Run all steps" → nothing changes until the whole chain finishes; no spinner, no per-step progress, no cancel. If the tab is closed the client loses the result entirely, and because of defect #1 the execution still reads `running` forever.

---

## MEDIUM

### 16. Employee creation can't set provider or model — the fields don't exist
`app.js` wires `create-provider` and `create-model` (`3106-3118`, `3162`), but neither id exists in `index.html`. Every employee created from the UI is hardcoded to `provider: cursor`, `model: auto` and must be edited afterwards. `fillProviderSelect`/`fillModelSelect` are null-safe, so the failure is silent.

### 17. Unknown sub-routes fall through to Home with no message
`#/orgs/1/bogus`, `#/orgs/1/employees/software-engineer/bogus`, `#/orgs/1/workflows` all render the Dashboard silently (`routeFromHash` end → `showHome()`). A user following a truncated/typo'd link gets a wrong page instead of a 404 state.

### 18. Notification bell and "Upgrade to Professional → Active" do nothing
`index.html:37-44` (bell, hardcoded badge "1") and `index.html:100-105` have no listeners in `app.js`. Clicking either changes nothing — no DOM change, no toast, no navigation. The bell permanently advertises an unread count of 1.

### 19. Org switcher pill / gear / Super Admin link all point at `#/admin`
`index.html:51-59`: the pill has `title="Switch organization"` but `href="#/admin"`; the gear's `title="Organizations"` and the "Super Admin" link go to the same place. Three affordances, one destination, none of them the switcher they claim to be.

### 20. Server serves `.bak` source files
**Reproduced:** `GET /index.html.bak` → `200`, 28,599 bytes; `GET /styles.css.bak` → `200`, 34,263 bytes. Stale copies of the app shell and stylesheet are publicly readable from the web root (`ui/public/`). `serveStatic` only blocks path traversal, not backups.

### 21. Toast is the only error channel, and it reports errors for successful actions
`app.js:45-51` — every message auto-hides in 3.2 s, is a single shared node (a newer message overwrites an older error), and has no relation to the control that failed. Combined with #3, opening a page or saving successfully produces a red "failure" that the user can't act on. Several paths rely on it exclusively (`/api/models` failure, provider toggle, workspace load).

### 22. Workflow editor: rename doesn't update the title or the tab title
**Reproduced:** Rename Intake → "Intake Renamed", Save. Toast says "**Workflow steps saved**" (not "renamed"), the on-page `<h2>` updates, but `document.title` stays `Intake · Workflow` until reload.

### 23. AI-assist edits catalog templates with no scope indicator
From `#/admin/workflows/intake` the assistant accepted "add a github commit step" and rewrote `catalog/workflows/intake/workflow.yaml` — the template **every** org copies. The page looks identical to the org-scoped editor (same title format `Intake · Workflow`, same header, no "Template" badge); only the Run button differs. Editing shared templates from an unlabeled screen is a foot-gun.

### 24. New step defaults are blank for several step types
Adding a `github.list_commits` step produces `config: { repo: "", branch: "", limit: "" }` — no sensible defaults — and the step then fails at run time rather than at authoring time. `limit` is a required-ish numeric field with no default and no validation.

### 25. Workflow test input accepts anything until Run is pressed
`#workflow-test-input` is free text; invalid JSON is only caught on Run/Test with a toast (`Test input must be valid JSON`). There is no inline validation, no error marker on the field, and the invalid text stays in the box across step tests.

### 26. Step type `<select>` appears once per step card plus once in the add-bar — easy to edit the wrong one
Every step card renders the full action list (12 options) inline. With a 14-step workflow that is 14 large selects in one scroll, all identical, none labelled with the step they belong to.

### 27. Deleting a workspace file has no optimistic feedback and no undo
`DELETE /employees/:id/workspace/file?path=…` is immediate and permanent (`rmSync` with `recursive`); the UI refreshes the list silently. Confirmation relies on a native `confirm()` and there is no recycle bin.

---

## LOW

### 28. Dashboard "Team" row renders a dangling separator for blank roles

**Status: ✅ RESOLVED** — the role span was removed with #2; the row now renders `provider/model` only.

`<span class="meta">${role} · ${provider}/${model}</span>` → ` · cursor/auto` when `role` is empty (consequence of #2, but visible on its own as `C  Customer Support Specialist  · cursor/auto`).

### 29. "Add user" with an invalid email leaves a stale success/error state
The duplicate-email error toast from the previous attempt persisted through a subsequent invalid-email submit (`toast` still showed `User "qa@example.com" is already in this organization.` while the browser blocked the form). Because the toast is shared and long-lived relative to form interaction, users attribute the wrong error to the wrong attempt.

### 30. Empty provider/role/app filter dropdowns look interactive but are empty
In an org with no credentials, "Filter by provider" contains only "All providers", and "Filter by role" only "All roles" — rendered as enabled comboboxes. Nothing bad happens, but they read as broken.

### 31. `#/orgs/:id/admin` and `#/orgs/:id/admin/profile` render the same page but produce different titles/URLs
Both resolve to page `profile`; the bare form is not canonicalised to the explicit one, so links copied from the address bar differ for the same view.

### 32. Employee id is a UUID for template-created employees but a slug for others
New employees get `crypto.randomUUID()` (`app.js:3905`); existing ones are `software-engineer`, `support-specialist`. The employee URL therefore contains unreadable ids for new hires (`#/orgs/qa-test-org/employees/230352ba-3653-…/chat`), and duplicated ids compound into `…-copy-2-copy`.

### 33. `#/orgs/:id/employees/:id/skills` is a silent alias for `apps`
The route regex accepts `skills`, and `setActiveEmployeeSection` maps it to `apps` — the URL then shows an "Apps" pill active with a URL that says `skills`. Harmless but confusing when shared.

### 34. Static handler mishandles `HEAD` and unknown MIME types
`server.ts:1169-1173` routes `HEAD` through `serveStatic`, which writes the full body; `mime()` also has no entry for `.json`, `.png`, `.ico` (returns `application/octet-stream`), so any such asset added to `ui/public` will download instead of render.

---

## Verified as *working* (no action needed)

- **XSS:** every user-controlled string is escaped before insertion. `<img src=x onerror=…>` submitted as a workflow name, workflow description, and org user name rendered as literal text in the builder, the users list, and the page title; no handler fired.
- **Path traversal:** `/api/orgs/..%2f..%2fetc/org`, `/api/orgs/1/employees/..%2f..%2fetc`, and `workspace/file?path=../../../../../../etc/passwd` are all rejected (404 / `File not found: etc/passwd`, resolved inside the workspace root).
- **Secret handling:** `/api/org` and `/api/org/secrets` return booleans plus `GITHUB_REPO_VALUE` only — no token values are ever sent to the client, and secret inputs are `type=password` with "•••• (configured)" placeholders. Blank keeps the current value; `-` clears it.
- **Token validation:** Slack (`invalid_auth`), GitHub (`Bad credentials`), and HubSpot (`Authentication credentials not found…`) all return actionable 400s with `ok:false`.
- **Delegation model:** toggling "X can delegate to Y" writes to the delegator's own list and reconciles both sides correctly; self-delegation is rejected server-side.
- **Workspace isolation:** file listing/read/delete is scoped per employee and per org; the file viewer correctly reports `File not found` for missing paths.
- **Every route loads without console errors:** 25 deep-linked routes (`#/admin*`, `#/orgs/:id/*` for both orgs, all 10 employee sections, both workflow editors) produced zero `console.error`, zero unhandled rejections, and zero failed requests.

---

## Suggested fix order

1. **#1 execution status** and **#3 wrong "disabled" error** — both are data/trust bugs that make the product lie.
2. ~~**#2 empty roles**~~ ✅ done (role removed from the app) — and **#5 chat draft loss** — cheap fixes, high user impact.
3. **#13 error status codes**, then **#6 mobile layout** (needs a real breakpoint pass).
4. **#4 workflows list page** (or remove the nav item) and **#7 return-hash**.
5. Everything in HIGH/MEDIUM as cleanup, starting with **#14 markdown in chat** and **#16 provider/model on create**.
