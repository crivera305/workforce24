---
name: teams
description: >-
  Builds and maintains the Teams platform. Pointer to the canonical
  skill docs under teams-app/bot/skills/teams/.
disable-model-invocation: true
---

# Teams

This file is only a pointer. The canonical skill docs live with the served
Teams app:

- [`teams-app/bot/skills/teams/SKILL.md`](../../../teams-app/bot/skills/teams/SKILL.md)
- [`teams-app/bot/skills/teams/reference-layout.md`](../../../teams-app/bot/skills/teams/reference-layout.md)
- [`teams-app/bot/skills/teams/reference-overview.md`](../../../teams-app/bot/skills/teams/reference-overview.md)

Read those before changing `teams-app/`. Do not rely on this file for
architecture or schemas.

Current terminology is `team` / `member` (`team/<id>/`,
`runtime/team/<id>/`), not `org` / `employee`.
