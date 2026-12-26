import { readJsonSafe } from "./safe-json.js";
import { readTeam, resolveSecret } from "./team-settings.js";
import type { LocalBackend, MemberDef } from "./types.js";

export type { LocalBackend };

export const SPLASH_DEFAULT_BASE_URL = "http://127.0.0.1:8000/v1";

/** Splash-only packages (Inco / LM Studio Bionic + Splash runtime). */
export const KNOWN_SPLASH_MODEL_IDS = [
  "mlx-community/Qwen3.6-35B-A3B-4bit",
  "incoai/Qwen3.6-35B-A3B-Splash",
  "incoai/Qwen3.8-27B-Splash",
] as const;

export function isSplashModelId(modelId: string): boolean {
  const id = modelId.trim().toLowerCase();
  if (!id) return false;
  if (id.includes("splash")) return true;
  if (id.startsWith("incoai/")) return true;
  if (id === "mlx-community/qwen3.6-35b-a3b-4bit") return true;
  return KNOWN_SPLASH_MODEL_IDS.some((known) => known.toLowerCase() === id);
}

export function resolveLocalBackend(
  member: Pick<MemberDef, "model" | "local_backend">,
): LocalBackend {
  if (member.local_backend === "splash" || member.local_backend === "lmstudio") {
    return member.local_backend;
  }
  return isSplashModelId(member.model) ? "splash" : "lmstudio";
}

export function rewriteLoopbackForDocker(url: string): string {
  if (process.env.TEAMS_DOCKER_REWRITE_LOCALHOST !== "1") return url;
  return url.replace(
    /^(https?:\/\/)(127\.0\.0\.1|localhost)(?=[:/]|$)/i,
    "$1host.docker.internal",
  );
}

export function getLocalBaseUrlForBackend(backend: LocalBackend): string {
  const settings = readTeam().settings;
  if (backend === "splash") {
    const fromSettings = settings?.local?.splash?.base_url?.trim();
    if (fromSettings) return rewriteLoopbackForDocker(fromSettings.replace(/\/$/, ""));
    const fromEnv = process.env.LOCAL_SPLASH_BASE_URL?.trim();
    if (fromEnv) return rewriteLoopbackForDocker(fromEnv.replace(/\/$/, ""));
    return rewriteLoopbackForDocker(SPLASH_DEFAULT_BASE_URL);
  }
  return rewriteLoopbackForDocker(
    (
      settings?.local?.base_url?.trim() ||
      process.env.LOCAL_BASE_URL?.trim() ||
      "http://127.0.0.1:11434/v1"
    ).replace(/\/$/, ""),
  );
}

/** Shared Qwen3.6-35B-A3B packaging aliases across Splash / LM Studio / HF mirrors. */
const QWEN36_35B_A3B_ALIASES = [
  "mlx-community/Qwen3.6-35B-A3B-4bit",
  "mlx-community/qwen3.6-35b-a3b",
  "qwen/qwen3.6-35b-a3b",
  "unsloth/qwen3.6-35b-a3b",
  "incoai/Qwen3.6-35B-A3B-Splash",
] as const;

const SPLASH_PRIMARY_FALLBACKS: Record<string, string[]> = {
  "incoai/qwen3.6-35b-a3b-splash": [
    "mlx-community/Qwen3.6-35B-A3B-4bit",
    "qwen/qwen3.6-35b-a3b",
    "mlx-community/qwen3.6-35b-a3b",
    "unsloth/qwen3.6-35b-a3b",
  ],
  // Configure often pins the Splash catalog id; LM Studio usually lists the non-4bit twin.
  "mlx-community/qwen3.6-35b-a3b-4bit": [
    "mlx-community/qwen3.6-35b-a3b",
    "qwen/qwen3.6-35b-a3b",
    "unsloth/qwen3.6-35b-a3b",
    "incoai/Qwen3.6-35B-A3B-Splash",
  ],
};

export function splashFallbackModelIds(modelId: string): string[] {
  const key = modelId.trim().toLowerCase();
  const mapped = SPLASH_PRIMARY_FALLBACKS[key];
  if (mapped?.length) return mapped;
  if (QWEN36_35B_A3B_ALIASES.some((id) => id.toLowerCase() === key)) {
    return QWEN36_35B_A3B_ALIASES.filter((id) => id.toLowerCase() !== key);
  }
  return [];
}

/** Strip common quantization / packaging suffixes for fuzzy local matching. */
function stripLocalModelVariantSuffix(modelId: string): string {
  return modelId.replace(/[-_](?:\d+bit|q\d+(?:_[a-z0-9]+)*)$/i, "");
}

