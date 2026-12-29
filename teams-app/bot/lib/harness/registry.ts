import {
  getProviderDefinition,
  type HarnessId,
  type HarnessSelection,
  type ModelProvider,
} from "../providers.js";
import { cursorHarnessAdapter } from "./cursor-adapter.js";
import { openCodeHarnessAdapter } from "./opencode-adapter.js";
import { piHarnessAdapter } from "./pi-adapter.js";
import type { HarnessAdapter } from "./types.js";

const adapters = new Map<HarnessId, HarnessAdapter>();

export function registerHarnessAdapter(adapter: HarnessAdapter): void {
  adapters.set(adapter.id, adapter);
}

registerHarnessAdapter(cursorHarnessAdapter);
registerHarnessAdapter(piHarnessAdapter);
registerHarnessAdapter(openCodeHarnessAdapter);

export function getHarnessAdapter(id: HarnessId): HarnessAdapter | undefined {
  return adapters.get(id);
}

/** Harness ids with a runnable adapter. */
export function listAvailableHarnessIds(): HarnessId[] {
  return [...adapters.keys()];
}

function harnessSupportsProvider(id: HarnessId, provider: ModelProvider): boolean {
  return Boolean(adapters.get(id)?.supports(provider));
}

export type HarnessResolution = {
  /** Harness implied by the provider default or explicit override. */
  requested: HarnessId;
  /** Harness that will actually run (Pi when the requested one is unavailable). */
  id: HarnessId;
  fellBack: boolean;
};

/**
 * Resolve a provider's configured harness selection to a runnable harness.
 * Pi is the default harness for every non-Cursor provider; Cursor resolves to
 * its native harness. Unknown/unsupported selections normalize to the default.
 */
export function resolveHarnessForProvider(
  provider: ModelProvider,
  selection: HarnessSelection = "default",
): HarnessResolution {
  const def = getProviderDefinition(provider);
  const requested: HarnessId = selection === "default" ? def?.defaultHarness ?? "pi" : selection;
  if (harnessSupportsProvider(requested, provider)) {
    return { requested, id: requested, fellBack: false };
  }
  if (harnessSupportsProvider("pi", provider)) {
    return { requested, id: "pi", fellBack: requested !== "pi" };
  }
  throw new Error(`No harness is available for provider "${provider}".`);
}
