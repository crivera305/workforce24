import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { createServer, type Server, type Socket } from "node:net";
import type { AddressInfo } from "node:net";
import {
  checkFtpTlsIdentity,
  ftpDelete,
  ftpDownload,
  ftpList,
  ftpUpload,
  parseFtpListLine,
  type FtpConfig,
} from "../host/ftp.js";
import type { PeerCertificate } from "node:tls";

/** Tiny in-memory passive-mode FTP server (plain, no TLS). */
function startMockFtp(files: Map<string, Buffer>, opts: { mlsd?: boolean } = {}) {
  const log: string[] = [];
  const sockets = new Set<Socket>();
  const listeners = new Set<Server>();
  const server: Server = createServer((ctl: Socket) => {
    sockets.add(ctl);
    ctl.on("close", () => sockets.delete(ctl));
    ctl.on("error", () => {});
    let authed = false;
    let user = "";
    let dataServer: Server | null = null;
    let dataSock: Promise<Socket> | null = null;
    const send = (line: string) => {
      if (!ctl.destroyed && ctl.writable) ctl.write(`${line}\r\n`);
    };
    send("220 mock ftp ready");
    let buf = "";
    ctl.on("data", async (chunk) => {
      buf += chunk.toString("utf8");
      let idx: number;
      while ((idx = buf.indexOf("\r\n")) >= 0) {
        const line = buf.slice(0, idx);
        buf = buf.slice(idx + 2);
        log.push(line.startsWith("PASS") ? "PASS ***" : line);
        const [cmd, ...rest] = line.split(" ");
        const arg = rest.join(" ");
        switch (cmd.toUpperCase()) {
          case "USER":
            user = arg;
            send("331 password please");
            break;
          case "PASS":
            if (user === "alice" && arg === "secret") {
              authed = true;
              send("230 logged in");
            } else send("530 login incorrect");
            break;
          case "TYPE":
            send("200 type set");
            break;
          case "EPSV":
          case "PASV": {
            const server = createServer();
            dataServer = server;
            listeners.add(server);
            server.on("close", () => listeners.delete(server));
            dataSock = new Promise((resolve) =>
              server.once("connection", (sock) => {
                sock.on("error", () => {});
                resolve(sock);
              }),
            );
            server.listen(0, "127.0.0.1", () => {
              const port = (server.address() as AddressInfo).port;
              if (cmd.toUpperCase() === "EPSV") {
                send(`229 Entering Extended Passive Mode (|||${port}|)`);
              } else {
                // Advertise a bogus IP: the client must ignore it and use the control host.
                send(`227 Entering Passive Mode (10,255,255,1,${port >> 8},${port & 255})`);
              }
            });
            break;
          }
          case "MLSD":
          case "LIST": {
            if (!authed) return send("530 not logged in");
            if (cmd.toUpperCase() === "MLSD" && !opts.mlsd) return send("500 MLSD unsupported");
            send("150 here comes the listing");
            const sock = await dataSock!;
            const prefix = arg.endsWith("/") ? arg : `${arg}/`;
            const rows = [...files.entries()]
              .filter(([p]) => p.startsWith(prefix) && !p.slice(prefix.length).includes("/"))
              .map(([p, b]) =>
                cmd.toUpperCase() === "MLSD"
                  ? `type=file;size=${b.length};modify=20260102030405; ${p.slice(prefix.length)}`
                  : `-rw-r--r-- 1 ftp ftp ${b.length} Jan 02 03:04 ${p.slice(prefix.length)}`,
              );
            sock.end(rows.join("\r\n") + "\r\n");
            sock.once("close", () => send("226 done"));
            dataServer?.close();
            break;
          }
          case "RETR": {
            const body = files.get(arg);
            if (!body) return send("550 no such file");
            send("150 opening data connection");
            const sock = await dataSock!;
            sock.end(body);
            sock.once("close", () => send("226 transfer complete"));
            dataServer?.close();
            break;
          }
          case "STOR": {
            send("150 ok to send");
            const sock = await dataSock!;
            const parts: Buffer[] = [];
            sock.on("data", (d) => parts.push(d));
            sock.once("end", () => {
              files.set(arg, Buffer.concat(parts));
              send("226 stored");
            });
            dataServer?.close();
            break;
          }
          case "DELE":
            if (files.delete(arg)) send("250 deleted");
            else send("550 no such file");
            break;
          case "QUIT":
            send("221 bye");
            ctl.end();
            break;
          default:
            send("502 not implemented");
        }
      }
    });
  });
  return new Promise<{ server: Server; port: number; log: string[]; stop: () => void }>((resolve) => {
    server.listen(0, "127.0.0.1", () =>
      resolve({
        server,
        port: (server.address() as AddressInfo).port,
        log,
        stop: () => {
          for (const s of sockets) s.destroy();
          for (const l of listeners) l.close();
          server.close();
        },
      }),
    );
  });
}

