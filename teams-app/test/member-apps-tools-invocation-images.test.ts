import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import { readClientAsset } from "../ui/client-source.js";

const clientDir = fileURLToPath(new URL("../ui/client/", import.meta.url));

function extractFunction(source: string, name: string): string {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, `function ${name} not found`);
  const open = source.indexOf("{", start);
  let depth = 0;
  for (let i = open; i < source.length; i += 1) {
    if (source[i] === "{") depth += 1;
    else if (source[i] === "}") {
      depth -= 1;
      if (depth === 0) return source.slice(start, i + 1);
    }
  }
  throw new Error(`unterminated function ${name}`);
}

const core = readFileSync(`${clientDir}app/01-core.js`, "utf8");
const dashboard = readFileSync(`${clientDir}app/23-member-apps-tools-dashboard.js`, "utf8");

const helperNames = [
  "memberAppsToolsParseToolJson",
  "memberAppsToolsIsImageReference",
  "memberAppsToolsSafeImageUrl",
  "memberAppsToolsExtractImages",
  "memberAppsToolsFormatBytes",
  "memberAppsToolsCallImagesHtml",
  "memberAppsToolsFormatValue",
  "memberAppsToolsCallHtml",
];

const helpers = [
  extractFunction(core, "escapeHtml"),
  ...helperNames.map((name) => extractFunction(dashboard, name)),
].join("\n");

const build = new Function(
  `const activeTeamId = "1"; const activeMemberId = "member-a";\n${helpers}\nreturn { ${helperNames.join(", ")} };`,
)() as {
  memberAppsToolsCallHtml: (call: Record<string, unknown>) => string;
  memberAppsToolsExtractImages: (
    call: Record<string, unknown>,
    context?: { teamId?: string; memberId?: string },
  ) => Array<{ url: string; path: string; label: string; bytes: number }>;
};

const EMBED_URL =
  "/api/team/1/members/member-a/workspace/file?path=images%2Frobot.png&raw=1";

describe("member Apps & Tools invocation images", () => {
  it("renders generated OpenAI image previews inline in an invocation card", () => {
    const html = build.memberAppsToolsCallHtml({
      name: "openai_generate_image",
      ok: true,
      at: "2026-12-23T14:00:00.000Z",
      input: JSON.stringify({ prompt: "A friendly robot waving" }),
      output: JSON.stringify({
        ok: true,
        images: [
          {
            path: "images/robot.png",
            bytes: 1_258_291,
            embed_url: EMBED_URL,
          },
        ],
      }),
    });
    assert.match(html, /class="mta-call-images" data-mta-images="1"/);
    assert.ok(
      html.includes(
        `src="/api/team/1/members/member-a/workspace/file?path=images%2Frobot.png&amp;raw=1"`,
      ),
    );
    assert.ok(
      html.includes(
        `href="/api/team/1/members/member-a/workspace/file?path=images%2Frobot.png&amp;raw=1"`,
      ),
    );
    assert.match(html, /target="_blank" rel="noopener"/);
    assert.match(html, /alt="A friendly robot waving"/);
    assert.match(html, /title="Open robot\.png full size"/);
    assert.match(html, /robot\.png · 1\.2 MB/);
    assert.match(html, /Inspect input &amp; output/);
  });

  it("shows every image for multi-image outputs and resolves workspace paths", () => {
    const images = build.memberAppsToolsExtractImages(
      {
        output: {
          ok: true,
          images: [
            { path: "images/first.png", bytes: 2048 },
            { path: "images/second.webp", bytes: 512 },
          ],
        },
      },
      { teamId: "1", memberId: "member-a" },
    );
    assert.equal(images.length, 2);
    assert.equal(
      images[0]!.url,
      "/api/team/1/members/member-a/workspace/file?path=images%2Ffirst.png&raw=1",
    );
    assert.equal(
      images[1]!.url,
      "/api/team/1/members/member-a/workspace/file?path=images%2Fsecond.webp&raw=1",
    );
    const html = build.memberAppsToolsCallHtml({
      name: "openai_generate_image",
      ok: true,
      at: "2026-12-23T14:00:00.000Z",
      input: { prompt: "Two robots" },
      output: {
        ok: true,
        images: [
          { path: "images/first.png", bytes: 2048 },
          { path: "images/second.webp", bytes: 512 },
        ],
      },
    });
    assert.match(html, /data-mta-images="2"/);
    assert.equal((html.match(/<img class="mta-call-image"/g) || []).length, 2);
  });

  it("recovers image embeds from truncated multi-image tool output", () => {
    const second =
      "/api/team/1/members/member-a/workspace/file?path=images%2Fsecond.png&raw=1";
    const truncated = `{"ok":true,"images":[{"path":"images/first.png","bytes":10,"embed_url":"${EMBED_URL}"},{"path":"images/second.png","bytes":20,"embed_url":"${second}"}],"text":"Generated 2 images…`;
    const images = build.memberAppsToolsExtractImages({ output: truncated });
    assert.deepEqual(
      images.map((image) => image.url),
      [EMBED_URL, second],
    );
  });

  it("supports single embed_url outputs such as browser screenshots", () => {
    const shotUrl =
      "/api/team/1/members/member-a/workspace/file?path=browser%2Fscreenshots%2Fshot.png&raw=1";
    const html = build.memberAppsToolsCallHtml({
      name: "browser_screenshot",
      ok: true,
      at: "2026-12-23T14:00:00.000Z",
      input: JSON.stringify({}),
      output: JSON.stringify({
        ok: true,
        path: "browser/screenshots/shot.png",
        bytes: 4096,
        embed_url: shotUrl,
      }),
    });
    assert.match(html, /data-mta-images="1"/);
    assert.ok(html.includes("browser%2Fscreenshots%2Fshot.png&amp;raw=1"));
    assert.match(html, /shot\.png · 4 KB/);
  });

  it("ignores unsafe URLs and non-image embeds like Runway videos", () => {
    const unsafe = build.memberAppsToolsExtractImages({
      output: JSON.stringify({
        ok: true,
        embed_url: "javascript:alert(1)",
        images: [
          { path: "../secret.png" },
          { path: "images/ok.png", embed_url: "//evil.example/a.png" },
          {
            path: "videos/clip.mp4",
            embed_url:
              "/api/team/1/members/member-a/workspace/file?path=videos%2Fclip.mp4&raw=1",
          },
        ],
        markdown: "![bad](javascript:alert(1))",
      }),
    });
    assert.deepEqual(unsafe, []);
    const runway = build.memberAppsToolsExtractImages({
      output: JSON.stringify({
        ok: true,
        embed_url:
          "/api/team/1/members/member-a/workspace/file?path=videos%2Fclip.mp4&raw=1",
        markdown:
          "![Runway video: clip.mp4](/api/team/1/members/member-a/workspace/file?path=videos%2Fclip.mp4&raw=1)",
      }),
    });
    assert.deepEqual(runway, []);
  });

  it("styles invocation thumbnails in the Apps & Tools dashboard", () => {
    const styles = readClientAsset("styles.css").text;
    assert.match(styles, /\.mta-call-images\s*\{/);
    assert.match(styles, /\.mta-call-image-card\s*\{/);
    assert.match(styles, /\.mta-call-image\s*\{[^}]*object-fit:\s*cover/s);
    assert.match(styles, /\.mta-call-image-meta\s*\{/);
  });
});
