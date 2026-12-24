# Teams App — Build vs. Buy Analysis

## 1. Architecture Overview

Teams App is a **multi-tenant AI agent orchestration platform** built as a single Node.js process (TypeScript 5.x, no build step via `tsx`). It combines:

- A **team management system** (members, workflows, schedules)
- An **AI model routing layer** (Cursor SDK, OpenAI, Anthropic, local LLMs via Pi runtime)
- A **plugin marketplace** (Slack, GitHub, HubSpot, OpenAI, Twilio, Browser, etc.)
- A **workflow engine** (linear, Zapier-style step execution with template interpolation)
- A **real-time chat UI** (SSE streaming, full SPA, webhooks)
- A **scheduler** (cron-like recurring jobs, one-time triggers)
- **Observability** (Prometheus metrics, structured logging, distributed tracing)
- **Security** (envelope encryption, timing-safe auth, CSP, rate limiting)

**Runtime:** Node 22, `tsx` (TypeScript 5.x, no compilation), SQLite for runtime state, YAML for config, file-system KV store.

**Codebase size:** ~300+ TypeScript files across bot/lib, bot/harness, bot/tools, bot/skills, catalog/apps, ui/, market-place, evals, test.

---

## 2. Subsystem Breakdown

### 2.1 AI Harness Layer (`bot/lib/harness/`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| `cursor-adapter.ts` | Wraps Cursor's `@grok/agent-sdk` — tool calling, streaming, cost tracking, agent resume | **High** — proprietary integration with Cursor's SDK, handles streaming, tool bridging, timeout/cancellation, usage/cost attribution |
| `pi-adapter.ts` | Wraps Pi's SDK (OpenAI/Anthropic/local backends) — session management, tool exposure, sandbox, skill loading | **High** — multi-provider abstraction with capability negotiation |
| `pi-model.ts` | Model resolution (Splash, LM Studio, Ollama, OpenAI, Anthropic, DeepSeek) | **Medium** — routing logic is standard but implementation is specific |
| `sandbox.ts` | Read-only path expansion for Pi sessions | **Medium** — filesystem sandboxing |
| `confined-tools.ts` | Constrained tool access for Pi | **Medium** |
| `registry.ts` | Harness adapter registration | **Low** — boilerplate |
| `tool-output.ts` | Truncation, serialization for tool results | **Low** |
| `types.ts` | Canonical `HarnessAdapter` interface | **Medium** — defines the platform's contract for model providers |

### 2.2 Workflow Engine (`bot/lib/workflow-steps.ts`, `runtime.ts`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| `workflow-steps.ts` | 12+ built-in step types (`ai.run`, `set_value`, `workflow.exit`, `team.*` for activity/roster/usage/schedule/execution lookups), template interpolation (`{{steps.N.output.field}}`), conditional gates (`when` fields), step execution with analytics | **High** — the core product differentiator: a YAML-driven, template-interpolated workflow engine with AI-first step types and team-domain steps (activity digests, usage reports, schedule health) |
| `runtime.ts` | Execution lifecycle (start, finish, reopen, reconcile), task assignment, event recording, deduplication, status derivation from event streams | **High** — event-sourced execution engine with disk-backed events and SQLite indexing, idempotent event recording |
| `runtime-db.ts` | SQLite schema and queries for executions, tasks, schedules, chat summaries | **Medium** — standard DB layer but the schema is proprietary |
| `member-chat.ts` / `member-chat-runtime.ts` | Multi-turn chat with SSE streaming, queuing (concurrent-turn guard against race conditions), host chat shortcuts, attachment handling, tool call bridging | **High** — concurrent-turn queuing, host chat routing, attachment processing, real-time SSE |

