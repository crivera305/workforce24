import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import {
  catalogAppsRoot,
  catalogMembersRoot,
  marketplaceMembersRoot,
  catalogSkillsRoot,
  catalogWorkflowsRoot,
  projectRoot,
  teamRoot,
} from "../bot/lib/paths.js";
import { getSecretStatus } from "../bot/lib/team-settings.js";
import { loadCatalogAppPlugins } from "../bot/lib/app-registry.js";

/**
 * Test fixtures such as `zipdrop-fixture` are installed into catalog/apps
 * transiently by parallel suites; they are not first-class catalog packages.
 */
function isTestFixture(id: string): boolean {
  return id.endsWith("-fixture");
}

function listYamlDirs(root: string, marker: string): string[] {
  if (!existsSync(root)) return [];
  return readdirSync(root, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(join(root, d.name, marker)))
    .map((d) => d.name)
    .filter((id) => !isTestFixture(id));
}

function appExists(id: string): boolean {
  return existsSync(join(catalogAppsRoot, id, "app.yaml"));
}

function appExistsForTeam(teamId: string, id: string): boolean {
  return appExists(id) || existsSync(join(teamRoot, teamId, "apps", id, "app.yaml"));
}

function skillExists(id: string): boolean {
  return existsSync(join(catalogSkillsRoot, id, "skill.yaml"));
}

function yamlListBlock(raw: string, key: string): string[] {
  const block = new RegExp(`${key}:\\n((?:\\s+-\\s+.+\\n)*)`).exec(raw);
  if (!block) return [];
  return [...block[1].matchAll(/-\s+([a-z0-9._-]+)/g)].map((m) => m[1]);
}

