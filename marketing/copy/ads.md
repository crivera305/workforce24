# Paid ads

Keep claims identical to the landing page. Do not add user counts, customer logos, pricing, or "SOC 2 certified" (the repo has a control program, not an audit). Every destination URL should include UTMs from `messaging.md`.

## Google Search

**Suggested campaign:** `search-launch` — exact/phrase keywords for high-intent self-hosted AI/automation queries.

**Keyword ideas (start narrow):**
`self hosted ai agents`, `ai workflow automation self hosted`, `open source ai employee alternative`, `ai team members for teams`, `ai agent audit trail`, `hubspot github slack workflow automation`, `local first ai automation`, `yaml workflow automation ai`.

**Negative keywords:** `free`, `jobs`, `career`, `course`, `tutorial`, `download`, `crypto`, `template`.

### Headlines (≤30 characters each)

| Headline | Chars |
| --- | --- |
| `AI Team Members, Self-Hosted` | 28 |
| `Real Apps. Real Permissions.` | 28 |
| `AI Optional. Audit Trail Incl.` | 30 |
| `Local-First AI Team Runner` | 26 |
| `Members You Can Delegate To` | 27 |
| `Run AI or App-Only Workflows` | 28 |
| `Install Locally in One Line` | 27 |
| `YAML Workflows in Git` | 21 |
| `Every Run Leaves a Trail` | 24 |
| `Scoped App Access Per Member` | 28 |
| `Self-Hosted. No Vendor Cloud.` | 29 |
| `Try Workforce24 Locally` | 19 |

### Descriptions (≤90 characters each)

| Description | Chars |
| --- | --- |
| `Define AI members with real apps, skills, and tool permissions. Self-hosted.` | 76 |
| `Chain app actions and optional AI steps. Every execution leaves a trail.` | 72 |
| `One Node service, SQLite, and YAML in Git. Install locally in one line.` | 71 |
| `9 real integrations incl. HubSpot, GitHub, and Slack. AI optional.` | 66 |
| `Encrypted state, sandboxed workspaces, and scoped tools for every member.` | 73 |

**Sitelinks:** Platform / Integrations / Security / Install locally.
**Structured snippets:** Integrations — HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP.

## LinkedIn Ads

**Format:** Single image (`carousel-2-workflows.png` or `linkedin-square-1080x1080.png`) or document ad (the six carousel slides).

**Intro text (≤150 chars recommended):**

> Multiplayer AI Teams Framework. People and AI members in one shared team, with real apps and scoped permissions. AI optional, every step recorded. (137)

**Headline (≤70 chars):** `Multiplayer AI Teams Framework` (31) or `People and AI members in one shared team` (41)

**Description (≤100 chars):** `App-only or AI workflows. Plain YAML in Git. Encrypted state. Install locally in one line.` (90)

**Audience starting point:** Job functions — Engineering, IT, Operations; Seniority — Manager, Director, VP, C-level; Company size — 11–200; Interests — workflow automation, HubSpot, GitHub, DevOps, AI agents. Start small and validate before scaling.

## X Ads

**Promoted post (≤280 chars):** reuse the single launch post from `x-twitter.md` with `x-card-1600x900.png`.

**Shorter variant:**

> Multiplayer AI Teams Framework.
>
> People and AI members in one shared team. Define AI members with real apps, skills, and tool permissions. Run app-only or AI workflows — and review every step together.
>
> Cloud-hosted or local. Install in one line.

**CTA:** Visit site → `https://workforce24.dev/?utm_source=x&utm_medium=paid&utm_campaign=search-launch&utm_content=x-promoted`

## Meta (Instagram / Facebook)

**Primary text:**

> AI teammates should come with boundaries, not just a chat box. Define each member with a provider, instructions, apps, skills, and explicit tool permissions. Run workflows on schedules or webhooks — app-only with zero model calls, or with an AI step where judgment helps. Every run leaves a complete trail. Self-hosted, encrypted at rest, installs locally in one line.

**Headline (≤40 chars):** `Multiplayer AI Teams Framework` (31) or `AI optional. Every step recorded.` (32)

**Description (≤30 chars):** `Local-first. Self-hosted.` (26)

**Creative:** `carousel-3-trail.png` or the six-slide carousel; mobile-first 4:5 crops can be derived from the 1:1 slides — keep headlines inside the center 80% and re-render at 1080×1350 for Feed.

## Testing discipline

- Change one variable per test: headline vs. proof point vs. creative.
- Wait for at least 1,000 impressions per variant before judging.
- Keep a small `ads-log.md` in your workspace with date, channel, variant, spend, clicks, installs, and feedback quotes — don't store secrets or personal data there.
- Primary success metric right now is qualified installs / conversations, not impressions.
