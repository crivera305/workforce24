import { once } from "node:events";
import net from "node:net";
import tls from "node:tls";

/**
 * Minimal FTP / FTPS client (RFC 959 + RFC 4217) built on node:net and
 * node:tls so the orchestrator needs no extra dependency.
 *
 * - Passive mode only. The IP in a PASV reply is ignored; data connections
 *   reuse the control socket's peer address (prevents FTP bounce / SSRF via
 *   PASV, and avoids re-resolving the hostname for each transfer).
 * - Outbound sockets disable Node's autoSelectFamily: Happy Eyeballs can hang
 *   for ~75s on some hosts when opening PASV data ports by hostname.
 * - TLS certificates are verified (trusted chain). Hostname matching also
 *   accepts a name from the certificate itself so shared hosts (e.g. Hostinger
 *   `*.hstgr.io` while clients use the site domain) still work.
 * - Every command argument is checked for CR/LF/NUL before connecting.
 */

export type FtpSecure = "none" | "explicit" | "implicit";

export type FtpConfig = {
  host: string;
  port: number;
  user: string;
  password: string;
  secure: FtpSecure;
};

export type FtpEntry = {
  name: string;
  type: "file" | "dir" | "other";
  size: number | null;
  modified: string | null;
};

const IO_TIMEOUT_MS = Number(process.env.FTP_TIMEOUT_MS) || 30_000;
const CONNECT_TIMEOUT_MS = Number(process.env.FTP_CONNECT_TIMEOUT_MS) || 10_000;
export const FTP_DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
const LIST_MAX_BYTES = 5 * 1024 * 1024;

type Reply = { code: number; text: string };

/** TCP connect with an explicit deadline (socket.setTimeout only arms after connect). */
function connectTcp(
  opts: net.TcpNetConnectOpts,
  timeoutMs = CONNECT_TIMEOUT_MS,
): Promise<net.Socket> {
  const socket = net.connect({ ...opts, autoSelectFamily: false });
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new Error(`FTP connect timed out after ${timeoutMs}ms.`));
    }, timeoutMs);
    const fail = (err: Error) => {
      clearTimeout(timer);
      reject(err);
    };
    socket.once("connect", () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once("error", fail);
  });
}

function assertSafeArg(label: string, value: string): string {
  if (!value || /[\r\n\0]/.test(value)) {
    throw new Error(`Invalid ${label}: must be non-empty and contain no line breaks.`);
  }
  return value;
}

/** Reads FTP replies (including multi-line) from a socket. */
class Control {
  private lines: string[] = [];
  private partial = "";
  private wake: (() => void) | null = null;
  private failure: Error | null = null;
  private closed = false;
  socket!: net.Socket;

  constructor(socket: net.Socket) {
    this.attach(socket);
  }

  attach(socket: net.Socket): void {
    this.socket = socket;
    socket.setTimeout(IO_TIMEOUT_MS, () => socket.destroy(new Error("FTP connection timed out.")));
    socket.on("data", (chunk: Buffer) => {
      this.partial += chunk.toString("utf8");
      const parts = this.partial.split("\n");
      this.partial = parts.pop() ?? "";
      for (const p of parts) this.lines.push(p.replace(/\r$/, ""));
      this.notify();
    });
    socket.on("error", (err) => {
      this.failure = err;
      this.notify();
    });
    socket.on("close", () => {
      this.closed = true;
      this.notify();
    });
  }

  private notify(): void {
    const w = this.wake;
    this.wake = null;
    w?.();
  }

  private async nextLine(): Promise<string> {
    for (;;) {
      const line = this.lines.shift();
      if (line !== undefined) return line;
      if (this.failure) throw this.failure;
      if (this.closed) throw new Error("FTP connection closed unexpectedly.");
      await new Promise<void>((resolve) => {
        this.wake = resolve;
      });
    }
  }