### 2.3 Plugin/Integration System (`bot/lib/app-registry.ts`, `app-plugin.ts`, `catalog/apps/`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| `app-registry.ts` | Dynamic ESM plugin loading (ESM cache bypass via `?generation=` query params), lazy loading, invalidation, per-plugin lifecycle hooks (boot, secrets updated, after member turn, route handling, webhooks) | **High** — hot-pluggable architecture with explicit contract validation, dynamic ESM imports without build step |
| `app-plugin.ts` | Canonical plugin contract (`CatalogAppPlugin`), capability-based permission system (`hasCapability`, `hasScope`), E.164 phone coercion, credential pattern matching | **High** — the entire extension model. 13 hook points per plugin. Hierarchical capability permissions. Credential scanning. |
| `catalog/apps/slack/` | 18 files: inbound webhooks, direct messages, channel updates, thread replies, history, uploads, Slack bot tools, workflow steps, UI routes, test suite | **Medium** — standard Slack API integration but the workflow step definitions and host chat shortcuts are valuable |
| `catalog/apps/github/` | Issues, PRs, repos, branches, releases, labels, milestones, workflows, GPG signing | **Medium** — standard GitHub API |
| `catalog/apps/hubspot/` | Deals, contacts, companies, tickets, pipelines, line items, quotes | **Medium** — standard HubSpot CRM API |
| `catalog/apps/openai/` | Assistants, files, audio, images, moderation | **Medium** — standard OpenAI API |
| `catalog/apps/twilio/` | SMS, voice, messaging, phone numbers, Studio | **Medium** — standard Twilio API |
| `catalog/apps/browser/` | Full Chromium automation with Puppeteer | **Medium** — standard Puppeteer |
| `catalog/apps/elevenlabs/` | Speech synthesis, voice cloning | **Low** |
| `catalog/apps/ftp/` | FTP/SFTP file operations | **Low** |
| `catalog/apps/runway/` | Video generation via RunwayML | **Low** |

### 2.4 Team & Member Management (`bot/lib/team/`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| Members system | Profiles, categories, language, model/provider assignment, app/skill assignment, delegation | **Medium** — fairly standard RBAC but the per-member AI configuration (provider, model, local backend) is sophisticated |
| Workflows | CRUD for workflow definitions with inputs, steps, members | **Medium** |
| Team settings | Provider priority, enabled/disabled apps and skills, per-provider API config (OpenAI, Anthropic, local backends) | **Medium** — multi-provider fallback routing is a notable feature |
| Team export/import | Zip-based portable config with credential scanning, safe import (staging + atomic rename), backup/restore | **High** — credential-scanning import pipeline with path validation, blocking lists, state isolation |

### 2.5 Scheduling (`bot/lib/schedules.ts`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| Scheduler | One-time and recurring schedules with timezone-aware wall-clock execution, interval stepping, weekday filters, sub-daily recurrence | **Medium** — standard scheduler but the timezone handling (minutes offset, `days_of_week`, `time_of_day`, sub-daily anchored to wall clock) is well-implemented |

### 2.6 Provider Routing (`bot/lib/provider-routing.ts`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| `resolveProviderTargets` | Prioritized provider resolution: member's preferred → team's priority → configured fallback, only enabled providers with valid credentials | **Medium** — multi-provider fallback with credential checking is a solid pattern |

### 2.7 Observability (`bot/lib/observability/`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| `logger.ts` | JSON structured logging with key redaction (password, token, secret, api_key patterns) | **Low** — standard structured logging |
| `metrics.ts` | Prometheus metrics (counters, histograms, gauges), custom business metrics | **Low** — standard prom-client usage |
| `tracing.ts` | OpenTelemetry setup, HTTP span exporters, W3C traceparent propagation | **Low** — standard OTel |
| `error-tracking.ts` | Sentry integration, error categorization | **Low** — standard Sentry |
| `request.ts` | Request ID correlation, response timing | **Low** |
| `context.ts` | AsyncLocalStorage context propagation | **Low** |

### 2.8 Security (`bot/lib/secrets-store.ts`, `ui/auth.ts`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| Secrets store | Envelope encryption (AES-256-GCM), per-key wrapping, disk-backed storage, secret scanning | **High** — envelope encryption with per-workflow keys, audit trail, fail-closed reads |
| Auth | Timing-safe comparison, session cookies, CSP headers, rate limiting, bearer token auth for metrics | **Medium** — standard but well-implemented |

### 2.9 UI Layer (`ui/`)
| Component | Description | Uniqueness |
|-----------|-------------|------------|
| SPA JavaScript | ~25 client JS files (01-23), ~20 CSS files, no framework — vanilla JS with event delegation, DOM binding, SSE streaming for chat | **Medium** — framework-free SPA is unusual and demonstrates deep web skills, but the functionality is standard |
| HTTP routes | REST API for members, workflows, executions, schedules, marketplace, webhooks, TTS, builder | **Low** — standard REST APIs |
| SSE streaming | Real-time chat updates, workflow execution progress | **Low** |

---

## 3. Build vs. Buy Assessment

### 3.1 What is Unique / Proprietary (High Build Cost)

