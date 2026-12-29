# Workforce24 — messaging foundation

One source of truth for copy. Every claim here comes from the product code and landing page; no users, revenue, testimonials, or customer logos are claimed because none exist yet.

> **Domain placeholder:** all copy uses `https://workforce24.dev` and the graphics use `workforce24.dev` (set in `marketing/config.json`). Replace both with your live domain before publishing.

## One-liners

| Use | Copy | Chars |
| --- | --- | --- |
| 50-char descriptor | `Multiplayer AI teams framework for real work` | 44 |
| Primary tagline | `Multiplayer AI Teams Framework` | 31 |
| Secondary tagline | `People and AI members in one shared team.` | 41 |
| CTA headline | `One line to a running multiplayer team.` | 39 |
| Short positioning | `The multiplayer AI teams framework for real work.` | 49 |
| Alt descriptor | `Cloud-hosted or local multiplayer AI teams framework` | 54 |

### Boilerplate

**25 words**
Workforce24 Teams is a multiplayer AI teams framework where people and AI members share one team, with real apps, skills, explicit permissions, and AI or app-only workflows behind a recorded trail.

**50 words**
Workforce24 Teams is a multiplayer AI teams framework. People and AI members share one workspace: give each AI member a provider, instructions, apps, skills, and tool permissions, then run workflows that mix app actions with AI steps — or skip models entirely — on schedules, webhooks, or the API, and inspect every step together.

**100 words**
Workforce24 Teams is the multiplayer AI teams framework. People and AI members share one team: define each AI member — a Software Engineer, a Support Specialist, a Product Manager — with a model provider, instructions, connected apps, skills, and explicit tool permissions. Then share workflows: short YAML lists of steps that call real apps (HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP) or run an AI step where judgment helps. Workflows can be app-only with zero model calls, run from the browser UI, API, webhook, or schedule, and leave a complete execution trail the whole team can read. Install locally in one line with Docker Desktop, or use it cloud-hosted. Configuration stays in plain YAML and Git, credentials are encrypted at rest, and workspaces are sandboxed.

## Tagline bank

- Multiplayer AI Teams Framework.
- People and AI members in one shared team.
- Roles, not chatbots.
- Workflows that finish the job.
- Every run leaves a trail.
- Deterministic first. AI where it helps.
- Your apps. Your models. Your rules.
- Your stack. Your data. Your files.
- Autonomy, with guardrails.
- AI optional. Audit trail included.
- One line to a running team.

## Proof points

Use only what you can show. Each point maps to the landing page or the repo.

| Theme | Say this | Don't say |
| --- | --- | --- |
| App integrations | 9 real app integrations: HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP | "Hundreds of integrations" or anything not shipped |
| Multiplayer | People and AI members share one team workspace, with team roles and sign-in controls for people and explicit app/tool allowlists for AI members | "Everyone can see everything" or claims of real-time co-editing |
| Roles | 32 member role templates in the catalog (Software Engineer, Support Specialist, Product Manager, QA Engineer, CEO, COO, CTO, …) | "Hire a full company instantly" |
| Workflows | 35 app workflow starters + 8 catalog workflows; all-app or mixed AI + app steps; per-step `when` conditions, bounded `workflow.foreach` loops, and `approval.request` gates with an operator inbox | "Works for every process out of the box" |
| AI optional | App-only workflows run with zero model calls (`hubspot.get_ticket` → `hubspot.update_ticket`); AI is a step (`ai.run`), not the product | "AI-powered everything" |
| Models | Route AI steps across Cursor, OpenAI, Anthropic, DeepSeek, or a local model by team priority | "Cheaper than any alternative" (no pricing validated yet) |
| Local-first | One Node service, SQLite, plain YAML/JSON under `team/<id>/` and `catalog/`, Docker Compose included, no external database or queue | "Zero setup" (needs Docker Desktop) |
| Execution trail | Every run records trigger, steps, model route, token usage, tool calls, outputs, and failures | "Full observability suite" (keep it to what runs record) |
| Security | AES-256-GCM encryption at rest with fail-closed reads; OS-sandboxed member workspaces; loopback portal with signed session cookies; TOTP 2FA, WebAuthn passkeys, OIDC SSO, RBAC; separate webhook bearer auth | "SOC 2 certified" (the repo has a control program and policy suite, not a completed audit) |
| Build | Builder Studio creates members and workflows conversationally; Marketplace installs ready-made roles, apps, skills, and workflow starters | "No code ever" (YAML/Git editing is a feature) |
| Install | `curl -fsSL https://workforce24.dev/install.sh | sh` needs Docker Desktop on macOS or Linux; generates login + encryption key and opens Teams | "Works on any cloud in one click" |

## Voice

- **Plain and specific.** Name the app, the step, the permission. "Fetch the HubSpot ticket, search GitHub, post the brief to Slack" beats "streamline your operations."
- **Matter-of-fact confidence.** We built the guardrails before having users. Let that show through specifics, not superlatives.
- **Deterministic automation is a feature.** Say "AI optional" and "zero model calls" proudly. Never hide the non-AI path to sound more modern.
- **No hype words.** Avoid: revolutionary, supercharge, unleash, 10x, game-changing, seamless, effortless, magic, next-generation, all-in-one.
- **No fabricated social proof.** No testimonials, customer logos, user counts, "trusted by", "join thousands", or press mentions until real. If asked about users, say it's an early working product and invite them to try it.
- **No invented pricing.** Workforce24 Agents has one published simple plan: $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every 3 months), $15.60/mo billed annually ($187.20/year) — 250 credits/mo, all 32 AI employees, top-ups from $19. Teams pricing is not finalized; don't quote Teams tiers or "free forever" in ads. Say "install locally" / "self-hosted" for Teams.
- **Second person, active voice.** "You define each member." "Every run records its steps."
- **Em dashes and tight sentences** are on-brand. No emoji in the product's written copy (the landing page doesn't use any).

## CTA bank

- Install locally in one line
- Read the install guide / Install Workforce24
- Build your first member
- Build a workflow from a prompt
- Explore the platform
- Try it locally

## Links and UTM convention

Base URL: `https://workforce24.dev` (replace with live domain). Use lowercase `utm_source`, `utm_medium`, `utm_campaign`, and `utm_content` (the asset id).

| Placement | URL |
| --- | --- |
| X launch | `https://workforce24.dev/?utm_source=x&utm_medium=social&utm_campaign=launch&utm_content=x-card-1600x900` |
| LinkedIn launch | `https://workforce24.dev/?utm_source=linkedin&utm_medium=social&utm_campaign=launch&utm_content=linkedin-square-1080x1080` |
| Product Hunt | `https://workforce24.dev/?utm_source=producthunt&utm_medium=launch&utm_campaign=launch&utm_content=ph-launch` |
| Hacker News | `https://workforce24.dev/?utm_source=hackernews&utm_medium=social&utm_campaign=launch&utm_content=show-hn` |
| Google Search | `https://workforce24.dev/?utm_source=google&utm_medium=cpc&utm_campaign=search-launch&utm_content={keyword}` |
| LinkedIn Ads | `https://workforce24.dev/?utm_source=linkedin&utm_medium=paid&utm_campaign=launch&utm_content=carousel-2-workflows` |

Keep one campaign name (`launch`) until you start testing variants. Don't track queries containing security tokens or emails; the install page is static marketing only.