  async reply(): Promise<Reply> {
    const first = await this.nextLine();
    const m = first.match(/^(\d{3})([ -])(.*)$/);
    if (!m) throw new Error(`Unexpected FTP reply: ${first.slice(0, 120)}`);
    const code = Number(m[1]);
    const text = [m[3]];
    if (m[2] === "-") {
      for (;;) {
        const line = await this.nextLine();
        const end = line.match(/^(\d{3}) (.*)$/);
        if (end && Number(end[1]) === code) {
          text.push(end[2]);
          break;
        }
        text.push(line);
      }
    }
    return { code, text: text.join("\n") };
  }

  async command(line: string): Promise<Reply> {
    this.socket.write(`${line}\r\n`);
    return this.reply();
  }
}

function fail(what: string, reply: Reply): Error {
  return new Error(`FTP ${what} failed: ${reply.code} ${reply.text.split("\n")[0]}`.trim());
}

function expect(what: string, reply: Reply, ok: (code: number) => boolean): Reply {
  if (!ok(reply.code)) throw fail(what, reply);
  return reply;
}

/** Collect DNS names from a peer certificate (CN + SAN). */
function certDnsNames(cert: tls.PeerCertificate): string[] {
  const names: string[] = [];
  const cn = cert.subject?.CN;
  if (typeof cn === "string" && cn) names.push(cn);
  const san = cert.subjectaltname;
  if (typeof san === "string") {
    for (const part of san.split(",")) {
      const m = part.trim().match(/^DNS:(.+)$/i);
      if (m) names.push(m[1]);
    }
  }
  return names;
}

/**
 * Verify identity for FTP TLS. Prefer the configured host; if that fails
 * (common on shared hosting), accept when the cert is valid for one of its
 * own DNS names. The CA chain is still enforced via rejectUnauthorized.
 */
export function checkFtpTlsIdentity(
  hostname: string,
  cert: tls.PeerCertificate,
): Error | undefined {
  if (!hostname || net.isIP(hostname)) return undefined;
  const primary = tls.checkServerIdentity(hostname, cert);
  if (!primary) return undefined;
  for (const name of certDnsNames(cert)) {
    if (name.startsWith("*.")) {
      const trial = `ftp.${name.slice(2)}`;
      if (!tls.checkServerIdentity(trial, cert)) return undefined;
    } else if (!tls.checkServerIdentity(name, cert)) {
      return undefined;
    }
  }
  return primary;
}

// tls.connect forwards unknown options to net.connect, which accepts autoSelectFamily
// even though the TLS type declaration omits it.
type FtpTlsOptions = tls.ConnectionOptions & { autoSelectFamily?: boolean };

function tlsSocketOptions(host: string, extra: FtpTlsOptions = {}): FtpTlsOptions {
  const servername = net.isIP(host) ? undefined : host;
  return {
    ...extra,
    servername,
    rejectUnauthorized: true,
    checkServerIdentity: (hostname, cert) =>
      checkFtpTlsIdentity(hostname || host, cert),
  };
}

async function tlsUpgrade(
  socket: net.Socket,
  host: string,
  session?: Buffer,
): Promise<tls.TLSSocket> {
  socket.removeAllListeners("data");
  const secured = tls.connect(tlsSocketOptions(host, { socket, session }));
  await once(secured, "secureConnect");
  return secured;
}

class Client {
  private control!: Control;
  private tlsControl: tls.TLSSocket | null = null;
  /** Peer address of the control connection; data sockets must use this, not PASV IP. */
  private peerHost = "";
  private peerFamily: 4 | 6 = 4;

  constructor(private readonly cfg: FtpConfig) {}

