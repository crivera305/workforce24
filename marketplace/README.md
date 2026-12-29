# Marketplace

Installable templates for Teams. This directory is the local stand-in for a
future remote marketplace webservice, and it is the single source of truth for
shipped packages. Installed copies under `teams-app/catalog/` are generated from
these templates: uninstalling removes a catalog copy while the template remains
available here. Team-specific edits belong in the team configuration root
(`${TEAMS_TEAM_ROOT:-~/.local/state/teams-app-config}/<teamId>/`) overrides,
not in an installed catalog copy.

Run the drift check after changing a template or an installed package:

```bash
cd teams-app
npm run marketplace:check   # compares installed catalog copies with templates
npm run marketplace:sync    # republishes templates into installed catalog copies
```

`npm test` also runs the drift check, so a changed template or installed copy
cannot land out of sync.

People browse Marketplace sets — Apps, Members, and Workflows. Packages
install with one click, then can be disabled or deleted, like WordPress
plugins. Installed packages land in the Teams catalog: apps in
`catalog/apps/`, members in `catalog/members/`, and workflows in
`catalog/workflows/`. Each team keeps its own installed and enabled set.
Member packages are installed into the catalog and are not offered as zip
downloads. If Marketplace is unavailable, already installed catalog packages
stay available. Secrets stay on the team.

## Layout

```text
marketplace/
  apps/
    <app-id>/              # unpacked app package (preferred)
    <app-id>.zip
  members/
    <member-id>/           # member.yaml, instructions.md, permissions.yaml
    <member-id>.zip
  workflows/
    <workflow-id>/         # workflow.yaml
    <workflow-id>.zip
```

## Local webservice

The Teams UI serves this directory at:

- `GET /marketplace/v1`
- `GET /marketplace/v1/apps`
- `GET /marketplace/v1/apps/<id>`
- `GET /marketplace/v1/apps/<id>/zip`
- `GET /marketplace/v1/members`
- `GET /marketplace/v1/members/<id>`
- `GET /marketplace/v1/members/<id>/zip`
- `GET /marketplace/v1/workflows`
- `GET /marketplace/v1/workflows/<id>`
- `GET /marketplace/v1/workflows/<id>/zip`

Each app package needs `app.yaml` (with `version`), `instructions.md`, and
`plugin.ts`. Each member needs `member.yaml` and `instructions.md`. Each
workflow needs `workflow.yaml`.

Workflow template display names follow `<App>: <Action>` using a real app display
name, for example `HubSpot: Create Ticket` or `GitHub: Vulnerability Check`.
App-packaged workflows use their own app's display name; shared multi-app
workflows use the primary app's display name. Quote names containing a colon in
YAML. See
[`../teams-app/docs/adding-skills-apps-workflows.md`](../teams-app/docs/adding-skills-apps-workflows.md).
