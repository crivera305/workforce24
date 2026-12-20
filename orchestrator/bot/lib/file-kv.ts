import { runtimeKvGet, runtimeKvPut } from "./runtime-db.js";
import type { KvStore } from "./runtime.js";

/**
 * Durable SQLite-backed KV store, one database per team (`runtime/team/<id>/runtime.db`).
 * Automatically imports any legacy `kv.json` entries on first open.
 * The active team is resolved on every call from the current team context, so
 * one KV instance serves all teams.
 */
export function createFileKv(): KvStore {
  return {
    async get(key: string) {
      return runtimeKvGet(key);
    },
    async put(key: string, value: unknown) {
      runtimeKvPut(key, value);
    },
  };
}