  async connect(): Promise<void> {
    const { host, port, secure, user, password } = this.cfg;
    let raw: net.Socket | tls.TLSSocket;
    if (secure === "implicit") {
      raw = tls.connect(
        tlsSocketOptions(host, { host, port, autoSelectFamily: false }),
      );
      await once(raw, "secureConnect");
      this.tlsControl = raw as tls.TLSSocket;
    } else {
      raw = await connectTcp({ host, port });
    }
    this.peerHost = raw.remoteAddress || host;
    this.peerFamily = raw.remoteFamily === "IPv6" ? 6 : 4;
    this.control = new Control(raw);
    expect("connect", await this.control.reply(), (c) => c === 220);

    if (secure === "explicit") {
      expect("AUTH TLS", await this.control.command("AUTH TLS"), (c) => c === 234);
      this.tlsControl = await tlsUpgrade(this.control.socket, host);
      this.control.attach(this.tlsControl);
      this.peerHost = this.tlsControl.remoteAddress || this.peerHost;
      this.peerFamily = this.tlsControl.remoteFamily === "IPv6" ? 6 : 4;
    }
    if (secure !== "none") {
      expect("PBSZ", await this.control.command("PBSZ 0"), (c) => c === 200);
      expect("PROT", await this.control.command("PROT P"), (c) => c === 200);
    }

    const userReply = await this.control.command(`USER ${user}`);
    if (userReply.code === 331) {
      expect("login", await this.control.command(`PASS ${password}`), (c) => c === 230);
    } else {
      expect("login", userReply, (c) => c === 230);
    }
    expect("TYPE", await this.control.command("TYPE I"), (c) => c === 200);
  }

  async close(): Promise<void> {
    try {
      this.control?.socket.write("QUIT\r\n");
    } catch {
      // ignore
    }
    this.control?.socket.destroy();
  }

  /** Negotiate a passive data port (EPSV first, PASV fallback). Always uses the control peer. */
  private async passivePort(): Promise<number> {
    const epsv = await this.control.command("EPSV");
    if (epsv.code === 229) {
      const m = epsv.text.match(/\|\|\|(\d+)\|/);
      if (!m) throw new Error(`Could not parse EPSV reply: ${epsv.text.slice(0, 120)}`);
      return Number(m[1]);
    }
    const pasv = expect("PASV", await this.control.command("PASV"), (c) => c === 227);
    const m = pasv.text.match(/(\d+),(\d+),(\d+),(\d+),(\d+),(\d+)/);
    if (!m) throw new Error(`Could not parse PASV reply: ${pasv.text.slice(0, 120)}`);
    return Number(m[5]) * 256 + Number(m[6]);
  }

  /**
   * Open a passive data connection and start `command`; returns the data socket.
   *
   * RFC 4217 ordering: issue the transfer command, then open (and TLS-wrap) the
   * data connection, then read the preliminary reply. Shared FTPS hosts often
   * reset the data TLS handshake if the client connects before the command.
   */
  private async openTransfer(command: string): Promise<{ data: net.Socket; prelim: Reply }> {
    const port = await this.passivePort();
    this.control.socket.write(`${command}\r\n`);
    // Reuse the control peer — never the PASV-advertised IP (SSRF) and never
    // re-resolve cfg.host (Happy Eyeballs can hang on data ports).
    let data: net.Socket = await connectTcp({
      host: this.peerHost,
      port,
      family: this.peerFamily,
    });
    data.setTimeout(IO_TIMEOUT_MS, () => data.destroy(new Error("FTP data connection timed out.")));
    if (this.cfg.secure !== "none") {
      data = await tlsUpgrade(data, this.cfg.host, this.tlsControl?.getSession() ?? undefined);
    }
    const prelim = await this.control.reply();
    if (prelim.code >= 400) {
      data.destroy();
      throw fail(command.split(" ")[0], prelim);
    }
    if (prelim.code >= 200) {
      // Some servers answer 2xx before data flows; treat as final reply.
      return { data, prelim };
    }
    return { data, prelim };
  }

