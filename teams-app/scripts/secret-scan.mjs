#!/usr/bin/env node
/**
 * Lightweight repository secret scanner used by the local/CI change gate.
 *
 * Scans tracked files (or all files if git metadata is unavailable) for
 * high-confidence credential shapes. Test fixtures, dependency lockfiles, and
 * obvious placeholders are ignored. Exits non-zero when any finding is found.
 */
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

const RULES = [
  { name: "aws-access-key", re: /\bAKIA[0-9A-Z]{16}\b/ },
  { name: "github-token", re: /\bgh[pousr]_[A-Za-z0-9]{30,}\b/ },
  { name: "github-fine-grained-token", re: /\bgithub_pat_[A-Za-z0-9_]{30,}\b/ },
  { name: "slack-token", re: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/ },
  { name: "openai-anthropic-key", re: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{24,}\b/ },
  { name: "stripe-live-key", re: /\bsk_live_[A-Za-z0-9]{20,}\b/ },
  { name: "google-api-key", re: /\bAIza[0-9A-Za-z_-]{35}\b/ },
  { name: "private-key-block", re: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  {
    name: "hardcoded-secrets-key",
    re: /TEAMS_SECRETS_KEY\s*[:=]\s*["']?([A-Za-z0-9+/=_-]{32,})/,
  },
  {
    name: "hardcoded-ui-password",
    re: /TEAMS_UI_PASSWORD\s*[:=]\s*["']([^"'\s]{8,})["']/,
  },
];

const SKIP_DIRS = new Set([
  ".git",
  "node_modules",
  "dist",
  "build",
  "coverage",
  ".next",
  ".turbo",
]);

const SKIP_FILES = new Set([
  "package-lock.json",
  "yarn.lock",
  "pnpm-lock.yaml",
  ".env.example",
]);

const PLACEHOLDER_RE =
  /(example|placeholder|changeme|change-me|dummy|fake|test-|testing|unit-test|your[-_]|<|>|\.\.\.|xxxx|0000|redacted|sample|mock|fixture)/i;

function isSkippedPath(relPath) {
  const normalized = relPath.split(sep).join("/");
  const parts = normalized.split("/");
  if (parts.some((part) => SKIP_DIRS.has(part))) return true;
  if (SKIP_FILES.has(parts[parts.length - 1])) return true;
  if (/(^|\/)(test|tests|__tests__)\//.test(normalized)) return true;
  if (/\.(test|spec)\.[cm]?[jt]sx?$/.test(normalized)) return true;
  if (normalized.startsWith("compliance/")) return true;
  if (normalized.startsWith("docs/")) return true;
  return false;
}

function listFilesFromGit(root) {
  try {
    const out = execFileSync("git", ["ls-files", "-z"], { cwd: root, encoding: "utf8" });
    return out.split("\0").filter(Boolean);
  } catch {
    return null;
  }
}

function walk(root, dir = root, acc = []) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.isSymbolicLink()) continue;
    if (entry.isDirectory()) {
      if (SKIP_DIRS.has(entry.name)) continue;
      walk(root, join(dir, entry.name), acc);
      continue;
    }
    if (entry.isFile()) acc.push(relative(root, join(dir, entry.name)));
  }
  return acc;
}

function findRoot() {
  const cwd = process.cwd();
  try {
    return execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd,
      encoding: "utf8",
    }).trim();
  } catch {
    return cwd;
  }
}

const root = findRoot();
const files = listFilesFromGit(root) ?? walk(root);
const findings = [];

for (const relPath of files) {
  if (!relPath || isSkippedPath(relPath)) continue;
  const full = join(root, relPath);
  if (!existsSync(full) || !statSync(full).isFile()) continue;
  let buf;
  try {
    buf = readFileSync(full);
  } catch {
    continue;
  }
  if (buf.includes(0)) continue;
  const text = buf.toString("utf8");
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    for (const rule of RULES) {
      const match = rule.re.exec(line);
      if (!match) continue;
      if (PLACEHOLDER_RE.test(match[0])) continue;
      // Line-level placeholder allowance for documentation-style examples.
      if (PLACEHOLDER_RE.test(line) && !/TEAMS_SECRETS_KEY|TEAMS_UI_PASSWORD/.test(line)) {
        continue;
      }
      findings.push({
        rule: rule.name,
        file: relPath.split(sep).join("/"),
        line: i + 1,
        preview: line.trim().slice(0, 120).replace(match[0], "[REDACTED]"),
      });
    }
  }
}

if (findings.length > 0) {
  console.error(`Secret scan failed: ${findings.length} potential secret(s) found.`);
  for (const finding of findings) {
    console.error(`- ${finding.file}:${finding.line} (${finding.rule}): ${finding.preview}`);
  }
  process.exit(1);
}
console.log(`Secret scan passed (${files.length} tracked files checked, 0 findings).`);