export function pickLoadedModelId(
  requested: string,
  loaded: string[],
  loadedNow?: string[] | null,
): string | null {
  const available = [...loaded];
  if (loadedNow?.length) {
    for (const id of loadedNow) {
      if (id && !available.some((existing) => existing.toLowerCase() === id.toLowerCase())) {
        available.push(id);
      }
    }
  }
  const want = requested.trim().toLowerCase();
  if (!want) return null;
  const matches: string[] = [];
  const addMatch = (id: string | undefined) => {
    if (id && !matches.includes(id)) matches.push(id);
  };
  addMatch(available.find((id) => id.toLowerCase() === want));
  for (const alias of splashFallbackModelIds(requested)) {
    addMatch(available.find((id) => id.toLowerCase() === alias.toLowerCase()));
  }
  // …-4bit (Splash catalog) ↔ base id that LM Studio often exposes.
  const withoutQuant = stripLocalModelVariantSuffix(want);
  if (withoutQuant && withoutQuant !== want) {
    addMatch(available.find((id) => id.toLowerCase() === withoutQuant));
  }
  const with4bit = `${want}-4bit`;
  addMatch(available.find((id) => id.toLowerCase() === with4bit));
  if (!matches.length) return null;
  if (loadedNow?.length) {
    const running = new Set(loadedNow.map((id) => id.toLowerCase()));
    // Prefer an alias the server already has in memory. Asking LM Studio to
    // load an unloaded catalog alias can fail when other models are resident.
    const active = matches.find((id) => running.has(id.toLowerCase()));
    if (active) return active;
  }
  return matches[0] ?? null;
}

function localAuthHeaders(): Record<string, string> {
  const apiKey = resolveSecret("LOCAL_API_KEY");
  return apiKey ? { authorization: `Bearer ${apiKey}` } : {};
}

async function listModelIdsAt(baseUrl: string): Promise<string[] | null> {
  try {
    const res = await fetch(`${baseUrl.replace(/\/$/, "")}/models`, {
      headers: localAuthHeaders(),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = await readJsonSafe<{
      data?: Array<{ id?: string; name?: string }>;
      models?: Array<{ id?: string; name?: string }>;
    }>(res, "local model list");
    const raw = Array.isArray(data.data) ? data.data : Array.isArray(data.models) ? data.models : [];
    return raw.map((m) => String(m.id || m.name || "").trim()).filter(Boolean);
  } catch {
    return null;
  }
}

/** LM Studio exposes residency state (loaded vs downloaded-only) on its v0 API. */
async function listLoadedModelIdsAt(baseUrl: string): Promise<string[] | null> {
  const trimmed = baseUrl.replace(/\/$/, "");
  const root = trimmed.endsWith("/v1") ? trimmed.slice(0, -3) : trimmed;
  try {
    const res = await fetch(`${root}/api/v0/models`, {
      headers: localAuthHeaders(),
      signal: AbortSignal.timeout(2500),
    });
    if (!res.ok) return null;
    const data = await readJsonSafe<{
      data?: Array<{ id?: string; state?: string }>;
    }>(res, "local loaded model list");
    if (!Array.isArray(data.data)) return null;
    return data.data
      .filter((m) => String(m.state || "").toLowerCase() === "loaded")
      .map((m) => String(m.id || "").trim())
      .filter(Boolean);
  } catch {
    return null;
  }
}

export type LocalChatTarget = {
  baseUrl: string;
  model: string;
  backend: LocalBackend;
};

/** Pick a reachable OpenAI-compatible server that can actually serve this member's model. */
export async function resolveLocalChatTarget(
  member: Pick<MemberDef, "model" | "local_backend">,
): Promise<LocalChatTarget> {
  const requested = String(member.model || "").trim();
  if (!requested) throw new Error("model cannot be empty");

  const splashUrl = getLocalBaseUrlForBackend("splash");
  const primaryUrl = getLocalBaseUrlForBackend("lmstudio");
  const preferred = resolveLocalBackend(member);
  const order: Array<{ backend: LocalBackend; url: string }> =
    preferred === "splash"
      ? [
          { backend: "splash", url: splashUrl },
          { backend: "lmstudio", url: primaryUrl },
        ]
      : [
          { backend: "lmstudio", url: primaryUrl },
          { backend: "splash", url: splashUrl },
        ];
  const unique: Array<{ backend: LocalBackend; url: string }> = [];
  const seen = new Set<string>();
  for (const item of order) {
    if (seen.has(item.url)) continue;
    seen.add(item.url);
    unique.push(item);
  }

  const probes = await Promise.all(
    unique.map(async (item) => {
      const [ids, loadedIds] = await Promise.all([
        listModelIdsAt(item.url),
        listLoadedModelIdsAt(item.url),
      ]);
      return { ...item, ids, loadedIds };
    }),
  );

  for (const probe of probes) {
    if (!probe.ids) continue;
    const loaded = pickLoadedModelId(requested, probe.ids, probe.loadedIds);
    if (loaded) {
      return { baseUrl: probe.url, model: loaded, backend: probe.backend };
    }
  }

  const splash = probes.find((p) => p.backend === "splash");
  if (preferred === "splash" && splash && splash.ids === null) {
    throw new Error(
      `Splash is not running at ${splashUrl}. Start it with: splash serve --model ${requested}  — or pick a model currently loaded in LM Studio.`,
    );
  }
  const loadedPreview = probes
    .flatMap((p) => (p.loadedIds?.length ? p.loadedIds : p.ids || []))
    .filter(Boolean)
    .slice(0, 8);
  const loadedHint = loadedPreview.length
    ? ` Loaded now: ${loadedPreview.join(", ")}${probes.some((p) => (p.ids || []).length > 8) ? "…" : ""}.`
    : "";
  throw new Error(
    `Local model "${requested}" is not loaded at ${unique.map((u) => u.url).join(" or ")}. Load it on that server (or pick a loaded model in member settings), then try again.${loadedHint}`,
  );
}

