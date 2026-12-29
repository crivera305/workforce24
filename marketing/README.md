# Workforce24 marketing kit

Everything needed to advertise Workforce24 Teams: rendered launch graphics, channel-ready copy, and a small renderer that regenerates every image from one source of truth.

The visual system mirrors `teams-app/ui/public/landing/` (Instrument Serif + Inter + JetBrains Mono, off-white and forest-green palette, window mockups) so ads feel like the landing page.

> **Before publishing:** replace the placeholder domain `workforce24.dev` (set once in `config.json`, used by every graphic and copy file) with your live HTTPS domain, and fill `[NAME]` placeholders in email/HN/Product Hunt copy. The landing's Open Graph tags currently use root-relative `/landing/og-image.png`; social scrapers prefer an absolute URL once the domain is live (add `og:url` and switch `og:image`/`twitter:image` to `https://<domain>/landing/og-image.png`).

## Asset catalog

All PNGs live in `graphics/out/` and are rendered at exact platform dimensions. Run `node marketing/graphics/render.mjs --audit` anytime to re-check layout, clipping, overlap, and font loading in headless Chrome.

| File | Size | Use it for | Copy / pairing |
| --- | --- | --- | --- |
| `og-image.png` | 1200×630 | Link previews (X, LinkedIn, Slack, iMessage, HN, PH). Also copied to `teams-app/ui/public/landing/og-image.png` and wired into `landing.html` | Landing meta tags |
| `x-card-1600x900.png` | 1600×900 | X / Twitter launch post and ads; wide previews | `copy/x-twitter.md` |
| `linkedin-square-1080x1080.png` | 1080×1080 | LinkedIn launch post, Instagram feed, Facebook feed | `copy/linkedin.md` |
| `story-1080x1920.png` | 1080×1920 | Instagram / Facebook / LinkedIn stories (content kept inside 240px top / 260px bottom safe zones) | `copy/x-twitter.md` (short variant) |
| `banner-1500x500.png` | 1500×500 | X header; crop for LinkedIn banner (keep the right side in frame) | profile header |
| `carousel-1-members.png` | 1080×1080 | Carousel slide 1 — "Roles, not chatbots." | `copy/linkedin.md`, X thread 2/8 |
| `carousel-2-workflows.png` | 1080×1080 | Slide 2 — "Workflows that finish the job." | X thread 3/8, ads |
| `carousel-3-trail.png` | 1080×1080 | Slide 3 — "Every run leaves a trail." | X thread 5/8 |
| `carousel-4-ai-optional.png` | 1080×1080 | Slide 4 — "Deterministic first. AI where it helps." | X thread 4/8 |
| `carousel-5-local-first.png` | 1080×1080 | Slide 5 — "Your stack. Your data. Your files." | X thread 7/8 |
| `carousel-6-cta.png` | 1080×1080 | Slide 6 / final CTA — "One line to a running team." | X thread 8/8, launch post |
| `logo-tile-512.png` | 512×512 | Product Hunt thumbnail, avatars, press/social profiles (transparent corners) | profile images |

Copy lives in `copy/`:

| File | Contents |
| --- | --- |
| `messaging.md` | One-liners, boilerplate, tagline bank, proof points, voice rules, CTA bank, UTM links |
| `x-twitter.md` | Launch post, 8-post thread, 5 standalone posts, bio, reply prompts |
| `linkedin.md` | Long + short launch posts, 4 follow-up posts, comment strategy |
| `product-hunt.md` | Listing, gallery order + captions, maker comment, launch-day checklist |
| `hacker-news.md` | Show HN title/body, anticipated Q&A, Reddit variants |
| `ads.md` | Google Search headlines/descriptions with char counts, LinkedIn/X/Meta ads, testing notes |
| `email.md` | Launch email, short version, follow-up sequence, compliance rules |

Battle card research lives in `battle-cards/`:

| File | Contents |
| --- | --- |
| `workforce24-agents-vs-sintra.md` | Internal battle-card build draft for **Workforce24: Agents** vs Sintra AI, including Sintra's own fit/non-fit checklist |
| `workforce24-teams-vs-crewai.md` | Internal battle-card build draft for **Workforce24 Teams** vs CrewAI (MIT open-source framework + CrewAI AMP), with public pricing/limits, honest fit/non-fit, and verification open items |

Public comparison page: `/vs/sintra` (source `teams-app/ui/public/landing/vs-sintra.html`) — public-safe **Workforce24 Teams** comparison vs Sintra AI, linked from the Teams landing footer. It is separate from the Workforce24: Agents battle card.

Public framework landing page: `/framework` (source `teams-app/ui/public/landing/framework.html`, styles `framework.css`) — the **Multiplayer AI Teams Framework** landing page for **Workforce24 Teams** and for teams comparing against CrewAI: people and AI members sharing one team, members and workflows as readable YAML, "own it / run it" story, `#vs-crewai` fair side-by-side (CrewAI statements dated 2026-12-28), and FAQ. Linked from the Teams landing footer; the overview landing remains at `/` / `/landing`.

## Regenerating graphics

Requirements: Node 22+ and Google Chrome (or set `CHROME_PATH`). No npm dependencies.

