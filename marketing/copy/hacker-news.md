# Hacker News

## Show HN

**Title (≤80 chars):** `Show HN: Workforce24 – Self-hosted AI team members with real apps and audit trails` (78)

**URL field:** `https://workforce24.dev`

**Text (self-post body):**

> I'm [NAME], a solo founder. Workforce24 Teams is a multiplayer AI teams framework for people and AI members working in one shared team.
>
> What it does:
>
> - A member has a role, a model provider, instructions, enabled apps, skills, and an explicit allowlist of tools. Example: a Software Engineer member with GitHub, HubSpot, Slack, and FTP tools.
> - Workflows are YAML step lists. A step either calls an app (hubspot.get_ticket, github.search_code, slack.send_channel) or runs an AI step (ai.run). App-only workflows run with zero model calls.
> - Runs trigger from the browser UI, HTTP API, webhook, or schedule. Every run writes an execution trail: trigger, steps, model route, token usage, tool calls, outputs, failures.
> - Everything is local: one Node 22 + TypeScript process, SQLite, plain YAML/JSON. Credentials are AES-256-GCM envelopes (fail-closed reads), credentials/state live outside the repo, member workspaces use OS sandboxes (bubblewrap on Linux, sandbox-exec on macOS), and the portal binds to 127.0.0.1 behind sessions, TOTP 2FA, WebAuthn passkeys, OIDC SSO, and RBAC.
>
> Ships with 9 app integrations (HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP), 32 member role templates, 35 app workflow starters, 8 catalog workflows, a conversational Builder Studio, and a Marketplace.
>
> Install (needs Docker Desktop on macOS or Linux):
> `curl -fsSL https://workforce24.dev/install.sh | sh`
>
> Honest status: no paying users yet, built solo, 692 tests passing as of Dec 24, 2026. AI providers supported: Cursor, OpenAI, Anthropic, DeepSeek, and local OpenAI-compatible models. It is not a hosted SaaS — you run it yourself.
>
> I'd appreciate feedback on the permission model, the workflow YAML, and what integration you'd want next. I'll answer questions here.

## Likely questions and honest answers

- **"How is this different from n8n / Zapier?"** "Overlap on workflow automation. Difference is the member layer: named roles with scoped app tools, AI as an optional step (many workflows call zero models), and a YAML/Git, self-hosted posture. n8n is also fair game to use alongside."
- **"Why not just use an agent framework?"** "Frameworks give you building blocks. Workforce24 is the control plane around them: members, catalog/marketplace, schedules, webhooks, execution trail, encryption, auth. It wraps existing harnesses (Pi, Cursor SDK, Agent SDK)."
- **"Does it require an LLM key?"** "No. You can run app-only workflows and never configure a model provider. Add a provider when you want ai.run steps."
- **"Is it open source?"** Answer truthfully for your repo/license. If no license file yet, say the source is currently private/not yet published and the install ships a built package — never claim OSS without a license.
- **"Security review / SOC 2?"** "There's a SOC 2-aligned policy suite, risk register, control matrix, and runbooks in the repo, plus encryption at rest, sandboxed shells, and audit logging. It is not a certified audit — that's a future step."
- **"Why Docker if it's local-first?"** "Docker Compose gives one reproducible stack (app + bundled headless Chromium sidecar + local TTS sidecar). State lives on a volume; local npm run is available for development."
- **"What's the catch?"** "Early product: no paying users, pricing not finalized, solo founder. It's real software — the tests and features are in the repo — not a waitlist."
- **"Can I use it with my own tools?"** "There are 9 real integrations shipping today. More are added only when a real integration exists. You can ask what's next."

## Posting notes

- Post from your personal account as a Show HN text post. HN frowns on marketing language; the body above stays concrete and states status plainly.
- Use the exact title and don't resubmit the same URL repeatedly. If it doesn't get traction, wait a few weeks before trying a different framing.
- Post on a weekday morning (US Pacific) and stay available to answer technical comments for several hours.
- Don't ask anyone to upvote. Do share the URL in relevant communities with context.
- Be ready to be candid about limitations: no users yet, Docker requirement, 9 integrations, no hosted demo.

## Reddit variants

### r/selfhosted

**Title:** `Workforce24 Teams – self-hosted AI members with scoped app permissions and YAML workflows` (self post)

> I built a self-hosted control plane for AI team members. Each member has a role, model, instructions, enabled apps/skills, and explicit tool permissions. Workflows are YAML steps that call real apps or run an optional AI step (app-only workflows need zero model calls). Runs trigger from the UI, API, webhook, or schedule and record a full execution trail.
>
> Local-first: one Node service + SQLite, plain YAML state, AES-256-GCM encrypted credentials, OS-sandboxed shells, loopback portal with 2FA/passkeys/SSO/RBAC. Docker Compose included. 9 real integrations today (HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP).
>
> It's an early working product, no paying users yet. Would appreciate feedback on whether the YAML-first model and permission setup make sense to self-hosters. Install: `curl -fsSL https://workforce24.dev/install.sh | sh` (needs Docker Desktop). Docs: https://workforce24.dev

### r/SideProject

**Title:** `I built Workforce24 Teams — AI members with real apps, scoped permissions, and an execution trail`

> Chatbots wait for one message at a time. I wanted teammates that own a role: define a Software Engineer with GitHub, HubSpot, and Slack tool allowlists, assign a bug-triage workflow, run it on a schedule, and inspect every step afterward.
>
> App-only workflows run with zero model calls; AI is an optional step. Self-hosted with YAML in Git and encrypted state. Install locally in one line with Docker Desktop.
>
> Honest stage: solo founder, no paying users yet. I'd love feedback on the workflow builder and what app integrations to add next. https://workforce24.dev
