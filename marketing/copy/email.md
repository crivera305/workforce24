# Email

## Launch announcement

**Subject options (A/B test):**
1. `Members your team can actually delegate to` (43)
2. `Workforce24 Teams installs in one line` (34)
3. `AI optional. Audit trail included.` (35)

**Preheader (≤90):** `Self-hosted AI members: real apps, scoped permissions, and a recorded trail per run.`

**Body (plain text):**

> Hi [FIRST NAME],
>
> Quick note to share what I've been building: Workforce24 Teams.
>
> It's a local-first workspace where you define AI team members — role, model provider, instructions, connected apps, skills, and explicit tool permissions — and assign them workflows.
>
> A workflow is a short YAML list of steps. Some steps call apps directly (HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP). Some run an AI step where judgment helps. App-only workflows run with zero model calls.
>
> Every run records its trigger, steps, model route, tool calls, outputs, and failures, so you can inspect what happened and improve it.
>
> A few details:
> - 9 real app integrations, 25 member role templates, 35 app workflow starters
> - Models from Cursor, OpenAI, Anthropic, DeepSeek, or a local model — or none at all
> - Config in plain YAML and Git; AES-256-GCM encrypted credentials; sandboxed member workspaces
> - Installs locally in one line with Docker Desktop
>
> I'm sharing this early: there are no paying customers yet, and I'm looking for feedback from teams who run real HubSpot / GitHub / Slack processes.
>
> Install locally:
> `curl -fsSL https://workforce24.dev/install.sh | sh`
>
> Or see what's in it: https://workforce24.dev/?utm_source=email&utm_medium=launch&utm_campaign=launch&utm_content=launch-email
>
> If you try it, reply with one thing that felt missing — I read every reply.
>
> — [NAME], founder, Workforce24

**P.S.** `Not ready to install Docker? Reply and tell me your current workflow — I'll show you how it would map to a member and a YAML workflow.`

### Short version (for warm contacts / design partners)

**Subject:** `Early look: Workforce24 Teams (AI members with real apps)`

> Hi [FIRST NAME],
>
> I've been building Workforce24 Teams — a self-hosted workspace for AI team members with scoped app permissions, YAML workflows, and a full execution trail. App-only workflows run with zero model calls; AI is optional.
>
> No paying users yet — I'm looking for a handful of teams to try it on one real process (e.g. HubSpot ticket triage → GitHub code search → Slack brief) and tell me what's missing.
>
> One-line local install (Docker Desktop): `curl -fsSL https://workforce24.dev/install.sh | sh`
>
> Worth a 20-minute look together? — [NAME]

## Follow-up sequence (only to people who opted in)

**Day 3 — try it / demo**
Subject: `What a workflow run looks like`
Body: Show the 4-step bug-ticket-triage example (HubSpot fetch → GitHub search → AI triage → Slack post), link `https://workforce24.dev/?utm_source=email&utm_medium=followup&utm_campaign=launch&utm_content=day3`, and invite a reply with their process.

**Day 7 — feedback question**
Subject: `One question about your current workflow`
Body: Ask what they automate today (Zapier/n8n/manual/VA) and what stops them delegating it. No pitch, one question, link to book a call if appropriate.

## Rules

- Only email people who opted in or asked for updates; never buy lists.
- Keep claims accurate: no "trusted by," no fake numbers, no certified-compliance claim.
- Include a real physical address and unsubscribe link in any bulk send (CAN-SPAM / GDPR).
- Replace `workforce24.dev`, `[NAME]`, and `[FIRST NAME]` before sending.
