import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { createStaticServer } from "../server.mjs";

const SITE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");

async function withServer(fn) {
  const server = createStaticServer();
  await new Promise((resolveListening, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", resolveListening);
  });
  const { port } = server.address();
  try {
    return await fn(`http://127.0.0.1:${port}`, port);
  } finally {
    await new Promise((resolveClosed) => server.close(resolveClosed));
  }
}

function rawRequest(port, path, method = "GET", headers = {}) {
  return new Promise((resolveResponse, reject) => {
    const req = request({ host: "127.0.0.1", port, path, method, headers }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () =>
        resolveResponse({
          status: res.statusCode,
          headers: res.headers,
          body: Buffer.concat(chunks),
        }),
      );
    });
    req.on("error", reject);
    req.end();
  });
}

function makeSourceFixture(t) {
  const root = mkdtempSync(join(tmpdir(), "workforce24-fixture-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));

  mkdirSync(join(root, "teams-app", "node_modules", "pkg"), { recursive: true });
  mkdirSync(join(root, "teams-app", "runtime"), { recursive: true });
  mkdirSync(join(root, "teams-app", "logs"), { recursive: true });
  writeFileSync(join(root, "teams-app", "docker-compose.yml"), "services: {}\n");
  writeFileSync(join(root, "teams-app", ".env.local"), "TEAMS_SECRETS_KEY=secret\n");
  writeFileSync(join(root, "teams-app", ".DS_Store"), "junk\n");
  writeFileSync(join(root, "teams-app", "node_modules", "pkg", "index.js"), "// vendored\n");
  writeFileSync(join(root, "teams-app", "runtime", "state.json"), "{}\n");
  writeFileSync(join(root, "teams-app", "logs", "out.log"), "log\n");

  mkdirSync(join(root, "marketplace"), { recursive: true });
  writeFileSync(join(root, "marketplace", "apps.json"), "[]\n");
  mkdirSync(join(root, "compliance"), { recursive: true });
  writeFileSync(join(root, "compliance", "policy.md"), "# Policy\n");

  writeFileSync(
    join(root, "install.sh"),
    [
      "#!/bin/sh",
      'WORKFORCE24_SOURCE_URL="${WORKFORCE24_SOURCE_URL:-__WORKFORCE24_SOURCE_URL__}"',
      'case "$WORKFORCE24_SOURCE_URL" in',
      "  *__WORKFORCE24_SOURCE_URL__*) fail 'No source URL is configured.' ;;",
      "esac",
      "",
    ].join("\n"),
  );
  return root;
}

test("serves the landing page with security headers", async () => {
  await withServer(async (base) => {
    const res = await fetch(`${base}/`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get("content-type"), /^text\/html/);
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    assert.equal(res.headers.get("x-frame-options"), "SAMEORIGIN");
    assert.match(res.headers.get("content-security-policy"), /default-src 'self'/);
    const html = await res.text();
    assert.match(html, /<title>Workforce24/);
    assert.match(html, /id="hero-title"/);
    assert.match(html, /The operating system that/);
  });
});

test("serves the chooser page at both clean and html routes", async () => {
  await withServer(async (base) => {
    for (const path of ["/choose", "/choose/", "/choose.html"]) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, `${path} should return 200`);
      assert.match(res.headers.get("content-type"), /^text\/html/);
      const html = await res.text();
      assert.match(html, /Choose Agents or Teams/);
      assert.match(html, /id="chooser-card"/);
      assert.match(html, /id="compare"/);
    }
  });
});

test("serves static assets with the right content types", async () => {
  await withServer(async (base) => {
    const assets = [
      ["/styles.css", /^text\/css/],
      ["/app.js", /^text\/javascript/],
      ["/chooser.js", /^text\/javascript/],
      ["/favicon.svg", /^image\/svg\+xml/],
      ["/og-image.png", /^image\/png/],
      ["/fonts/Inter-var.woff2", /^font\/woff2/],
      ["/fonts/InstrumentSerif-400.woff2", /^font\/woff2/],
      ["/fonts/InstrumentSerif-400-italic.woff2", /^font\/woff2/],
      ["/fonts/JetBrainsMono-var.woff2", /^font\/woff2/],
    ];
    for (const [path, expected] of assets) {
      const res = await fetch(`${base}${path}`);
      assert.equal(res.status, 200, `${path} should return 200`);
      assert.match(res.headers.get("content-type"), expected, `${path} content-type`);
      if (path.startsWith("/fonts/")) {
        assert.match(res.headers.get("cache-control"), /max-age=31536000/);
      }
      await res.arrayBuffer();
    }
  });
});

