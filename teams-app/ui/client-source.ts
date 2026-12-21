import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

// The browser still loads single /app.js and /styles.css URLs. Their source
// lives in ordered, focused parts under ui/client/app/ and ui/client/styles/;
// this module concatenates those parts in filename order on demand.

const clientRoot = fileURLToPath(new URL("./client/", import.meta.url));
const proactivityPromptsPath = fileURLToPath(
  new URL("../catalog/proactivity-prompts.json", import.meta.url),
);

export type ClientAssetName = "app.js" | "styles.css";

const ASSET_SOURCES: Record<ClientAssetName, { dir: string; ext: string }> = {
  "app.js": { dir: "app", ext: ".js" },
  "styles.css": { dir: "styles", ext: ".css" },
};

export type BuiltClientAsset = {
  text: string;
  version: string;
};

const cache = new Map<ClientAssetName, BuiltClientAsset>();

function buildAsset(name: ClientAssetName): BuiltClientAsset {
  const { dir, ext } = ASSET_SOURCES[name];
  const partsDir = join(clientRoot, dir);
  const files = readdirSync(partsDir)
    .filter((file) => file.endsWith(ext))
    .sort();
  if (!files.length) {
    throw new Error(`No ${ext} client source parts in ${partsDir}`);
  }
  let text = files.map((file) => readFileSync(join(partsDir, file), "utf8")).join("");
  if (name === "app.js") {
    // Proactivity prompts live once in the shared catalog and are injected
    // into the browser bundle so client and server never drift.
    const prompts = readFileSync(proactivityPromptsPath, "utf8").trim();
    text = `const MEMBER_PROACTIVITY_PROMPTS = ${prompts};\n${text}`;
  }
  const version = createHash("sha1").update(text).digest("hex").slice(0, 12);
  return { text, version };
}

export function readClientAsset(name: ClientAssetName): BuiltClientAsset {
  const built = buildAsset(name);
  const cached = cache.get(name);
  if (cached && cached.version === built.version) return cached;
  cache.set(name, built);
  return built;
}

export function readClientAppSource(): string {
  return readClientAsset("app.js").text;
}
