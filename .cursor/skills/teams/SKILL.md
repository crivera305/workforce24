---
name: teams
description: >-
  Builds and maintains the Teams platform. Pointer to the canonical
  skill docs under orchestrator/bot/skills/teams/.
disable-model-invocation: true
---

# Teams

This file is only a pointer. The canonical skill docs live with the served
orchestrator agent:

- [`orchestrator/bot/skills/teams/SKILL.md`](../../../orchestrator/bot/skills/teams/SKILL.md)
- [`orchestrator/bot/skills/teams/reference-layout.md`](../../../orchestrator/bot/skills/teams/reference-layout.md)
- [`orchestrator/bot/skills/teams/reference-overview.md`](../../../orchestrator/bot/skills/teams/reference-overview.md)

Read those before changing `orchestrator/`. Do not rely on this file for
architecture or schemas.

Current terminology is `team` / `member` (`team/<id>/`,
`runtime/team/<id>/`), not `org` / `employee`.
