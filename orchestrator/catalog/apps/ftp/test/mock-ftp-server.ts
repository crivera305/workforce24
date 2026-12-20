/**
 * Local FTP server for manual testing of the FTP app.
 *
 *   node --import tsx catalog/apps/ftp/test/mock-ftp-server.ts [--port 2121] [--root /tmp/ftp-root]
 *
 * User/password come from FTP_TEST_USER / FTP_TEST_PASSWORD (default uploader/secret).
 * Point Team Settings → FTP at 127.0.0.1:2121 with encryption "none".
 */
import { createServer, type Server, type Socket } from "node:net";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join, resolve, sep } from "node:path";
import type { AddressInfo } from "node:net";

function arg(name: string, fallback: string): string {
  const idx = process.argv.indexOf(`--${name}`);
  return idx >= 0 && process.argv[idx + 1] ? process.argv[idx + 1] : fallback;
}

const PORT = Number(arg("port", "2121"));
const ROOT = resolve(arg("root", join(process.env.TMPDIR ?? "/tmp", "ftp-root")));
const USER = process.env.FTP_TEST_USER ?? "uploader";
const PASSWORD = process.env.FTP_TEST_PASSWORD ?? "secret";

mkdirSync(join(ROOT, "incoming"), { recursive: true });
mkdirSync(join(ROOT, "outgoing"), { recursive: true });
const seed = join(ROOT, "incoming", "welcome.txt");
if (!existsSync(seed)) writeFileSync(seed, "hello from the mock ftp server\n");

/** Map a client path onto the fake root; refuse anything that escapes it. */
function local(path: string): string | null {
  const full = resolve(ROOT, `.${path.startsWith("/") ? path : `/${path}`}`);
  return full === ROOT || full.startsWith(ROOT + sep) ? full : null;
}

function listing(path: string, kind: "MLSD" | "LIST"): string[] {
  const dir = local(path);
  if (!dir || !existsSync(dir) || !statSync(dir).isDirectory()) return [];
  return readdirSync(dir, { withFileTypes: true }).map((entry) => {
    const st = statSync(join(dir, entry.name));
    if (kind === "MLSD") {
      const type = entry.isDirectory() ? "dir" : "file";
      const modify = st.mtime.toISOString().replace(/[-:T]/g, "").slice(0, 14);
      return `type=${type};size=${st.size};modify=${modify}; ${entry.name}`;
    }
    const perm = entry.isDirectory() ? "drwxr-xr-x" : "-rw-r--r--";
    const when = st.mtime.toDateString().slice(4);
    return `${perm} 1 ftp ftp ${st.size} ${when} ${entry.name}`;
  });
}

const server: Server = createServer((ctl: Socket) => {
  let user = "";
  let authed = false;
  let pending: Server | null = null;
  let dataReady: Promise<Socket> | null = null;
  const send = (line: string) => {
    if (!ctl.destroyed && ctl.writable) ctl.write(`${line}\r\n`);
  };
  ctl.on("error", () => {});
  send("220 mock FTP server ready");

  let buf = "";
  ctl.on("data", async (chunk) => {
    buf += chunk.toString("utf8");
    let idx: number;
    while ((idx = buf.indexOf("\r\n")) >= 0) {
      const line = buf.slice(0, idx);
      buf = buf.slice(idx + 2);
      const verb = line.split(" ")[0].toUpperCase();
      const argText = line.slice(line.indexOf(" ") + 1);
      console.log(`[ftp] ${verb} ${verb === "PASS" ? "***" : argText}`);
      switch (verb) {
        case "USER":
          user = argText;
          send("331 password required");
          break;
        case "PASS":
          authed = user === USER && argText === PASSWORD;
          send(authed ? "230 logged in" : "530 login incorrect");
          break;
        case "SYST":
          send("215 UNIX Type: L8");
          break;
        case "PWD":
          send('257 "/" is the current directory');
          break;
        case "TYPE":
        case "OPTS":
          send("200 ok");
          break;
        case "FEAT":
          send("211-Features:\r\n MLSD\r\n211 End");
          break;
        case "PASV": {
          pending = createServer();
          dataReady = new Promise((res) => pending!.once("connection", res));
          pending.listen(0, "127.0.0.1", () => {
            const p = (pending!.address() as AddressInfo).port;
            send(`227 Entering Passive Mode (127,0,0,1,${p >> 8},${p & 255})`);
          });
          break;
        }
        case "MLSD":
        case "LIST": {
          if (!authed) {
            send("530 not logged in");
            break;
          }
          send("150 opening data connection");
          const sock = await dataReady!;
          const rows = listing(argText || "/", verb);
          sock.end(rows.length ? `${rows.join("\r\n")}\r\n` : "");
          sock.once("close", () => send("226 transfer complete"));
          pending?.close();
          break;
        }
        case "RETR": {
          const full = local(argText);
          if (!full || !existsSync(full) || !statSync(full).isFile()) {
            send("550 no such file");
            break;
          }
          send("150 opening data connection");
          const sock = await dataReady!;
          sock.end(readFileSync(full));
          sock.once("close", () => send("226 transfer complete"));
          pending?.close();
          break;
        }
        case "STOR": {
          const full = local(argText);
          if (!full) {
            send("550 permission denied");
            break;
          }
          if (!existsSync(resolve(full, ".."))) {
            send("550 No such directory");
            break;
          }
          send("150 ok to send");
          const sock = await dataReady!;
          const parts: Buffer[] = [];
          sock.on("data", (d: Buffer) => parts.push(d));
          sock.once("end", () => {
            try {
              writeFileSync(full, Buffer.concat(parts));
              send("226 transfer complete");
            } catch {
              send("451 local error writing file");
            }
          });
          pending?.close();
          break;
        }
        case "DELE": {
          const full = local(argText);
          if (!full || !existsSync(full)) send("550 no such file");
          else {
            rmSync(full, { force: true });
            send("250 deleted");
          }
          break;
        }
        case "QUIT":
          send("221 bye");
          ctl.end();
          break;
        default:
          send("502 command not implemented");
      }
    }
  });
});

server.listen(PORT, "127.0.0.1", () => {
  console.log(`mock FTP listening on ftp://127.0.0.1:${PORT}`);
  console.log(`  root: ${ROOT}`);
  console.log(`  user: ${USER} / password: ${PASSWORD === "secret" ? "secret" : "(from env)"}`);
});
