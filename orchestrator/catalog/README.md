# Catalog

Shared definitions every team can use. Teams do not copy these on use;
they resolve by id (team override under `team/<id>/` first, then here).

| Path | Contents |
| --- | --- |
| `apps/<id>/` | Installed product integrations (`app.yaml` with `version`, `instructions.md`, `host/`, `ui/`, `test/`, optional `workflows/`) |
| repo-root `marketplace/` | Installable apps, members, and workflows served by `/marketplace/v1` |
| `members/<id>/` | Installed member packages (`member.yaml`, `instructions.md`) |
| `skills/<id>/` | Procedural / SkillMD packs |
| `workflows/<id>/` | Installed workflows (`workflow.yaml`); app-specific ones live in `apps/<id>/workflows/` |
| `defaults.yaml` | Optional default member template / default skills |

**How to add skills, apps, and workflows:**  
[`docs/adding-skills-apps-workflows.md`](../docs/adding-skills-apps-workflows.md)

**Schemas:**  
[`bot/skills/ai-workforce/reference-layout.md`](../bot/skills/ai-workforce/reference-layout.md)
