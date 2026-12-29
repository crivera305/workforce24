# LinkedIn

Attach square images from `marketing/graphics/out/`, or upload the six carousel slides (`carousel-1-members.png` → `carousel-6-cta.png`) as a PDF/photo carousel. Keep the link in the first comment if reach is a priority, or in the post for clarity.

## Launch post (long form)

Attach: `carousel-1-members.png` through `carousel-6-cta.png` as a carousel, or `linkedin-square-1080x1080.png` as a single image.

> Most AI tools for work stop at a chat box. Your team's actual work is a repeatable process with real apps, real permissions, and a trail you can inspect.
>
> We've been building Workforce24 Teams: a multiplayer AI teams framework where people and AI members share one team and run workflows together.
>
> A member is not a generic bot. Each one has a role, a model provider, instructions, connected apps, skills, and explicit tool permissions. A Software Engineer can search GitHub, read HubSpot tickets, and post to Slack — and nothing else.
>
> A workflow is a short YAML list of steps. Some call apps directly (hubspot.get_ticket, github.search_code, slack.send_channel). Some run an AI step where judgment helps. App-only workflows run with zero model calls.
>
> Every run records its trigger, model route, tool calls, outputs, and failures. You can debug what broke and tighten the workflow.
>
> A few specifics:
> - 9 real app integrations: HubSpot, GitHub, Slack, Twilio, ElevenLabs, Browser, Runway, OpenAI Image, FTP
> - 32 member role templates and 35 app workflow starters
> - Models are swappable — Cursor, OpenAI, Anthropic, DeepSeek, or a local model — and optional
> - Config lives in plain YAML and Git; credentials are encrypted at rest; member workspaces are sandboxed
> - Install locally in one line with Docker Desktop
>
> It's an early, working product built by one founder. If you run back-office or engineering processes on HubSpot, Slack, and GitHub, I'd love your feedback on what's missing.
>
> Install: https://workforce24.dev
> Details: https://workforce24.dev/?utm_source=linkedin&utm_medium=social&utm_campaign=launch&utm_content=linkedin-launch

**Short version** — attach `linkedin-square-1080x1080.png`

> Multiplayer AI Teams Framework — people and AI members in one shared team.
>
> Workforce24 Teams is a multiplayer AI teams framework where people and AI members share one team — define each AI member with a role, provider, instructions, apps, skills, and tools, then run workflows together. Chain app actions with AI steps, or run app-only workflows with zero model calls. Every run leaves a recorded trail.
>
> Local-first. Plain YAML in Git. Encrypted at rest. Install in one line with Docker Desktop.
>
> https://workforce24.dev

## Follow-up posts

### "Most work doesn't need a model"

Attach: `carousel-4-ai-optional.png`

> A useful question to ask about any AI automation: does this step actually need a model?
>
> Moving a HubSpot ticket to the next pipeline stage doesn't. Fetching open pull requests doesn't. The judgment call — "which of these PRs is riskiest, and why" — might.
>
> Workforce24 workflows can be all app steps (zero model calls) or mix in an ai.run step where judgment helps. Deterministic first, AI where it pays off.

### "Roles, not chatbots"

Attach: `carousel-1-members.png`

> The difference between a chatbot and a teammate is scope.
>
> A chatbot has access to everything you paste into it. A member in Workforce24 has a named role, specific apps, an allowlist of tools, and assigned workflows. It can chat with your team too, but it works from a defined job.
>
> Least privilege isn't just an enterprise word. It's what makes automation safe enough to run on a schedule.

### "The audit trail is the feature"

Attach: `carousel-3-trail.png`

> When automation breaks, the first question is always "what actually happened?"
>
> Workforce24 records each execution: the trigger, the steps, the model route, tool calls, outputs, and failures. Whether a run used a model or only app tools, there's a trail to inspect.
>
> Good automation isn't just fast. It's debuggable.

### "Own your automation config"

Attach: `carousel-5-local-first.png`

> Where does your automation logic live today? Usually in someone else's database.
>
> In Workforce24, members, skills, and workflows are plain YAML and JSON under team/<id>/ and catalog/. You can shape them in the browser UI or review them in Git. Runtime state, encrypted secrets, and execution history live outside the repo, and credentials are stored as AES-256-GCM envelopes.

## Comment strategy

- Reply to every substantive comment within the first two hours with a specific answer, not just "thanks."
- When someone asks about pricing: "Pricing isn't finalized yet — right now you can self-host locally in one line and bring your own model keys. I'm talking to early teams to figure out what a paid hosted tier should include."
- When someone asks about users/traction: be honest. "No paying users yet — it's an early working product and I'm looking for design partners."
- When someone asks "Can it do X?": answer yes/no based on the app catalog, and if it's not supported, say so and ask what integration they'd need.
- Don't argue with competitors by name; contrast on approach (named roles, least privilege, AI optional, self-hosted, audit trail).
- Hashtags (pick 3–5): #AIAgents #Automation #SelfHosted #SoftwareEngineering #AITools
