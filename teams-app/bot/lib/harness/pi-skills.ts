import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { resolveSkillDir } from "../team/catalog.js";

export type PiSkillInput = {
  id: string;
  name?: string;
  description?: string;
};

export type PreparedPiSkills = {
  paths: string[];
  cleanup: () => void;
};

const MAX_NAME_LENGTH = 64;
const MAX_DESCRIPTION_LENGTH = 1024;

function normalizeSkillName(raw: string): string {
  const normalized = String(raw || "")
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_NAME_LENGTH)
    .replace(/-+$/g, "");
  return normalized || "skill";
}

function normalizeDescription(raw: string, fallback: string): string {
  const value = String(raw || "").replace(/\s+/g, " ").trim() || fallback.trim() || "Assigned skill";
  return value.length > MAX_DESCRIPTION_LENGTH
    ? `${value.slice(0, MAX_DESCRIPTION_LENGTH - 1)}…`
    : value;
}

/**
 * Translate assigned Teams skills into Pi skill directories.
 *
 * Skills that already ship a `SKILL.md` are passed straight to Pi. Skills
 * authored only with `instructions.md` get a temporary wrapper directory with
 * a generated `SKILL.md` and symlinks to their sibling files so relative
 * references keep working.
 */
export function preparePiSkillPaths(
  skills: PiSkillInput[],
  options?: { tempRoot?: string },
): PreparedPiSkills {
  const paths: string[] = [];
  let tempRoot = options?.tempRoot || null;
  const ownsTempRoot = !options?.tempRoot;
  const seen = new Set<string>();

  const ensureTempRoot = (): string => {
    if (!tempRoot) {
      tempRoot = mkdtempSync(join(tmpdir(), "teams-pi-skills-"));
    }
    return tempRoot;
  };

  for (const skill of skills || []) {
    const id = String(skill?.id || "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const resolved = resolveSkillDir(id);
    if (!resolved) continue;

    const sourceDir = resolved.dir;
    const skillMd = join(sourceDir, "SKILL.md");
    if (existsSync(skillMd)) {
      paths.push(sourceDir);
      continue;
    }

    const instructionsPath = join(sourceDir, "instructions.md");
    if (!existsSync(instructionsPath)) continue;
    const body = readFileSync(instructionsPath, "utf8");
    if (!body.trim()) continue;

    const root = ensureTempRoot();
    const wrapperName = normalizeSkillName(skill.id || skill.name || id);
    const wrapperDir = join(root, wrapperName);
    const description = normalizeDescription(skill.description || "", body.slice(0, 500));
    const frontmatter = [
      "---",
      `name: ${JSON.stringify(wrapperName)}`,
      `description: ${JSON.stringify(description)}`,
      "---",
      "",
      body.trim(),
      "",
    ].join("\n");

    mkdirSync(wrapperDir, { recursive: true });
    writeFileSync(join(wrapperDir, "SKILL.md"), frontmatter, "utf8");
    for (const entry of readdirSync(sourceDir)) {
      if (entry === "SKILL.md") continue;
      try {
        symlinkSync(join(sourceDir, entry), join(wrapperDir, entry));
      } catch {
        // Relative references are best-effort; the SKILL.md itself still loads.
      }
    }
    paths.push(wrapperDir);
  }

  const cleanup = () => {
    if (!ownsTempRoot || !tempRoot) return;
    try {
      rmSync(tempRoot, { recursive: true, force: true });
    } catch {
      // ignore
    }
  };

  return { paths, cleanup };
}
