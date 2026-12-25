# YC Demo — Scripted Walkthrough

Target: a **2–3 minute** screen recording (hard limits on the YC form: 3 minutes, 100 MB)
showing the real product end to end. No slides, no mockups — record the running app.

The walkthrough below was verified against the local Docker stack on Dec 24, 2026:

- Signed out, `http://127.0.0.1:3924/` serves the landing page (`/landing`).
- Sign-in form at `/login` posts to the portal and redirects to `/team/1/home`.
- The **app-only** workflow `Browser: Capture Page` (`browser-capture-page`) runs
  end-to-end through the bundled headless Chromium sidecar and succeeds with **zero
  model calls and zero external API keys** (verified as execution `EX-00326`:
  `browser.navigate` → `browser.read` → `browser.screenshot`, screenshot saved under
  the member workspace at `browser/screenshots/screenshot-<ts>.png`).

---

## 1. Pre-flight (before you hit record)

### 1.1 Start the stack

From the repo root:

```bash
make docker-up
curl -sS http://127.0.0.1:3924/api/health     # {"ok":true,"port":3924}
```

Open **http://teams.localhost:3924** (or `http://127.0.0.1:3924`).
Login: `TEAMS_UI_USERNAME` / `TEAMS_UI_PASSWORD` from `teams-app/.env.local`.

> Never show `teams-app/.env.local`, `secrets.json`, the terminal history, or any
> provider key on screen while recording.

### 1.2 Prepare the demo workflow

1. Go to **Workflows → Browser: Capture Page**
   (`http://127.0.0.1:3924/team/1/workflows/browser-capture-page`).
