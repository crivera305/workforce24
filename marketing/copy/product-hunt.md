# Product Hunt

## Launch listing

- **Name:** Workforce24 Teams
- **Tagline (≤60 chars):** `Multiplayer AI Teams Framework` (31) or `People and AI members in one shared team` (41)
- **Topics:** AI Agents, Developer Tools, Productivity, Workflow Automation, Self-Hosted
- **Pricing:** Free / self-hosted install (only list paid tiers after you have decided them)
- **Website:** `https://workforce24.dev/?utm_source=producthunt&utm_medium=launch&utm_campaign=launch&utm_content=ph-launch`

### Description (short)

> Workforce24 Teams is the multiplayer AI teams framework. People and AI members share one team: give each AI member a model, instructions, apps, skills, and explicit tool permissions, then run workflows together that mix app actions with AI steps — or skip models entirely. Every run leaves a complete execution trail the whole team can read. Cloud-hosted or self-hosted, plain YAML in Git, installs in one line.

### Description (long)

> A chatbot waits for one message at a time. An Workforce24 member owns a role — Software Engineer, Support Specialist, Product Manager, QA Engineer, and 28 more templates — and works from a defined scope.
>
> **Members:** Choose a provider/model, write instructions, enable apps and skills, and allowlist exact tools. Members get their own workspace, memory, and a sandboxed shell.
>
> **Workflows:** Short YAML lists of steps. A step calls an app directly (HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP) or runs an AI step when judgment helps. App-only workflows run with zero model calls. Trigger runs from the UI, API, webhook, or schedule.
>
> **Audit trail:** Every execution records trigger, steps, model route, token usage, tool calls, outputs, and failures — so you can debug what broke and improve the workflow.
>
> **Local-first:** One Node service, SQLite, and plain YAML/JSON in Git. No external database or queue. Credentials are encrypted at rest with AES-256-GCM, member workspaces are sandboxed, and the portal sits on loopback behind 2FA, passkeys, SSO, and RBAC.
>
> Install locally in one line (requires Docker Desktop on macOS or Linux):
> `curl -fsSL https://workforce24.dev/install.sh | sh`
>
> AI optional. Audit trail included.

## Gallery order

Upload these from `marketing/graphics/out/`:

| # | File | Caption |
| --- | --- | --- |
| 1 | `carousel-6-cta.png` (or `og-image.png`) | Multiplayer AI Teams Framework — people and AI members in one shared team |
| 2 | `carousel-1-members.png` | Roles, not chatbots: provider, apps, skills, scoped tool permissions |
| 3 | `carousel-2-workflows.png` | Workflows that finish the job: app actions + optional AI steps |
| 4 | `carousel-4-ai-optional.png` | AI optional: app-only workflows run with zero model calls |
| 5 | `carousel-3-trail.png` | Every run leaves a trail: trigger, steps, model route, failures |
| 6 | `carousel-5-local-first.png` | Local-first: encrypted state, sandboxed workspaces, YAML in Git |

- **Thumbnail/avatar:** `logo-tile-512.png` (512×512, transparent corners). Upload at full resolution.
- **Maker comment:** post immediately after the listing goes live.

## First (maker) comment

> Hey Product Hunt — I'm [NAME], the founder of Workforce24.
>
> I built Workforce24 because most "AI agents" are either open-ended chat or rigid automations with an LLM bolted on. Real team work is usually a repeatable process: a role, a handful of tools, a clear boundary of what they can touch, and a record of what happened.
>
> Workforce24 Teams turns that into a self-hosted workspace:
> — Members with a model, instructions, apps, skills, and explicit tool permissions
> — Workflows as short YAML steps that call real apps or run an AI step (or zero AI steps)
> — An execution trail for every run — trigger, steps, model route, outputs, failures
> — Local-first state: SQLite, plain YAML in Git, AES-256-GCM encrypted credentials, sandboxed workspaces
>
> It's an early working product and I'm here all day for questions and feedback — especially if you run HubSpot + Slack + GitHub workflows. What would you need before you'd delegate a real process to it?
>
> Try it locally: `curl -fsSL https://workforce24.dev/install.sh | sh` (needs Docker Desktop) or read more at https://workforce24.dev

## Launch-day checklist

- [ ] Replace `[NAME]` and the placeholder domain `workforce24.dev` if your live domain differs.
- [ ] Confirm the Product Hunt tagline is ≤60 characters in the form (counter shown live).
- [ ] Upload the six gallery images in the order above; verify the thumbnail is `logo-tile-512.png`.
- [ ] Confirm install command works from a clean machine with Docker Desktop, and that `https://workforce24.dev` loads over HTTPS.
- [ ] Be available in comments for at least 4 hours; reply to every question.
- [ ] Do not ask for upvotes or trade them. Share the launch link once with context in your communities.
- [ ] Post the maker comment right away and add a first update after the first batch of feedback.
- [ ] Watch the install link for errors; have a hosted demo or screenshots ready for people who can't run Docker.
