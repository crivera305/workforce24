import assert from "node:assert/strict";
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, describe, it } from "node:test";
import {
  disableMarketplaceMember,
  installMarketplaceMember,
  listMarketplaceCatalogMembers,
  uninstallMarketplaceMember,
} from "../bot/lib/marketplace-catalog.js";
import { catalogMembersRoot, marketplaceMembersRoot, withTeam } from "../bot/lib/paths.js";
import { listInstalledMembers, setInstalledMembers } from "../bot/lib/team-settings.js";
import { createMaterializedTempTeam, removeTempTeam } from "./temp-team.js";

const MEMBER_ID = "zipdrop-team-member-fixture";
const TEAM_A = createMaterializedTempTeam("scope-a");
const TEAM_B = createMaterializedTempTeam("scope-b");

function cleanupFixture(): void {
  rmSync(join(catalogMembersRoot, MEMBER_ID), { recursive: true, force: true });
  rmSync(join(marketplaceMembersRoot, MEMBER_ID), { recursive: true, force: true });
  for (const teamId of [TEAM_A, TEAM_B]) {
    withTeam(teamId, () => {
      setInstalledMembers(listInstalledMembers().filter((id) => id !== MEMBER_ID));
    });
  }
}

function writeMarketplaceMember(): void {
  mkdirSync(join(marketplaceMembersRoot, MEMBER_ID), { recursive: true });
  writeFileSync(
    join(marketplaceMembersRoot, MEMBER_ID, "member.yaml"),
    `id: ${MEMBER_ID}\nname: Zipdrop Team Member\ndescription: Per-team marketplace fixture.\n`,
  );
  writeFileSync(join(marketplaceMembersRoot, MEMBER_ID, "instructions.md"), "# Zipdrop Team Member\n");
}

after(() => {
  cleanupFixture();
  removeTempTeam(TEAM_A);
  removeTempTeam(TEAM_B);
});

describe("marketplace team scope", { concurrency: 1 }, () => {
  it("installs a member for one team without installing it for another team", () => {
    cleanupFixture();
    writeMarketplaceMember();
    try {
      withTeam(TEAM_A, () => installMarketplaceMember(MEMBER_ID));
      const teamA = withTeam(TEAM_A, () => listMarketplaceCatalogMembers().find((member) => member.id === MEMBER_ID));
      const teamB = withTeam(TEAM_B, () => listMarketplaceCatalogMembers().find((member) => member.id === MEMBER_ID));
      assert.equal(teamA?.installed, true);
      assert.equal(teamB?.installed, false);
      assert.equal(existsSync(join(catalogMembersRoot, MEMBER_ID, "member.yaml")), true);
    } finally {
      cleanupFixture();
    }
  });

  it("disables a member for one team without disabling it for another team", () => {
    cleanupFixture();
    writeMarketplaceMember();
    try {
      withTeam(TEAM_A, () => installMarketplaceMember(MEMBER_ID));
      withTeam(TEAM_B, () => installMarketplaceMember(MEMBER_ID));
      withTeam(TEAM_B, () => disableMarketplaceMember(MEMBER_ID));
      const teamA = withTeam(TEAM_A, () => listMarketplaceCatalogMembers().find((member) => member.id === MEMBER_ID));
      const teamB = withTeam(TEAM_B, () => listMarketplaceCatalogMembers().find((member) => member.id === MEMBER_ID));
      assert.equal(teamA?.installed, true);
      assert.equal(teamA?.enabled, true);
      assert.equal(teamB?.installed, true);
      assert.equal(teamB?.enabled, false);
    } finally {
      cleanupFixture();
    }
  });

  it("deletes a member for one team and leaves the other team installed", () => {
    cleanupFixture();
    writeMarketplaceMember();
    try {
      withTeam(TEAM_A, () => installMarketplaceMember(MEMBER_ID));
      withTeam(TEAM_B, () => installMarketplaceMember(MEMBER_ID));
      withTeam(TEAM_B, () => uninstallMarketplaceMember(MEMBER_ID));
      const teamA = withTeam(TEAM_A, () => listMarketplaceCatalogMembers().find((member) => member.id === MEMBER_ID));
      const teamB = withTeam(TEAM_B, () => listMarketplaceCatalogMembers().find((member) => member.id === MEMBER_ID));
      assert.equal(teamA?.installed, true);
      assert.equal(teamB?.installed, false);
      assert.equal(existsSync(join(catalogMembersRoot, MEMBER_ID, "member.yaml")), true);
    } finally {
      cleanupFixture();
    }
  });
});
