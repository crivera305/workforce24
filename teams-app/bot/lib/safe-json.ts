/** Shared helpers for paths that intentionally fall back to empty data on failure. */

export function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

/**
 * Read a fetch Response body as JSON, falling back to `{}` when the body is
 * empty or malformed. The parse failure is logged instead of silently
 * discarded so upstream HTML error pages and truncated responses stay
 * diagnosable from server logs.
 */
export async function readJsonSafe<T = Record<string, unknown>>(
  res: Response,
  label: string,
): Promise<T> {
  try {
    return (await res.json()) as T;
  } catch (err) {
    console.warn(
      `[${label}] response body was not valid JSON (HTTP ${res.status}); using empty object: ${errorMessage(err)}`,
    );
    return {} as T;
  }
}
