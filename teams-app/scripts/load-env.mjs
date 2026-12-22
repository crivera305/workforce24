// Load teams-app/.env.local when it exists, without Node's missing-file notice.
// Docker supplies the same values through compose `env_file`, so the file is
// intentionally absent inside the container.
import { existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = join(dirname(fileURLToPath(import.meta.url)), "..");
const envPath = join(projectRoot, ".env.local");

if (existsSync(envPath)) {
  process.loadEnvFile(envPath);
}
