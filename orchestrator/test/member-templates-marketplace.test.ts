import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import { listCatalogMemberTemplates } from "../bot/lib/catalog.js";
import { listMemberTemplates } from "../bot/lib/team.js";
import { catalogMembersRoot, marketplaceMembersRoot, projectRoot, withTeam } from "../bot/lib/paths.js";
import { listInstalledMembers, setInstalledMembers } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const FIXTURE_ID = "zipdrop-installed-member";
const TEAM_ID = createMaterializedTempTeam("member-templates");

function cleanupFixture(): void {
  rmSync(join(catalogMembersRoot, FIXTURE_ID), { recursive: true, force: true });
}

function installFixtureOnCurrentTeam(): void {
  mkdirSync(join(catalogMembersRoot, FIXTURE_ID), { recursive: true });
  writeFileSync(
    join(catalogMembersRoot, FIXTURE_ID, "member.yaml"),
    `id: ${FIXTURE_ID}\nname: Zipdrop Installed Member\ndescription: Installed member fixture.\n`,
  );
  writeFileSync(join(catalogMembersRoot, FIXTURE_ID, "instructions.md"), "# Zipdrop Installed Member\n");
  const installed = new Set(listInstalledMembers());
  installed.add(FIXTURE_ID);
  setInstalledMembers([...installed]);
}

after(() => {
  cleanupFixture();
  removeTempTeam(TEAM_ID);
});

describe("installed member packages", { concurrency: 1 }, () => {
  it("keeps installed member packages in catalog/members", () => {
    assert.equal(catalogMembersRoot.endsWith(join("catalog", "members")), true);
  });

  it("lists member templates from catalog/members after install", () => {
    cleanupFixture();
    try {
      withTeam(TEAM_ID, () => {
        installFixtureOnCurrentTeam();
        const catalog = listCatalogMemberTemplates();
        const wizard = listMemberTemplates();
        assert.equal(catalog.some((member) => member.id === FIXTURE_ID), true);
        assert.equal(wizard.some((member) => member.id === FIXTURE_ID), true);
      });
      assert.equal(existsSync(join(marketplaceMembersRoot, "software-engineer", "member.yaml")), true);
    } finally {
      cleanupFixture();
    }
  });

  it("keeps installed catalog members when marketplace is unavailable", () => {
    cleanupFixture();
    try {
      withTeam(TEAM_ID, () => installFixtureOnCurrentTeam());
      const output = execFileSync(
        process.execPath,
        [
          "--import",
          "tsx",
          "--input-type=module",
          "-e",
          "import { listCatalogMemberTemplates } from './bot/lib/catalog.js'; import { listMemberTemplates } from './bot/lib/team.js'; console.log(JSON.stringify({ catalog: listCatalogMemberTemplates(), wizard: listMemberTemplates() }));",
        ],
        {
          cwd: projectRoot,
          encoding: "utf8",
          env: {
            ...process.env,
            WORKFORCE_MARKETPLACE_ROOT: join(projectRoot, ".missing-marketplace"),
            WORKFORCE_TEAM_ID: TEAM_ID,
          },
        },
      );
      const payload = JSON.parse(output.trim().split("\n").at(-1) || "{}") as {
        catalog: Array<{ id: string }>;
        wizard: Array<{ id: string }>;
      };
      assert.equal(payload.catalog.some((member) => member.id === FIXTURE_ID), true);
      assert.equal(payload.wizard.some((member) => member.id === FIXTURE_ID), true);
      assert.equal(existsSync(join(marketplaceMembersRoot, "software-engineer", "member.yaml")), true);
    } finally {
      cleanupFixture();
    }
  });
});
