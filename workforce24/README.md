# Workforce24 — main site

The top-level website for **Workforce24** (`https://workforce24.dev`). It has two pages:

- **Homepage (`/` → `index.html`)** — introduces Workforce24 as the operating system
  that agents and teams run on: hero, product showcase, platform capabilities, how it
  works, security, install command, and FAQ. It links out to the two product sites:
  - **Workforce24 Agents** — cloud-hosted, separate AI agents with their own chats, apps,
    automations, and a shared Brain. → <https://agents.workforce24.dev>
  - **Workforce24 Teams** — Agents as a coordinated team with Team Chat, multi-step
    workflows, execution trails, controls, and cloud-hosted or local hosting.
    → <https://teams.workforce24.dev>
- **Chooser (`/choose` → `choose.html`)** — the product chooser: a three-question quiz,
  product cards, side-by-side comparison table, upgrade path, and product FAQ.

The site is static HTML/CSS/ES modules with no build step and no npm dependencies.

## Run it

No install is needed — there are no dependencies. From `workforce24/`:

```bash
yarn start             # http://workforce.localhost (direct: :4100)
yarn test              # node --test test/*.test.mjs
```

The site runs locally as <http://workforce.localhost> — no port, no IP
address, no `/etc/hosts` edit. Browsers resolve `*.localhost` to loopback per
RFC 6761, and the local Apache proxy (`vh-webserver`) on port 80 forwards
`workforce.localhost` to the host-mapped site on `127.0.0.1:4100`, the same
way it serves `agents.localhost` and `teams.localhost`. The server itself
listens on both `127.0.0.1:4100` and `[::1]:4100`, so
<http://workforce.localhost:4100> works directly too (and is what `yarn start`
prints). The chooser is at <http://workforce.localhost/choose>. Set
`WORKFORCE24_PUBLIC_HOST` to override the hostname printed at startup.

Cross-product links resolve from the request host (`site-links.mjs`): local
`*.localhost` requests link to `http://agents.localhost` and
`http://teams.localhost`, while deployed requests link to
`https://agents.workforce24.dev` and `https://teams.workforce24.dev`. Override
with `AGENTS_PUBLIC_URL`, `TEAMS_CLOUD_URL`, or `WORKFORCE24_SITE_URL` when
needed, or force a mode with `WORKFORCE24_ENV=local|production`.

Or with Docker:

```bash
make docker-up         # http://workforce.localhost (direct: :4100)
make docker-down
make docker-test
```

## Layout

| Path | Purpose |
| --- | --- |
| `index.html` | Homepage: hero, integrations strip, Agents vs Teams showcase, platform features, how it works, security, find-your-fit section, install CTA, FAQ, footer |
| `choose.html` | Product chooser page: quiz, product cards, comparison table, upgrade path, FAQ |
| `styles.css` | All styles — brand tokens for the fixed light public theme, responsive layout, homepage sections, chooser UI |
| `chooser.js` | Pure chooser data + `recommend(answers)` logic shared by the browser and tests |
| `app.js` | Chooser UI wiring, copy-install button, mobile menu, sticky header |
| `test/chooser.test.mjs` | Unit tests for the recommendation rules and product links |
| `test/server.test.mjs` | Server tests: routes, security headers, content types, path traversal, install endpoints |
| `server.mjs` | Zero-dependency static server (security headers, strict path checks, `/choose` route, install endpoints) |
| `install.sh` | Bundled copy of the root Teams installer, served at `/install.sh` |
| `robots.txt`, `sitemap.xml` | Crawler hints for both pages |
| `fonts/` | Local brand fonts (Instrument Serif, Inter, JetBrains Mono) from `marketing/fonts` |
| `Dockerfile`, `docker-compose.yml`, `Makefile` | Local container run for parity with the other apps |

## Install endpoints

The homepage, chooser FAQ, and footer show the installer command for the active origin
(`curl -fsSL https://workforce24.dev/install.sh | sh` when deployed, or
`curl -fsSL http://workforce.localhost/install.sh | sh` locally), so the server also
exposes the Teams installer on the same origin:

- `GET /install.sh` — serves `install.sh` with `WORKFORCE24_SOURCE_URL` pointing at
  `<origin>/install/source.tar.gz`, matching `teams-app/ui/install-routes.ts`.
- `GET /install/source.tar.gz` — streams a snapshot of the checkout (`teams-app/`,
  `marketplace/`, `compliance/`, `install.sh`) without `node_modules`, `.env.local`,
  `.DS_Store`, `runtime/`, or `logs/`.

The source tree is resolved from `WORKFORCE24_SOURCE_ROOT`, then the parent directory
of `workforce24/`, then `workforce24/` itself (requires `teams-app/docker-compose.yml`).
`docker-compose.yml` mounts the sibling checkout read-only at `/source` for this.
Without a source tree the archive returns `503` and `/install.sh` keeps the placeholder
so the installer tells the user to set `WORKFORCE24_REPO_URL`.

`workforce24/install.sh` is a copy of the repo-root `install.sh` so the Docker image can
ship it. Run `make sync-install` after editing the root installer; `test/server.test.mjs`
fails if the two drift apart.

## How the chooser works

Three questions, one point per answer to the matching product. With an odd number of
questions the strict majority wins:

1. How do you picture the AI doing the work? — separate agents vs. agents handing work to each other
2. What does the work look like? — recurring single-agent tasks vs. multi-step workflows
3. What do you need around it? — quick cloud start vs. audit trails, controls, or local hosting

2 or 3 answers for a product recommends that product. The result explains the pick,
repeats the visitor's answers, links to the recommended product, and reminds them that
Agents → Teams upgrades in place. Edit `QUESTIONS`, `PRODUCTS`, or `SUMMARIES` in
`chooser.js`; tests in `test/chooser.test.mjs` cover the rules.

## Editing links and copy

Product URLs live in several places by design so the pages work without JavaScript:

- `chooser.js` → `PRODUCTS` (used by the chooser result buttons)
- `index.html` → header Products menu, product cards, install CTA, mobile menu, footer, FAQ
- `choose.html` → header Products menu, product cards, mobile menu, footer, FAQ
- Header/nav links between `/` and `/choose`

Keep them in sync. For production, deploy `workforce24/` behind TLS at
`https://workforce24.dev`, serving `/` → `index.html`, `/choose` → `choose.html`, and
`/choose.html` as the file itself. `server.mjs` resolves product links, the install
command, `og:url`, and `og:image` from the request host (local `*.localhost` versus
deployed `*.workforce24.dev`), so no rebuild is needed between environments. Route
`/install.sh` and `/install/source.tar.gz` to `server.mjs` (or to the Teams app's install
routes, which behave the same). The site can also be hosted on any static host or CDN
that can map `/choose` to `choose.html`, as long as those two install routes are handled
somewhere.

## Content guardrails

Copied from `marketing/README.md` — keep the main site consistent with the products:

- No invented testimonials, logos, user counts, press mentions, or pricing tiers.
- Say **AI optional / zero model calls** for app-only workflows — it is a core differentiator.
- Say **compliance control package / SOC 2 control program**, never "SOC 2 certified".
- Agents is **cloud-hosted only**; Teams is **cloud-hosted or run locally**.
- Upgrading from Agents to Teams happens **in place** on the same account.
- Terminology: **team** and **member** for the Teams domain; **agent** for Agents.

## Theme

Public marketing pages are fixed light — there is no light/dark toggle and no
system-preference boot script. All colors are CSS custom properties in
`styles.css` with `color-scheme: light`. Light/dark mode lives only inside the
product apps (Agents and Teams).
