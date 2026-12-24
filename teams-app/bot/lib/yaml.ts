import { mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { dump, load } from "js-yaml";
import { readEncryptedTextFile, writeEncryptedTextFile } from "./data-crypto.js";

export function readYamlFile<T>(path: string): T {
  const raw = readFileSync(path, "utf8");
  return load(raw) as T;
}

export function writeYamlFile(path: string, value: unknown): void {
  mkdirSync(dirname(path), { recursive: true });
  const body = dump(value, { lineWidth: 100, noRefs: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, path);
}

export function writeTextFile(path: string, body: string): void {
  mkdirSync(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.tmp`;
  writeFileSync(tmp, body, "utf8");
  renameSync(tmp, path);
}

/**
 * Runtime state YAML (executions, events, tasks) is customer data at rest and
 * is always written as an encrypted envelope. Reads transparently accept
 * legacy plaintext YAML until the startup migration encrypts it in place.
 */
export function readStateYamlFile<T>(path: string): T {
  return load(readEncryptedTextFile(path)) as T;
}

export function writeStateYamlFile(path: string, value: unknown): void {
  const body = dump(value, { lineWidth: 100, noRefs: true });
  writeEncryptedTextFile(path, body);
}