2. Set **Default member** to a team member (e.g. `CEO` or
   `Software Engineer: VisitorHive ( cursor )`). The Run button saves this
   automatically, but set it before recording so the run doesn't fail.
   *(Verified failure without it: "The Browser workflow step needs a member context.
   Assign the workflow to a member before running it.")*
3. Put `http://teams-app:3924/landing` in the **url** run input and click
   **Run all steps** once to confirm it succeeds. You should see a toast
   `Ran 3 step(s) · EX-…` and three green steps.

> **Why `teams-app` not `127.0.0.1`?** The Browser app runs in the headless Chromium
> sidecar container, so it resolves the app on the Compose network by service name
> (`http://teams-app:3924/...`). `127.0.0.1` inside the sidecar is the sidecar itself
> (verified: `ERR_CONNECTION_REFUSED`). If the machine has outbound internet, a public
> URL such as `https://example.com` also works; `curl` to external hosts is not
> available in every local environment, so the internal URL is the reliable choice.

### 1.3 Optional AI segment (only if a model provider is configured)

The app-only demo above needs no API key. To also show an AI step:

1. Open **Settings → AI → Providers** (`/team/1/settings`) and add a provider key
   (e.g. Cursor) — `[FOUNDER: do this before recording; do not show the key field on screen]`.
2. Either chat with the `Software Engineer` member, or run
   **Workflows → Team: Daily attention triage** (a single `ai.run` step).
3. When it finishes, open the execution to show the model, tokens, and cost recorded
   in the trace.

If no provider key is configured for the recording, **skip this segment** — the
app-only story is still complete (and "AI is optional; app-only workflows run with
zero model calls" is one of the strongest differentiators to narrate).

### 1.4 Recording setup

- Clean browser profile/incognito window, one tab, 1280×800, 100% zoom.
- Turn off notifications, hide bookmarks bar, close unrelated apps.
- Screen recorder: macOS QuickTime (File → New Screen Recording) or OBS. Use
  **Presenter Overlay** or record at 1280×800 so text stays readable.
- Speak live over the recording (or record a clean voiceover afterwards). Keep it in
  your own words — do not read a scripted voiceover.
- The YC demo field takes one attached video: check size < 100 MB and length < 3:00.

---

## 2. Shot-by-shot script (~2:00–2:25)

Use this as a shot list and talking-points guide, not a word-for-word script.

### Scene 1 — Landing page (0:00–0:10)

- **Show:** a separate signed-out window at `http://127.0.0.1:3924/` (renders the
  landing page), top of page. Point at the headline and the one-line install snippet.
- **Say:** "This is Workforce24 — the workspace where you create AI team members with real
  apps, skills, and permissions, and give them workflows that actually finish work."

### Scene 2 — Sign in (0:10–0:20)

- **Show:** same window → **Open Teams / Sign in** → `/login`. Enter username/password
  (hide the password), click **Sign in**. Lands on `/team/1/home`.
- **Say:** "Every instance is self-hosted and gated behind a real login."

### Scene 3 — Home + the team (0:20–0:35)

- **Show:** **Home** `/team/1/home` for team **VisitorHive**. Sweep over the sidebar:
  **Builder**, **Members**, **Workflows**, **Executions**, **Schedules**,
  **Knowledge Base**, **Memory**, **Apps**, **Marketplace**, **Settings**.
- **Say:** "This is one team. You get members, workflows, an execution log, schedules,
  a knowledge base, memory, and an app marketplace — all in one local stack."

### Scene 4 — Members with real identities and scope (0:35–0:55)

- **Show:** **Members** `/team/1/members`. Click **Software Engineer** (the
  VisitorHive / Cursor member). Show: provider + model, instructions, assigned apps
  (HubSpot, GitHub, Slack), skills, workflows, permissions/delegation, and the chat
  entry point. If convenient, flash **Builder** (Builder Studio) and say a member or
  workflow can be created conversationally.
- **Say:** "A member is a named role: a model, an instruction set, specific apps, and
  explicit permissions — not a generic chatbot. This member is a Software Engineer
  wired to HubSpot, GitHub, and Slack."

### Scene 5 — Run a real workflow (0:55–1:30)

- **Show:** **Workflows** `/team/1/workflows` → open **Browser: Capture Page**
  (`/team/1/workflows/browser-capture-page`).
  - Point at the three steps: `browser.navigate` → `browser.read` →
    `browser.screenshot`.
  - Point at **Default member** (already set from pre-flight).
  - In **Run inputs**, fill `url` = `http://teams-app:3924/landing`.
  - Click **Run all steps**. Let the steps run; toast shows
    `Ran 3 step(s) · EX-…`.
  - Point at the saved step history on the page and the **Webhook** box (expand it
    briefly: "Any workflow is also a webhook or API call").
- **Say:** "This workflow is three app steps — no model calls at all. It opens a page
  in the bundled headless browser, reads it, and saves a screenshot into the member's
  workspace. When judgment is needed, you add an AI step — and only then is a model
  called."

> **Important:** the first `browser.navigate` can take ~15 seconds (Chromium cold
> start). Start the run, keep talking, and let it finish on camera.

### Scene 6 — The execution trail (1:30–1:55)

- **Show:** **Executions** `/team/1/executions` → open the newest
  **Browser: Capture Page** run. Show the execution detail: trigger = manual, input,
  per-step status/duration/logs, structured output, and the screenshot artifact
  (`embed_url` / member workspace file under `browser/screenshots/`). If useful, open
  **File system** and show the saved file in the member workspace.
- **Say:** "Every run leaves a trail: what triggered it, every step's input, output,
  timing, logs, and artifacts — plus the model, tokens, and cost when AI is used. That
  audit trail is what makes this safe to give real access to."

### Scene 7 — Optional AI segment (1:55–2:20, only if a provider key is configured)

- **Show:** pick one:
  - **Members → Software Engineer → chat**, send one short prompt
    (e.g. "List the files in your workspace and summarize what's there"), or
  - **Workflows → Team: Daily attention triage → Run all steps**, then open the new
    execution and point at the `ai.run` step's model/token/cost metadata.
- **Say:** "Same execution trail for AI steps: which model was routed, what tools were
  called, what it cost."

### Scene 8 — Close (2:20–2:25)

- **Show:** the landing page CTA section again (or the workflow's Webhook section).
- **Say:** "Install locally in one line, or self-host it. All state is encrypted on
  your machine; app-only workflows run with no model calls; every step is recorded.
  That's Workforce24."

---

## 3. Fallbacks and pitfalls

| Symptom | Cause | Fix |
| --- | --- | --- |
| `Could not open http://127.0.0.1:3924/...: ERR_CONNECTION_REFUSED` | The Browser app runs in the `browser` sidecar container; `127.0.0.1` is the sidecar itself | Use `http://teams-app:3924/landing` (verified) or a public URL |
| `The Browser workflow step needs a member context. Assign the workflow to a member before running it.` | The workflow has no default member | Pick **Default member** on the workflow page before Run (saved automatically on Run) |
| AI step fails / says provider unavailable | No provider key configured | Skip Scene 7, or add a key in **Settings → AI → Providers** beforehand |
| Login returns "Too many failed sign-in attempts" | Rate limiter after repeated bad passwords | Wait out the window or restart the stack; make sure credentials come from `teams-app/.env.local` |
| Run fails on stage | Network is unavailable in your environment | Use a URL on the Compose network (like the landing page above) |

Optional clean slate for re-recording (fresh runtime state, keeps committed team
config and `.env.local`):

```bash
make docker-down
TEAMS_STATE_HOST_DIR=/tmp/workforce24-demo-state make docker-up
```

> Note: the Dec 24 verification left executions `EX-00324` and `EX-00325` (failed, no
> member context) and `EX-00326` (succeeded) in the normal local state dir. They do
> not affect anything, but use the clean state command above if you want the first
> recording to show only your own run.

---

## 4. Checklist for what the video must show

- [ ] Landing page + one-line install (10s is enough)
- [ ] Sign in through the real login
- [ ] One member with apps and permissions
- [ ] One workflow run end-to-end **in the UI** (not just described)
- [ ] The resulting execution trail with step logs/outputs/artifact
- [ ] Optional: one AI step's model/token/cost record
- [ ] All of it narrated by the founder, under 3:00, file under 100 MB