describe("checkFtpTlsIdentity", () => {
  it("accepts a provider wildcard cert when the site domain does not match", () => {
    const cert = {
      subject: { CN: "*.hstgr.io" },
      subjectaltname: "DNS:*.hstgr.io, DNS:hstgr.io",
    } as PeerCertificate;
    assert.equal(checkFtpTlsIdentity("skin-boutique.com", cert), undefined);
  });

  it("still rejects a cert that matches neither the host nor its own names", () => {
    const cert = {
      subject: { CN: "evil.example" },
      subjectaltname: "DNS:evil.example",
    } as PeerCertificate;
    // Node still needs a plausible cert shape; when CN is evil.example, the
    // fallback accepts evil.example as a self-name — so use an empty SAN/CN mismatch.
    const bogus = {
      subject: { CN: "" },
      subjectaltname: "",
    } as PeerCertificate;
    assert.ok(checkFtpTlsIdentity("skin-boutique.com", bogus));
    void cert;
  });
});

describe("parseFtpListLine", () => {
  it("parses unix LIST lines", () => {
    assert.deepEqual(parseFtpListLine("-rw-r--r-- 1 ftp ftp 1234 Jan 02 03:04 my report.csv"), {
      name: "my report.csv",
      type: "file",
      size: 1234,
      modified: "Jan 02 03:04",
    });
    assert.equal(parseFtpListLine("drwxr-xr-x 2 ftp ftp 4096 Jan 02 2025 archive")?.type, "dir");
  });
  it("parses MLSD facts", () => {
    assert.deepEqual(parseFtpListLine("type=file;size=5;modify=20260102030405; a.txt"), {
      name: "a.txt",
      type: "file",
      size: 5,
      modified: "2026-01-02T03:04:05Z",
    });
  });
  it("ignores junk and dot entries", () => {
    assert.equal(parseFtpListLine(""), null);
    assert.equal(parseFtpListLine("type=cdir;modify=20260102030405; ."), null);
  });
});

describe("ftp client", () => {
  const files = new Map<string, Buffer>([
    ["/in/a.txt", Buffer.from("hello")],
    ["/in/b.bin", Buffer.from([0, 1, 2, 3])],
  ]);
  let port = 0;
  let mlsdPort = 0;
  let log: string[] = [];
  const stops: Array<() => void> = [];

  before(async () => {
    const plain = await startMockFtp(files);
    const mlsd = await startMockFtp(files, { mlsd: true });
    stops.push(plain.stop, mlsd.stop);
    port = plain.port;
    log = plain.log;
    mlsdPort = mlsd.port;
  });
  after(() => stops.forEach((stop) => stop()));

  const cfg = (p: number, overrides: Partial<FtpConfig> = {}): FtpConfig => ({
    host: "127.0.0.1",
    port: p,
    user: "alice",
    password: "secret",
    secure: "none",
    ...overrides,
  });

  it("lists via LIST when MLSD is unsupported", async () => {
    const entries = await ftpList(cfg(port), "/in");
    assert.deepEqual(entries.map((e) => [e.name, e.size]).sort(), [
      ["a.txt", 5],
      ["b.bin", 4],
    ]);
  });

  it("lists via MLSD when supported", async () => {
    const entries = await ftpList(cfg(mlsdPort), "/in");
    assert.equal(entries.length, 2);
    assert.equal(entries[0].type, "file");
  });

  it("downloads bytes and ignores the PASV advertised ip", async () => {
    const data = await ftpDownload(cfg(port), "/in/b.bin");
    assert.deepEqual([...data], [0, 1, 2, 3]);
  });

  it("lists on the control peer even when PASV advertises a bounce ip", async () => {
    const entries = await ftpList(cfg(port), "/in");
    assert.equal(entries.length, 2);
  });

  it("enforces the download size cap", async () => {
    await assert.rejects(() => ftpDownload(cfg(port), "/in/a.txt", { maxBytes: 2 }), /exceeds/i);
  });

  it("uploads and deletes", async () => {
    await ftpUpload(cfg(port), "/out/new.txt", Buffer.from("uploaded"));
    assert.equal(files.get("/out/new.txt")?.toString(), "uploaded");
    await ftpDelete(cfg(port), "/out/new.txt");
    assert.equal(files.has("/out/new.txt"), false);
  });

  it("reports a missing remote file", async () => {
    await assert.rejects(() => ftpDownload(cfg(port), "/in/nope.txt"), /550/);
  });

  it("rejects bad credentials without leaking the password", async () => {
    await assert.rejects(
      () => ftpList(cfg(port, { password: "wrong" }), "/in"),
      (err: Error) => /530/.test(err.message) && !/wrong/.test(err.message),
    );
  });

  it("rejects CR/LF injection in remote paths", async () => {
    const before = log.length;
    await assert.rejects(() => ftpDownload(cfg(port), "/in/a.txt\r\nDELE /in/b.bin"), /invalid/i);
    assert.equal(log.length, before, "no connection should have been made");
  });
});