  private async readAll(data: net.Socket, maxBytes: number): Promise<Buffer> {
    const chunks: Buffer[] = [];
    let total = 0;
    for await (const chunk of data) {
      const buf = chunk as Buffer;
      total += buf.length;
      if (total > maxBytes) {
        data.destroy();
        throw new Error(`Remote file exceeds the ${maxBytes}-byte limit.`);
      }
      chunks.push(buf);
    }
    return Buffer.concat(chunks);
  }

  async download(remotePath: string, maxBytes: number): Promise<Buffer> {
    const { data } = await this.openTransfer(`RETR ${remotePath}`);
    let body: Buffer;
    try {
      body = await this.readAll(data, maxBytes);
    } catch (err) {
      await this.close();
      throw err;
    }
    expect("RETR", await this.control.reply(), (c) => c === 226 || c === 250);
    return body;
  }

  async upload(remotePath: string, body: Buffer): Promise<void> {
    const { data } = await this.openTransfer(`STOR ${remotePath}`);
    await new Promise<void>((resolve, reject) => {
      data.once("error", reject);
      data.end(body, () => resolve());
    });
    // TLS servers may need the close_notify before sending the 226.
    expect("STOR", await this.control.reply(), (c) => c === 226 || c === 250);
  }

  async list(remotePath: string): Promise<FtpEntry[]> {
    let raw: Buffer;
    try {
      const { data } = await this.openTransfer(`MLSD ${remotePath}`);
      raw = await this.readAll(data, LIST_MAX_BYTES);
      expect("MLSD", await this.control.reply(), (c) => c === 226 || c === 250);
    } catch (err) {
      if (!/ (500|501|502|504|550) /.test(` ${(err as Error).message} `) && !/^FTP MLSD failed/.test((err as Error).message)) {
        throw err;
      }
      const { data } = await this.openTransfer(`LIST ${remotePath}`);
      raw = await this.readAll(data, LIST_MAX_BYTES);
      expect("LIST", await this.control.reply(), (c) => c === 226 || c === 250);
    }
    return raw
      .toString("utf8")
      .split(/\r?\n/)
      .map(parseFtpListLine)
      .filter((e): e is FtpEntry => e !== null);
  }

  async remove(remotePath: string): Promise<void> {
    expect("DELE", await this.control.command(`DELE ${remotePath}`), (c) => c === 250);
  }
}

function mlsdTimeToIso(value: string): string | null {
  const m = value.match(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})/);
  return m ? `${m[1]}-${m[2]}-${m[3]}T${m[4]}:${m[5]}:${m[6]}Z` : null;
}

/** Parse one MLSD or Unix-style LIST line. Returns null for blanks, `.`/`..`, and `total` lines. */
export function parseFtpListLine(line: string): FtpEntry | null {
  const trimmed = line.trim();
  if (!trimmed) return null;

  const mlsd = trimmed.match(/^((?:[\w.-]+=[^;]*;)+) (.+)$/);
  if (mlsd) {
    const facts: Record<string, string> = {};
    for (const fact of mlsd[1].split(";").filter(Boolean)) {
      const eq = fact.indexOf("=");
      facts[fact.slice(0, eq).toLowerCase()] = fact.slice(eq + 1);
    }
    const kind = (facts.type || "").toLowerCase();
    if (kind === "cdir" || kind === "pdir") return null;
    const name = mlsd[2];
    if (name === "." || name === "..") return null;
    return {
      name,
      type: kind === "file" ? "file" : kind === "dir" ? "dir" : "other",
      size: facts.size !== undefined && /^\d+$/.test(facts.size) ? Number(facts.size) : null,
      modified: facts.modify ? mlsdTimeToIso(facts.modify) : null,
    };
  }

  const unix = trimmed.match(
    /^([-dlbcps])[rwxsStT-]{9}[+@.]?\s+\d+\s+\S+\s+\S+\s+(\d+)\s+(\w{3}\s+\d{1,2}\s+[\d:]{4,5})\s+(.+)$/,
  );
  if (unix) {
    const name = unix[4].replace(/ -> .*$/, "");
    if (name === "." || name === "..") return null;
    return {
      name,
      type: unix[1] === "-" ? "file" : unix[1] === "d" ? "dir" : "other",
      size: Number(unix[2]),
      modified: unix[3].replace(/\s+/g, " "),
    };
  }
  return null;
}