| Area | Lines of Code | Estimated Build Cost | Why It's Hard |
|------|---------------|---------------------|---------------|
| **Workflow engine + AI step types** | ~400 lines | $80K–120K | The template interpolation, conditional gates, `ai.run` with chat session reuse, team-domain steps (activity digests, usage reports, schedule health), and execution reconciliation from events is sophisticated and business-logic-heavy |
| **Plugin system (app-registry + app-plugin)** | ~350 lines | $60K–90K | 13 hook types, dynamic ESM loading without build step, explicit contract validation, capability-based permissions, credential scanning, hot-pluggable lifecycle |
| **AI harness adapters** | ~600 lines | $100K–150K | Two complete model providers (Cursor SDK + Pi runtime) with tool bridging, streaming, cost attribution, agent resume, timeout/cancellation — each is a substantial integration |
| **Team import/export pipeline** | ~300 lines | $40K–60K | Credential-scanning validation, path security, atomic rename with backup, state isolation, format versioning |
| **Envelope encryption (secrets-store)** | ~150 lines | $30K–50K | AES-256-GCM envelope encryption, per-key wrapping, audit trail, fail-closed reads |

**Total unique code:** ~1,800 lines, **Build cost:** $310K–470K

### 3.2 What is Standard / Commodity (Low Build Cost)

| Area | Lines of Code | Estimated Build Cost | Notes |
|------|---------------|---------------------|-------|
| Slack integration | ~800 lines | $15K–25K | Standard Slack API — well-documented, many examples |
| GitHub integration | ~500 lines | $10K–15K | Standard GitHub API |
| HubSpot integration | ~500 lines | $10K–15K | Standard HubSpot CRM API |
| OpenAI integration | ~400 lines | $8K–12K | Standard OpenAI API |
| Twilio integration | ~400 lines | $8K–12K | Standard Twilio API |
| Browser/Puppeteer | ~300 lines | $8K–12K | Standard Puppeteer |
| ElevenLabs/FTP/Runway | ~300 lines | $8K–12K | Standard APIs |
| Scheduler (cron) | ~300 lines | $10K–15K | Standard scheduling library |
| Chat queue + SSE | ~200 lines | $10K–15K | Standard real-time pattern |
| UI (vanilla SPA) | ~3,000 lines | $20K–30K | No framework but lots of boilerplate HTML/JS/CSS |
| Observability (Otel, Prometheus) | ~200 lines | $5K–10K | Standard libraries |
| Auth/CSP/Rate limiting | ~300 lines | $8K–12K | Standard security patterns |
| Team export/import (pipeline) | ~300 lines | $15K–20K | Standard zip+validation pattern |

**Total commodity code:** ~7,300 lines, **Build cost:** $145K–220K

### 3.3 Total System Cost Summary

| Category | Lines of Code | Build Cost |
|----------|---------------|------------|
| Unique / Proprietary | ~1,800 | $310K–470K |
| Standard / Commodity | ~7,300 | $145K–220K |
| **TOTAL** | **~9,100** | **$455K–690K** |

*(Note: Lines of code are a rough proxy for complexity. The value is really in the integration depth, not raw count.)*

---

## 4. Business Value Assessment

### 4.1 What This Product Actually Solves

This is **not** a general-purpose chatbot platform. It's specifically designed for:

> **Teams that want to organize AI agents as "members" with assigned skills, integrate them with their existing tools (Slack, GitHub, HubSpot, etc.), run scheduled automated workflows, and monitor everything.**

Key value props:
1. **AI-as-team-members model** — Assign "members" who have personas, assigned integrations, and assigned skills
2. **Workflow-as-code** — YAML-driven, Zapier-like workflows with AI as a step type
3. **Multi-provider AI fallback** — Cursor, OpenAI, Anthropic, local LLMs — all with cost tracking
4. **Team-domain operations** — Built-in workflow steps for activity digests, usage reports, schedule health
5. **Plugin marketplace** — Pre-built Slack, GitHub, HubSpot, Twilio integrations
6. **Security-first** — Envelope encryption, credential scanning, CSP, rate limiting

### 4.2 Market Positioning

This competes with:
- **Zapier/Make.com** (workflow automation) — but with AI as a first-class step type
- **LangChain/LlamaIndex** (AI orchestration) — but with team management and scheduling
- **n8n** (open-source workflow) — but with AI-first design
- **Custom AI agent platforms** (build from scratch) — this is the alternative