test("preloads every font face and avoids fallback-font flashes", () => {
  const fonts = [
    "/fonts/Inter-var.woff2",
    "/fonts/InstrumentSerif-400.woff2",
    "/fonts/InstrumentSerif-400-italic.woff2",
    "/fonts/JetBrainsMono-var.woff2",
  ];
  for (const page of ["index.html", "choose.html"]) {
    const html = readFileSync(join(SITE_DIR, page), "utf8");
    for (const font of fonts) {
      assert.match(html, new RegExp(`rel="preload"[^>]*href="${font}"|href="${font}"[^>]*rel="preload"`), `${page} should preload ${font}`);
    }
  }
  const css = readFileSync(join(SITE_DIR, "styles.css"), "utf8");
  assert.doesNotMatch(css, /font-display:\s*swap/);
  assert.equal((css.match(/^\s*font-display:\s*block;/gm) ?? []).length, 4);
});

test("answers HEAD, 405, and 404 correctly", async () => {
  await withServer(async (base, port) => {
    const head = await rawRequest(port, "/", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.ok(Number(head.headers["content-length"]) > 0);

    const post = await rawRequest(port, "/", "POST");
    assert.equal(post.status, 405);
    assert.equal(post.headers.allow, "GET, HEAD");

    const missing = await fetch(`${base}/does-not-exist`);
    assert.equal(missing.status, 404);
    assert.match(missing.headers.get("content-type"), /^text\/html/);
  });
});

test("rejects path traversal and malformed paths", async () => {
  await withServer(async (_base, port) => {
    const attempts = [
      "/../package.json",
      "/%2e%2e/package.json",
      "/..%2f..%2fetc/passwd",
      "/%2e%2e%2fpackage.json",
      "/%00",
    ];
    for (const path of attempts) {
      const res = await rawRequest(port, path);
      assert.equal(res.status, 400, `${path} should be rejected`);
    }
  });
});

test("index.html and choose.html only reference local files that exist", () => {
  const routes = { "/": "index.html", "/choose": "choose.html" };
  for (const page of ["index.html", "choose.html"]) {
    const html = readFileSync(join(SITE_DIR, page), "utf8");
    const refs = new Set();
    for (const match of html.matchAll(/\b(?:href|src)="(\/[^"#?]+)/g)) refs.add(match[1]);
    assert.ok(refs.size > 0, `${page} should reference local assets`);
    for (const ref of refs) {
      const target = routes[ref] ?? ref.replace(/^\//, "");
      assert.equal(existsSync(join(SITE_DIR, target)), true, `${page}: ${ref} should exist in workforce24/`);
    }
  }
});

test("top bar pairs the Workforce24 brand with Agents and Teams options", () => {
  for (const page of ["index.html", "choose.html"]) {
    const html = readFileSync(join(SITE_DIR, page), "utf8");
    const header = html.match(/<header class="site-header"[\s\S]*?<\/header>/)?.[0] ?? "";
    const switcher = header.match(/<nav class="product-switch"[\s\S]*?<\/nav>/)?.[0] ?? "";
    assert.match(switcher, /href="https:\/\/agents\.workforce24\.dev"[^>]*>[\s\S]*?#i-spark[\s\S]*?Agents/);
    assert.match(switcher, /href="https:\/\/teams\.workforce24\.dev"[^>]*>[\s\S]*?#i-users[\s\S]*?Teams/);
  }
});

test("public pages are fixed light with no theme toggle", () => {
  for (const page of ["index.html", "choose.html"]) {
    const html = readFileSync(join(SITE_DIR, page), "utf8");
    assert.match(html, /<meta name="color-scheme" content="light" \/>/);
    assert.doesNotMatch(html, /theme-toggle|theme-icon|theme\.js|theme-toggle/);
  }
  const css = readFileSync(join(SITE_DIR, "styles.css"), "utf8");
  assert.doesNotMatch(css, /data-color-scheme="dark"|theme-icon/);
  assert.doesNotMatch(readFileSync(join(SITE_DIR, "app.js"), "utf8"), /setupTheme|theme-toggle/);
  assert.equal(existsSync(join(SITE_DIR, "theme.js")), false);
});

test("header brand shows the wordmark without an icon, matching Agents and Teams", () => {
  for (const page of ["index.html", "choose.html"]) {
    const html = readFileSync(join(SITE_DIR, page), "utf8");
    const header = html.match(/<header class="site-header"[\s\S]*?<\/header>/)?.[0] ?? "";
    const brand = header.match(/<a class="brand"[\s\S]*?<\/a>/)?.[0] ?? "";
    assert.match(brand, /<span class="brand-name">Workforce24<\/span>/);
    assert.doesNotMatch(brand, /brand-mark/);
    assert.doesNotMatch(brand, /<svg/);
  }
});

test("homepage links to the chooser page and the chooser links back home", () => {
  const home = readFileSync(join(SITE_DIR, "index.html"), "utf8");
  assert.match(home, /href="\/choose"/);
  assert.doesNotMatch(home, /id="chooser-card"/);
  const choose = readFileSync(join(SITE_DIR, "choose.html"), "utf8");
  assert.match(choose, /href="\/"/);
  assert.match(choose, /id="chooser-card"/);
});

test("links to local product references on local hostnames", async () => {
  await withServer(async (_base, port) => {
    for (const path of ["/", "/choose"]) {
      const res = await rawRequest(port, path, "GET", { host: "workforce.localhost" });
      assert.equal(res.status, 200);
      const html = res.body.toString("utf8");
      assert.match(html, /href="http:\/\/agents\.localhost"/, `${path} links to local Agents`);
      assert.match(html, /href="http:\/\/teams\.localhost"/, `${path} links to local Teams`);
      assert.doesNotMatch(
        html,
        /install\.sh \| sh/,
        `${path} does not show the Teams installer command`,
      );
      assert.match(html, /rel="canonical" href="http:\/\/workforce\.localhost(?:\/choose)?\/?"/, `${path} canonical points locally`);
      assert.match(html, /property="og:url" content="http:\/\/workforce\.localhost(?:\/choose)?\/?"/, `${path} og:url points locally`);
      assert.doesNotMatch(html, /https:\/\/workforce24\.dev/);
      assert.doesNotMatch(html, /href="https:\/\/agents\.workforce24\.dev"/);
      assert.doesNotMatch(html, /href="https:\/\/teams\.workforce24\.dev"/);
    }
  });
});

test("links to deployed product references on deployed hostnames", async () => {
  await withServer(async (_base, port) => {
    const headers = { host: "workforce24.dev", "x-forwarded-proto": "https" };
    for (const path of ["/", "/choose"]) {
      const res = await rawRequest(port, path, "GET", headers);
      assert.equal(res.status, 200);
      const html = res.body.toString("utf8");
      assert.match(html, /href="https:\/\/agents\.workforce24\.dev"/, `${path} links to deployed Agents`);
      assert.match(html, /href="https:\/\/teams\.workforce24\.dev"/, `${path} links to deployed Teams`);
      assert.doesNotMatch(
        html,
        /install\.sh \| sh/,
        `${path} does not show the Teams installer command`,
      );
      assert.match(html, /rel="canonical" href="https:\/\/workforce24\.dev(?:\/choose)?\/?"/, `${path} canonical points to production`);
      assert.match(html, /property="og:url" content="https:\/\/workforce24\.dev(?:\/choose)?\/?"/, `${path} og:url points to production`);
      assert.doesNotMatch(html, /href="http:\/\/agents\.localhost"/);
      assert.doesNotMatch(html, /href="http:\/\/teams\.localhost"/);
    }
  });
});

test("uses the forwarded host for page origins when behind a proxy", async () => {
  await withServer(async (_base, port) => {
    const res = await rawRequest(port, "/", "GET", {
      host: "workforce.localhost",
      "x-forwarded-host": "workforce24.dev",
      "x-forwarded-proto": "https",
    });
    assert.equal(res.status, 200);
    const html = res.body.toString("utf8");
    assert.doesNotMatch(html, /install\.sh \| sh/);
    assert.match(html, /rel="canonical" href="https:\/\/workforce24\.dev\/"/);
    assert.match(html, /href="https:\/\/agents\.workforce24\.dev"/);
    assert.doesNotMatch(html, /http:\/\/workforce\.localhost/);
  });
});

test("serves the installer with the source URL filled in", async (t) => {
  const fixture = makeSourceFixture(t);
  const previous = process.env.WORKFORCE24_SOURCE_ROOT;
  process.env.WORKFORCE24_SOURCE_ROOT = fixture;
  t.after(() => {
    if (previous === undefined) delete process.env.WORKFORCE24_SOURCE_ROOT;
    else process.env.WORKFORCE24_SOURCE_ROOT = previous;
  });

  await withServer(async (base, port) => {
    const res = await fetch(`${base}/install.sh`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "text/x-shellscript; charset=utf-8");
    assert.equal(res.headers.get("cache-control"), "no-store");
    assert.equal(res.headers.get("content-disposition"), 'inline; filename="install.sh"');
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");

    const script = await res.text();
    assert.match(script, new RegExp(`http://127\\.0\\.0\\.1:${port}/install/source\\.tar\\.gz`));
    // The case pattern keeps the literal placeholder so a real URL never matches it.
    assert.match(script, /\*__WORKFORCE24_SOURCE_URL__\*\)/);

    const head = await rawRequest(port, "/install.sh", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.ok(Number(head.headers["content-length"]) > 0);
  });
});

test("honors forwarded proto and host when building the installer source URL", async (t) => {
  const fixture = makeSourceFixture(t);
  const previous = process.env.WORKFORCE24_SOURCE_ROOT;
  process.env.WORKFORCE24_SOURCE_ROOT = fixture;
  t.after(() => {
    if (previous === undefined) delete process.env.WORKFORCE24_SOURCE_ROOT;
    else process.env.WORKFORCE24_SOURCE_ROOT = previous;
  });

  await withServer(async (_base, port) => {
    const res = await new Promise((resolveResponse, reject) => {
      const req = request(
        {
          host: "127.0.0.1",
          port,
          path: "/install.sh",
          headers: { host: "workforce24.dev", "x-forwarded-proto": "https" },
        },
        (response) => {
          const chunks = [];
          response.on("data", (chunk) => chunks.push(chunk));
          response.on("end", () =>
            resolveResponse({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8") }),
          );
        },
      );
      req.on("error", reject);
      req.end();
    });
    assert.equal(res.status, 200);
    assert.match(res.body, /https:\/\/workforce24\.dev\/install\/source\.tar\.gz/);
  });
});

test("serves the installer for the local workforce.localhost hostname", async (t) => {
  const fixture = makeSourceFixture(t);
  const previous = process.env.WORKFORCE24_SOURCE_ROOT;
  process.env.WORKFORCE24_SOURCE_ROOT = fixture;
  t.after(() => {
    if (previous === undefined) delete process.env.WORKFORCE24_SOURCE_ROOT;
    else process.env.WORKFORCE24_SOURCE_ROOT = previous;
  });

  await withServer(async (_base, port) => {
    for (const host of ["workforce.localhost", "workforce.localhost:4100"]) {
      const res = await new Promise((resolveResponse, reject) => {
        const req = request(
          { host: "127.0.0.1", port, path: "/install.sh", headers: { host } },
          (response) => {
            const chunks = [];
            response.on("data", (chunk) => chunks.push(chunk));
            response.on("end", () =>
              resolveResponse({ status: response.statusCode, body: Buffer.concat(chunks).toString("utf8") }),
            );
          },
        );
        req.on("error", reject);
        req.end();
      });
      assert.equal(res.status, 200);
      assert.ok(
        res.body.includes(`http://${host}/install/source.tar.gz`),
        `${host} should appear in the installer source URL`,
      );
    }
  });
});

test("streams a source archive without local state or dependencies", async (t) => {
  const fixture = makeSourceFixture(t);
  const previous = process.env.WORKFORCE24_SOURCE_ROOT;
  process.env.WORKFORCE24_SOURCE_ROOT = fixture;
  t.after(() => {
    if (previous === undefined) delete process.env.WORKFORCE24_SOURCE_ROOT;
    else process.env.WORKFORCE24_SOURCE_ROOT = previous;
  });

  await withServer(async (base, port) => {
    const res = await fetch(`${base}/install/source.tar.gz`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-type"), "application/gzip");
    assert.equal(res.headers.get("cache-control"), "no-store");
    const archive = Buffer.from(await res.arrayBuffer());

    const entries = execFileSync("tar", ["-tzf", "-"], { input: archive, encoding: "utf8" })
      .split("\n")
      .map((line) => line.replace(/\/$/, ""))
      .filter(Boolean);

    assert.ok(entries.includes("./install.sh"));
    assert.ok(entries.includes("./teams-app/docker-compose.yml"));
    assert.ok(entries.includes("./marketplace/apps.json"));
    assert.ok(entries.includes("./compliance/policy.md"));
    for (const entry of entries) {
      assert.doesNotMatch(entry, /node_modules/);
      assert.doesNotMatch(entry, /\.env\.local$/);
      assert.doesNotMatch(entry, /\.DS_Store$/);
      assert.doesNotMatch(entry, /\/runtime(\/|$)/);
      assert.doesNotMatch(entry, /\/logs(\/|$)/);
    }

    const head = await rawRequest(port, "/install/source.tar.gz", "HEAD");
    assert.equal(head.status, 200);
    assert.equal(head.body.length, 0);
    assert.equal(head.headers["content-type"], "application/gzip");
  });
});

test("bundled install.sh matches the repo-root installer when present", (t) => {
  const bundled = readFileSync(join(SITE_DIR, "install.sh"), "utf8");
  const rootInstaller = resolve(SITE_DIR, "..", "install.sh");
  if (!existsSync(rootInstaller)) {
    t.skip("repo-root install.sh is not available in this build context");
    return;
  }
  assert.equal(bundled, readFileSync(rootInstaller, "utf8"));
});