describe("catalog integrity", () => {
  it("every member template app id resolves in catalog/apps", () => {
    const missing: string[] = [];
    for (const root of [marketplaceMembersRoot, catalogMembersRoot]) {
      for (const id of listYamlDirs(root, "member.yaml")) {
        const raw = readFileSync(join(root, id, "member.yaml"), "utf8");
        for (const appId of yamlListBlock(raw, "apps")) {
          if (!appExists(appId)) missing.push(`${id} apps → ${appId}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  it("every member template skill id resolves in catalog/skills", () => {
    const missing: string[] = [];
    for (const root of [marketplaceMembersRoot, catalogMembersRoot]) {
      for (const id of listYamlDirs(root, "member.yaml")) {
        const raw = readFileSync(join(root, id, "member.yaml"), "utf8");
        for (const skillId of yamlListBlock(raw, "skills")) {
          if (!skillExists(skillId)) missing.push(`${id} skills → ${skillId}`);
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  it("team enabled_apps ids resolve in catalog/apps", () => {
    const missing: string[] = [];
    if (!existsSync(teamRoot)) return;
    for (const id of readdirSync(teamRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)) {
      const path = join(teamRoot, id, "team.yaml");
      if (!existsSync(path)) continue;
      const raw = readFileSync(path, "utf8");
      for (const appId of yamlListBlock(raw, "enabled_apps")) {
        if (!appExistsForTeam(id, appId)) missing.push(`team ${id} enabled_apps → ${appId}`);
      }
      for (const skillId of yamlListBlock(raw, "enabled_skills")) {
        if (!skillExists(skillId)) missing.push(`team ${id} enabled_skills → ${skillId}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it("team member apps and skills resolve in the right tree", () => {
    const missing: string[] = [];
    if (!existsSync(teamRoot)) return;
    for (const teamId of readdirSync(teamRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)) {
      const membersRoot = join(teamRoot, teamId, "member");
      if (existsSync(membersRoot)) {
        for (const memberId of listYamlDirs(membersRoot, "member.yaml")) {
          const raw = readFileSync(join(membersRoot, memberId, "member.yaml"), "utf8");
          for (const appId of yamlListBlock(raw, "apps")) {
            if (!appExistsForTeam(teamId, appId)) missing.push(`team ${teamId}/${memberId} apps → ${appId}`);
          }
          for (const skillId of yamlListBlock(raw, "skills")) {
            if (!skillExists(skillId)) missing.push(`team ${teamId}/${memberId} skills → ${skillId}`);
          }
        }
      }
    }
    assert.deepEqual(missing, []);
  });

  it("keeps app-packaged workflow ids unique and owned by that app", () => {
    const shared = new Set(listYamlDirs(catalogWorkflowsRoot, "workflow.yaml"));
    const seen = new Map<string, string>();
    const bad: string[] = [];
    const coreTypes = new Set(["set_value", "workflow.exit", "team.activity_digest", "ai.run"]);
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const workflowsRoot = join(catalogAppsRoot, appId, "workflows");
      for (const workflowId of listYamlDirs(workflowsRoot, "workflow.yaml")) {
        const raw = readFileSync(join(workflowsRoot, workflowId, "workflow.yaml"), "utf8");
        const yamlId = /^id:\s*([a-z0-9]+(?:-[a-z0-9]+)*)\s*$/m.exec(raw)?.[1];
        if (yamlId !== workflowId) bad.push(`${appId}/${workflowId} id mismatch`);
        if (shared.has(workflowId)) bad.push(`${workflowId} also lives in catalog/workflows`);
        const owner = seen.get(workflowId);
        if (owner) bad.push(`${workflowId} shipped by ${owner} and ${appId}`);
        seen.set(workflowId, appId);
        for (const match of raw.matchAll(/^\s+type:\s+(\S+)\s*$/gm)) {
          const type = match[1];
          if (!coreTypes.has(type) && !type.startsWith(`${appId}.`)) {
            bad.push(`${appId}/${workflowId} step ${type}`);
          }
        }
      }
    }
    assert.deepEqual(bad, []);
  });

  it("every first-class catalog app ships a drop-in plugin package", () => {
    const missing: string[] = [];
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const root = join(catalogAppsRoot, appId);
      for (const rel of ["plugin.ts", "instructions.md", "host", "ui/routes.ts"]) {
        if (!existsSync(join(root, rel))) missing.push(`${appId} missing ${rel}`);
      }
    }
    assert.deepEqual(missing, []);
  });

  it("keeps first-class app code out of platform lib files", () => {
    const leaked: string[] = [];
    const libRoot = join(projectRoot, "bot", "lib");
    for (const file of readdirSync(libRoot).filter((name) => name.endsWith(".ts"))) {
      if (file === "app-registry.ts" || file === "app-marketplace.ts") continue;
      const raw = readFileSync(join(libRoot, file), "utf8");
      if (raw.includes("catalog/apps/")) leaked.push(`bot/lib/${file}`);
    }
    assert.deepEqual(leaked, []);
  });

  it("does not hardcode catalog app secret keys in team settings", async () => {
    const plugins = await loadCatalogAppPlugins();
    const status = getSecretStatus() as Record<string, unknown>;
    const hardcoded: string[] = [];
    const settingsSrc = readFileSync(join(projectRoot, "bot", "lib", "team-settings.ts"), "utf8");
    for (const plugin of plugins) {
      for (const key of plugin.secretKeys || []) {
        assert.equal(typeof status[key], "boolean", `${plugin.id} secret ${key}`);
        if (settingsSrc.includes(key)) hardcoded.push(key);
      }
      for (const key of plugin.publicSecretKeys || []) {
        assert.equal(typeof status[`${key}_VALUE`], "string", `${plugin.id} public ${key}`);
      }
    }
    assert.deepEqual(hardcoded, []);
  });

  it("keeps catalog app packages free of sibling app imports", () => {
    const leaked: string[] = [];
    const appIds = new Set(listYamlDirs(catalogAppsRoot, "app.yaml"));
    for (const appId of appIds) {
      const root = join(catalogAppsRoot, appId);
      const files: string[] = [];
      const walk = (dir: string) => {
        for (const entry of readdirSync(dir, { withFileTypes: true })) {
          const path = join(dir, entry.name);
          if (entry.isDirectory()) walk(path);
          else if (/\.(ts|js)$/.test(entry.name)) files.push(path);
        }
      };
      walk(root);
      for (const file of files) {
        const raw = readFileSync(file, "utf8");
        for (const match of raw.matchAll(
          /(?:from|import)\s*\(?\s*["']\.\.\/\.\.\/([a-z0-9-]+)\//g,
        )) {
          if (appIds.has(match[1]) && match[1] !== appId) leaked.push(`${file} → ${match[1]}`);
        }
        for (const match of raw.matchAll(/catalogAppsRoot,\s*["']([a-z0-9-]+)["']/g)) {
          if (appIds.has(match[1]) && match[1] !== appId) leaked.push(`${file} → ${match[1]}`);
        }
      }
    }
    assert.deepEqual(leaked, []);
  });

  it("keeps catalog apps from reading another app's secret keys", async () => {
    const plugins = await loadCatalogAppPlugins();
    const leaked: string[] = [];
    for (const owner of plugins) {
      for (const other of plugins) {
        if (other.id === owner.id) continue;
        const root = join(catalogAppsRoot, owner.id);
        const files: string[] = [];
        const walk = (dir: string) => {
          if (!existsSync(dir)) return;
          for (const entry of readdirSync(dir, { withFileTypes: true })) {
            const path = join(dir, entry.name);
            if (entry.isDirectory()) walk(path);
            else if (/\.(ts|js)$/.test(entry.name)) files.push(path);
          }
        };
        walk(root);
        for (const file of files) {
          const raw = readFileSync(file, "utf8");
          for (const key of other.secretKeys || []) {
            if (raw.includes(key)) leaked.push(`${owner.id} reads ${other.id} secret ${key}`);
          }
        }
      }
    }
    assert.deepEqual(leaked, []);
  });

  it("exposes chat member tools for every catalog app that declares tools", async () => {
    const plugins = await loadCatalogAppPlugins();
    const missing: string[] = [];
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const raw = readFileSync(join(catalogAppsRoot, appId, "app.yaml"), "utf8");
      if (!yamlListBlock(raw, "tools").length) continue;
      const plugin = plugins.find((item) => item.id === appId);
      if (!plugin?.buildMemberTools) missing.push(appId);
    }
    assert.deepEqual(missing, []);
  });

  it("tells chat members to invoke assigned tools directly", () => {
    const raw = readFileSync(join(projectRoot, "bot", "lib", "member-prompt.ts"), "utf8");
    assert.match(raw, /INVOKE the matching tool directly/);
    assert.doesNotMatch(raw, /twilio_list_phone_numbers/);
    assert.doesNotMatch(raw, /placing an outbound Twilio call/);
    assert.doesNotMatch(raw, /searching HubSpot tickets/);
  });

  it("keeps catalog app tools inside the package and out of bot/tools", () => {
    const leaked: string[] = [];
    const botToolsDir = join(projectRoot, "bot", "tools");
    const botToolNames = new Set(
      readdirSync(botToolsDir)
        .filter((name) => name.endsWith(".ts"))
        .map((name) => name.replace(/\.ts$/, "")),
    );
    for (const file of readdirSync(botToolsDir).filter((name) => name.endsWith(".ts"))) {
      const raw = readFileSync(join(botToolsDir, file), "utf8");
      if (raw.includes("catalog/apps/") || raw.startsWith("/** Generated from catalog/apps/")) {
        leaked.push(`bot/tools/${file}`);
      }
    }
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const toolsDir = join(catalogAppsRoot, appId, "tools");
      if (!existsSync(toolsDir)) continue;
      for (const file of readdirSync(toolsDir).filter((name) => name.endsWith(".ts"))) {
        const toolName = file.replace(/\.ts$/, "");
        if (botToolNames.has(toolName)) leaked.push(`${appId}/${file} copied to bot/tools/${toolName}.ts`);
        const raw = readFileSync(join(toolsDir, file), "utf8");
        if (raw.startsWith("/** Generated from catalog/apps/")) {
          leaked.push(`${appId}/${file} is a stub`);
        }
      }
    }
    assert.deepEqual(leaked, []);
  });

  it("every catalog app has a version", () => {
    const missing: string[] = [];
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const raw = readFileSync(join(catalogAppsRoot, appId, "app.yaml"), "utf8");
      if (!/^version:\s*\S+/m.test(raw)) missing.push(appId);
    }
    assert.deepEqual(missing, []);
  });

  it("every catalog app tool and procedure is prefixed with its app id", () => {
    const bad: string[] = [];
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const raw = readFileSync(join(catalogAppsRoot, appId, "app.yaml"), "utf8");
      for (const tool of yamlListBlock(raw, "tools")) {
        if (!tool.startsWith(`${appId}.`)) bad.push(`${appId} tool → ${tool}`);
      }
      for (const proc of yamlListBlock(raw, "procedures")) {
        if (!proc.startsWith(`${appId}.`)) bad.push(`${appId} procedure → ${proc}`);
      }
    }
    assert.deepEqual(bad, []);
  });

  it("names tools as <app>.<resource> and procedures as <app>.<resource>.<verb>", () => {
    const bad: string[] = [];
    const slug = "[a-z0-9]+(?:-[a-z0-9]+)*";
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const raw = readFileSync(join(catalogAppsRoot, appId, "app.yaml"), "utf8");
      const toolRe = new RegExp(`^${appId}\\.${slug}$`);
      const procedureRe = new RegExp(`^${appId}\\.${slug}\\.${slug}$`);
      for (const tool of yamlListBlock(raw, "tools")) {
        if (!toolRe.test(tool)) bad.push(`${appId} tool → ${tool}`);
      }
      for (const proc of yamlListBlock(raw, "procedures")) {
        if (!procedureRe.test(proc)) bad.push(`${appId} procedure → ${proc}`);
      }
    }
    assert.deepEqual(bad, []);
  });

  it("every member assigned-app procedure matches its prefixed catalog procedure", () => {
    const bad: string[] = [];
    if (!existsSync(teamRoot)) return;
    const catalogProcedures = new Map<string, Set<string>>();
    for (const appId of listYamlDirs(catalogAppsRoot, "app.yaml")) {
      const raw = readFileSync(join(catalogAppsRoot, appId, "app.yaml"), "utf8");
      catalogProcedures.set(appId, new Set(yamlListBlock(raw, "procedures")));
    }
    for (const teamId of readdirSync(teamRoot, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)) {
      const membersRoot = join(teamRoot, teamId, "member");
      if (existsSync(membersRoot)) {
        for (const memberId of listYamlDirs(membersRoot, "member.yaml")) {
          const assignedDir = join(membersRoot, memberId, "assigned-apps");
          if (!existsSync(assignedDir)) continue;
          for (const file of readdirSync(assignedDir).filter((f) => f.endsWith(".yaml"))) {
            const appId = file.replace(/\.yaml$/, "");
            const allowed = catalogProcedures.get(appId);
            if (!allowed) continue;
            const raw = readFileSync(join(assignedDir, file), "utf8");
            for (const proc of yamlListBlock(raw, "procedures")) {
              if (!proc.startsWith(`${appId}.`) || !allowed.has(proc)) {
                bad.push(`team ${teamId}/${memberId}/${file} → ${proc}`);
              }
            }
          }
        }
      }
    }
    assert.deepEqual(bad, []);
  });
});