**It's a "productivity AI platform" for teams, not a consumer chatbot.** The target buyer is a technical team lead or CTO who wants to deploy AI agents into their existing Slack/Teams/GitHub/CRM workflows without building each integration individually.

---

## 5. Purchase Viability

### 5.1 Strengths

- **Complete, functional system** — not a prototype. 300+ TypeScript files, marketplace with 10+ integrations, full UI, scheduling, observability, security
- **Zero NPM dependencies for core** — only `@cursor/sdk`, `@earendil-works/pi-coding-agent`, `sqlite3`, `js-yaml`
- **Production-ready architecture** — Docker-native, file-system KV store, SQLite runtime state, envelope encryption
- **Plugin extensibility** — 13 hook types, dynamic loading, explicit validation
- **Multi-provider AI** — Cursor + OpenAI + Anthropic + local LLMs with fallback routing
- **Team-centric model** — members with assigned apps, skills, workflows, schedules
- **Good test coverage** — many test files for core integrations

### 5.2 Weaknesses / Risks

- **Single-point architecture** — runs as one Node.js process; no clustering, no horizontal scaling
- **File-system + SQLite state** — not distributed; no HA, no multi-node
- **No Kubernetes/infrastructure** — Docker Compose only; no Helm charts, no cloud-native deployment
- **Vanilla JS UI** — functional but no framework; harder to maintain and extend for frontend developers
- **No CI/CD** — no GitHub Actions, no automated testing pipeline
- **No backups/DR** — no disaster recovery for `TEAMS_STATE_ROOT`
- **Small ecosystem** — only 10 catalog apps; no community plugin marketplace
- **Unproven at scale** — unknown how it performs with 100+ members, 1000+ workflows

### 5.3 Due Diligence Questions

Before purchasing, verify:

1. **Production experience** — Is this running in production? With how many teams/members/workflows?
2. **Support model** — Is the author available for support/consulting?
3. **Licensing** — What is the license? Can you fork/modify?
4. **Roadmap** — What features are planned? (Scaling, multi-node, more integrations)
5. **Code quality** — Are there architectural smells beyond what's visible from static analysis?
6. **Test coverage** — What's the actual test coverage percentage? (300 test files ≠ 90% coverage)
7. **Documentation** — Is there API documentation, admin guides, deployment docs?

---

## 6. Recommendation

### 6.1 Buy if:

- You need **AI-as-team-members** + **scheduled workflows** + **existing tool integrations** (Slack/GitHub/CRM)
- You value **zero-dependency architecture** (minimal attack surface)
- You have **$310K–470K** in development budget (the cost to build the unique parts alone)
- You can accept a **single-instance deployment** (no HA, no horizontal scaling)
- The existing 10 integrations cover your integration needs
- You have technical staff who can maintain Node.js/TypeScript

### 6.2 Build instead if:

- You need **horizontal scalability** (multiple instances, load balancing)
- You need **more than 10 integrations** (building each integration is $8K–25K per integration)
- You want a **modern SPA** (React/Vue/Angular) instead of vanilla JS
- You need **Kubernetes/infrastructure-as-code** deployment
- You have a **development team** that can justify $455K–690K in build cost
- You want **community/plugin marketplace** with 100+ integrations

### 6.3 Hybrid Approach (Recommended)

1. **Buy the platform** (the unique core: workflow engine, plugin system, harness adapters, team management)
2. **Build custom integrations** as needed (each is $8K–25K)
3. **Add infrastructure** (Kubernetes, CI/CD, backups, HA) as a separate effort

This gives you the **unique architecture** for ~$310K–470K (savings vs. $455K–690K full build) while retaining the flexibility to add what you need.

### 6.4 Final Verdict

**This is a solid, well-architected product worth buying for the right buyer.** The unique value is approximately **$310K–470K** in development cost, focused on:

- The workflow engine with AI-first step types
- The plugin system (13 hook types, dynamic loading, explicit contracts)
- The AI harness adapters (Cursor + Pi)
- The team import/export pipeline

The commodity code (standard integrations, scheduler, observability, auth) adds another **$145K–220K** in value.

**Fair purchase price: $250K–500K** (75–90% of unique development cost), depending on:
- Production readiness evidence
- Code quality
- Support/transfer agreement
- Existing customer base / deployment history

The system is **complete enough to be a product**, not just a framework. The workflow engine with AI steps, team-domain operations, and plugin architecture are genuinely novel in this combination.