```bash
# Render every asset and refresh the landing page OG image
node marketing/graphics/render.mjs

# Render one asset (id substring match)
node marketing/graphics/render.mjs --only og-image

# Verify layout in headless Chrome (overflow, clipping, overlaps, fonts)
node marketing/graphics/render.mjs --audit

# Debug layout boxes + headline line counts
DEBUG_AUDIT=1 node marketing/graphics/render.mjs --audit
```

How it is organized:

- `config.json` — `domain` (used for install command, footer, CTA), product name. Edit once, re-render.
- `graphics/src/base.css` — brand tokens and shared components copied from the landing theme (`--page-*` → `--*`).
- `graphics/render.mjs` — HTML templates for every asset, a tiny local HTTP server, the Chrome screenshot/audit runner, and the copy of `og-image.png` into `teams-app/ui/public/landing/`.
- `fonts/` — local OFL woff2 files (Instrument Serif 400 + italic, Inter variable, JetBrains Mono variable) so renders are deterministic offline.

To add a new size (e.g., a 1080×1350 Meta feed card), add an entry to the `assets` array in `render.mjs` reusing the existing HTML helpers (`brand`, `windowChrome`, `step`, `page`, etc.), then run render + audit.

## Brand quick reference

| Token | Light | Dark |
| --- | --- | --- |
| Background | `#fcfcfc` | `#141714` |
| Ink / strong ink | `#101010` / `#050505` | `#eef0ec` / `#ffffff` |
| Muted | `#6e7770` | `#9aa39a` |
| Line | `#e9ebe6` | `#2a3129` |
| Surface / surface-2 | `#ffffff` / `#f4f6f2` | `#1a1f1a` / `#222922` |
| Accent | `#3f6148` | `#9fd0a8` |
| Accent soft | `#e8f1e9` | `#223328` |
| Success / bg | `#2a6a4a` / `#e7f4ec` | `#8ed3a6` / `#1f3428` |
| Coral | `#bb633b` | `#e39a78` |

- **Display:** Instrument Serif, 400; italic green emphasis on one word per headline.
- **Body/UI:** Inter, 400–600.
- **Labels, code, pills:** JetBrains Mono, 400–600, uppercase letterspaced eyebrows.
- **Logo mark:** rounded square, stylized "A", accent dot (matches `teams-app/ui/public/landing/favicon.svg` and the landing header).
- **Tone:** see `copy/messaging.md` — plain, specific, no hype, no fake social proof.

## Landing page changes made

`teams-app/ui/public/landing.html` now includes:

- `og:image`, `og:image:width` (1200), `og:image:height` (630), `og:image:alt`, `og:site_name`
- `twitter:card` (`summary_large_image`), `twitter:title`, `twitter:description`, `twitter:image`
- The image itself at `teams-app/ui/public/landing/og-image.png` (served at `/landing/og-image.png`)

To verify after changes:

```bash
# from repo root with the Docker stack running
docker exec teams-app npm test        # full platform suite
curl -sI http://localhost:3924/landing/og-image.png   # expect 200 image/png
curl -s http://localhost:3924/landing | grep -E 'og:image|twitter:card'
```

Then open `http://teams.localhost:3924/landing` (or `/` when signed out) in a browser and confirm the page loads without console errors; run the rendered URL through a share-preview debugger after deploying to the real domain.

## Before you publish — checklist

- [ ] Replace `workforce24.dev` in `marketing/config.json` and in copy files with your live domain; re-render.
- [ ] Test `curl -fsSL https://<domain>/install.sh | sh` on a clean Docker Desktop machine; the install command appears in OG, X, story, CTA, and banner-adjacent copy.
- [ ] Replace `[NAME]` in email / HN / Product Hunt copy and confirm current traction statements (copy says "no paying users yet" per `YC_APPLICATION_DRAFT.md`; update if that changes).
- [ ] Re-check any claims changed by product updates (integration count, member templates, workflow starters, test count).
- [ ] Confirm license/open-source wording before answering "is it open source?" publicly.
- [ ] Run the audit (`node marketing/graphics/render.mjs --audit`) and verify no issues.
- [ ] Verify the landing page in a browser at mobile and desktop widths, signed out, and check `/landing/og-image.png` returns 200.
- [ ] Add absolute `og:image` / `og:url` and validate with a card preview tool after deploying to HTTPS.
- [ ] Never use real credentials, internal hostnames (e.g. `teams.localhost`), or screenshots of live state in public assets — these graphics use only synthetic example data.

## Content guardrails

- Do not add testimonials, customer logos, user counts, "trusted by", press mentions, or revenue claims until they are real.
- Say "AI optional" and "zero model calls for app-only workflows" — it is a core differentiator.
- Say "SOC 2 control program / policy suite", never "SOC 2 certified".
- The product is self-hosted and installs locally with Docker Desktop; don't imply a hosted SaaS or a one-click cloud deploy.
- Workforce24 Agents has one published simple plan — $48.50/mo monthly, $23.60/mo billed quarterly ($70.80 every 3 months), $15.60/mo billed annually ($187.20/year); 250 credits/mo; all 32 AI employees; top-ups from $19. Teams pricing is not finalized; do not quote Teams tiers or "free forever" in ads.