async function withClient<T>(cfg: FtpConfig, fn: (client: Client) => Promise<T>): Promise<T> {
  assertSafeArg("FTP host", cfg.host);
  assertSafeArg("FTP user", cfg.user);
  assertSafeArg("FTP password", cfg.password);
  const client = new Client(cfg);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    await client.close();
  }
}

export async function ftpList(cfg: FtpConfig, remotePath = "/"): Promise<FtpEntry[]> {
  assertSafeArg("remote path", remotePath);
  return withClient(cfg, (c) => c.list(remotePath));
}

export async function ftpDownload(
  cfg: FtpConfig,
  remotePath: string,
  opts: { maxBytes?: number } = {},
): Promise<Buffer> {
  assertSafeArg("remote path", remotePath);
  return withClient(cfg, (c) => c.download(remotePath, opts.maxBytes ?? FTP_DEFAULT_MAX_BYTES));
}

export async function ftpUpload(cfg: FtpConfig, remotePath: string, body: Buffer): Promise<void> {
  assertSafeArg("remote path", remotePath);
  return withClient(cfg, (c) => c.upload(remotePath, body));
}

export async function ftpDelete(cfg: FtpConfig, remotePath: string): Promise<void> {
  assertSafeArg("remote path", remotePath);
  return withClient(cfg, (c) => c.remove(remotePath));
}

/** Connect, log in, and disconnect. Used by the "Validate" button. */
export async function ftpCheck(cfg: FtpConfig): Promise<void> {
  return withClient(cfg, async () => undefined);
}

/** Normalize a configured remote root into `/a/b` form (no trailing slash). */
export function normalizeRemoteRoot(root: string | null | undefined): string {
  const raw = (root ?? "").trim().replace(/\\/g, "/");
  if (!raw || raw === "/") return "/";
  const parts = raw.split("/").filter((part) => part && part !== ".");
  return `/${parts.join("/")}`;
}

/**
 * Join a user-supplied relative path onto the configured remote root and
 * refuse anything that could escape it. Absolute paths and `..` segments are
 * rejected rather than silently rewritten, so a request either lands inside
 * the root or fails loudly.
 */
export function resolveRemotePath(root: string | null | undefined, relPath: string): string {
  const rel = String(relPath ?? "").trim().replace(/\\/g, "/");
  if (!rel) throw new Error("A remote path is required.");
  if (/[\r\n\0]/.test(rel)) throw new Error("Invalid remote path: contains a line break.");
  if (rel.startsWith("/")) {
    throw new Error("Remote paths are relative to the configured FTP root; drop the leading '/'.");
  }
  for (const part of rel.split("/")) {
    if (part === "..") throw new Error("Invalid remote path: '..' segments are not allowed.");
  }
  const base = normalizeRemoteRoot(root);
  const normalizedRel = rel.split("/").filter((part) => part && part !== ".").join("/");
  if (!normalizedRel) throw new Error("A remote path is required.");
  return base === "/" ? `/${normalizedRel}` : `${base}/${normalizedRel}`;
}

/** Human-readable listing, used by chat replies and workflow output. */
export function formatFtpEntries(remotePath: string, entries: FtpEntry[]): string {
  if (!entries.length) return `No files in ${remotePath}.`;
  const rows = entries.map((entry) => {
    const size = entry.type === "file" && entry.size != null ? ` — ${entry.size} B` : "";
    const modified = entry.modified ? ` — ${entry.modified}` : "";
    return `- ${entry.name}${entry.type === "dir" ? "/" : ""}${size}${modified}`;
  });
  return [`Remote directory ${remotePath} (${entries.length} entries):`, ...rows].join("\n");
}
