# X / Twitter

Attach images from `marketing/graphics/out/`. Every post below is ≤280 characters (verify after any edit). No emoji.

## Launch announcement (single post)

Attach: `carousel-6-cta.png` (or `x-card-1600x900.png`).

> Multiplayer AI Teams Framework.
>
> Workforce24 Teams is a multiplayer AI teams framework where people and AI members share one team — provider, instructions, apps, skills, permissions — and run workflows together.
>
> App-only or AI steps. Every step recorded.
>
> Install in one line: https://workforce24.dev

## Launch thread (8 posts)

**1/8** — attach `x-card-1600x900.png`

> Multiplayer AI Teams Framework.
>
> Workforce24 Teams is a multiplayer AI teams framework where people and AI members share one team — provider, instructions, apps, skills, permissions — and run workflows together.
>
> App-only or AI steps. Every step recorded.
>
> 1/8

**2/8** — attach `carousel-1-members.png`

> Members, not chatbots.
>
> Each member gets a role, a model provider, instructions, enabled apps, skills, and explicit tool permissions. A Software Engineer can use GitHub, HubSpot, and Slack — not every credential you own.
>
> 2/8

**3/8** — attach `carousel-2-workflows.png`

> Workflows are short YAML lists of steps.
>
> A step calls an app directly (hubspot.get_ticket, github.search_code, slack.send_channel) or runs an AI step (ai.run) when judgment helps. Run from the UI, API, webhook, or a schedule.
>
> 3/8

**4/8** — attach `carousel-4-ai-optional.png`

> AI optional — and often unnecessary.
>
> App-only workflows like HubSpot: Update Ticket run with zero model calls. When you do want AI, add one step and keep the rest deterministic. Route across Cursor, OpenAI, Anthropic, DeepSeek, or a local model.
>
> 4/8

**5/8** — attach `carousel-3-trail.png`

> Every run leaves a trail.
>
> Each execution records its trigger, steps, model route, token usage, tool calls, outputs, and failures. Inspect what happened, debug what broke, improve the workflow.
>
> 5/8

**6/8** — no image

> Connect real apps: HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, and FTP.
>
> 32 member roles and 35 app workflow starters in the catalog. Shape new ones in Builder Studio or in YAML you own.
>
> 6/8

**7/8** — attach `carousel-5-local-first.png`

> Your stack. Your data. Your files.
>
> One Node service, SQLite, and plain YAML in Git. Credentials encrypted at rest (AES-256-GCM), sandboxed member workspaces, portal on loopback with 2FA, passkeys, SSO, and RBAC.
>
> 7/8

**8/8** — attach `carousel-6-cta.png`

> Install locally in one line. Needs Docker Desktop on macOS or Linux — it generates a login and encryption key, starts Teams, and opens your browser.
>
> $ curl -fsSL https://workforce24.dev/install.sh | sh
>
> https://workforce24.dev
>
> 8/8

## Standalone posts

**Contrast post** — attach `linkedin-square-1080x1080.png`

> A chatbot waits for one message at a time.
>
> An Workforce24 member owns a role, uses scoped app permissions, runs multi-step workflows on schedules or webhooks, and leaves a recorded trail behind every job.
>
> Plenty of that work doesn't need a model at all.

**Zero model calls** — attach `carousel-4-ai-optional.png`

> Hot take: most "AI automation" should be a deterministic workflow.
>
> HubSpot: Update Ticket fetches a ticket and moves its stage with zero model calls. When judgment helps, add one ai.run step. AI is a step, not the product.

**Execution trail** — attach `carousel-3-trail.png`

> "The agent did something weird" is not a debugging strategy.
>
> Every Workforce24 run records its trigger, model route, each step's inputs and outputs, and failures. You can see exactly what happened before you change anything.

**Local-first** — attach `carousel-5-local-first.png`

> Your automation config should be plain files you can git diff, not a vendor's database.
>
> Workforce24 stores members, skills, and workflows as YAML under team/<id>/ and catalog/. Runtime state and encrypted secrets live outside the repo.

**Prompt-to-workflow** — attach `carousel-2-workflows.png`

> Sample brief for Builder Studio:
>
> "When a bug ticket arrives: pull the HubSpot ticket and comments, search the GitHub repo for related files, write a short root-cause brief, post it to #development in Slack."
>
> It builds the steps; you review the permissions and YAML.

## Profile

**Bio (≤160 chars)**

> Local-first OS for teams of AI members: real apps, scoped permissions, AI-optional workflows, every step recorded. Install in one line.

**Pinned post:** the 8-post launch thread.
**Header:** `banner-1500x500.png`. **Avatar:** `logo-tile-512.png` (crop to the circle in X's uploader; keep the mark centered and generous).

## Replies and quote-post prompts

- When asked "How is this different from Zapier?": "Zapier connects apps; Workforce24 adds named members with scoped permissions, AI as an optional step, and an execution trail for every run. It's self-hosted with YAML in Git."
- When asked "Does it need OpenAI?": "No. Workflows can be all app steps with zero model calls. You choose providers per team — Cursor, OpenAI, Anthropic, DeepSeek, or a local model."
- When asked "Is it open source / how do I run it?": answer truthfully based on your repo/license; point to the install command and Docker requirement.
- Quote-post prompt: "App-only workflows are underrated. What's the last thing you automated that didn't need a model?"
