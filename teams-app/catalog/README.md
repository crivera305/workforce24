# Catalog

Shared definitions every team can use. Teams do not copy these on use;
they resolve by id (team override under `team/<id>/` first, then here).

| Path | Contents |
| --- | --- |
| `apps/<id>/` | Installed product integrations (`app.yaml` with `version`, `instructions.md`, `host/`, `ui/`, `test/`, optional `workflows/`) |
| repo-root `marketplace/` | Source-of-truth templates for installable apps, members, and workflows served by `/marketplace/v1`; installed copies here must match while present (`npm run marketplace:check`, `npm run marketplace:sync`) |
| `members/<id>/` | Installed member packages (`member.yaml`, `instructions.md`) |
| `skills/<id>/` | Procedural / SkillMD packs |
| `workflows/<id>/` | Installed workflows (`workflow.yaml`); app-specific ones live in `apps/<id>/workflows/` |
| `defaults.yaml` | Optional default member template / default skills |

**How to add skills, apps, and workflows:**  
[`docs/adding-skills-apps-workflows.md`](../docs/adding-skills-apps-workflows.md)

**Schemas:**  
[`bot/skills/teams/reference-layout.md`](../bot/skills/teams/reference-layout.md)

Workflow display names follow `<App>: <Action>` using a real app display name
(for example `HubSpot: Create Ticket`), or `Team: <Action>` when the workflow
uses only core steps. Validated by `bot/lib/workflow-naming.ts`.
