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

function loadFunction(file: string, name: string) {
  const source = readFileSync(`${clientDir}app/${file}`, "utf8");
  return new Function(`${extractFunction(source, name)}; return ${name};`)();
}

function loadMarkdownModule() {
  const escapeHtml = loadFunction("01-core.js", "escapeHtml") as (value: unknown) => string;
  const source = readFileSync(
    fileURLToPath(new URL("../ui/public/core/markdown.js", import.meta.url)),
    "utf8",
  )
    .replace(/^import .*$/m, "")
    .replace(/\bexport\s+/g, "");
  return new Function(
    `const escapeHtml = ${escapeHtml.toString()}; ${source}; return { formatInlineMarkdown, renderMarkdown };`,
  )() as {
    formatInlineMarkdown: (escaped: string) => string;
    renderMarkdown: (raw: unknown) => string;
  };
}

describe("chat markdown images", () => {
  const escapeHtml = loadFunction("01-core.js", "escapeHtml") as (value: unknown) => string;
  const { formatInlineMarkdown, renderMarkdown } = loadMarkdownModule();
  const resolveChatWorkspaceImages = loadFunction(
    "09-member-chat-and-logs.js",
    "resolveChatWorkspaceImages",
  ) as (markdown: string, teamId?: string, memberId?: string) => string;

  it("renders same-origin workspace image embeds as <img> tags", () => {
    const url =
      "/api/team/1/members/software-engineer/workspace/file?path=browser%2Fscreenshots%2Fshot.png&raw=1";
    const html = formatInlineMarkdown(escapeHtml(`![Example Domain](${url})`));
    assert.equal(
      html,
      '<img src="/api/team/1/members/software-engineer/workspace/file?path=browser%2Fscreenshots%2Fshot.png&amp;raw=1" alt="Example Domain" class="md-image" loading="lazy" />',
    );
  });

  it("renders https images but rejects unsafe or protocol-relative image URLs", () => {
    assert.match(
      formatInlineMarkdown(escapeHtml("![shot](https://example.com/a.png)")),
      /^<img src="https:\/\/example\.com\/a\.png" alt="shot"/,
    );
    assert.equal(
      formatInlineMarkdown(escapeHtml("![x](javascript:alert(1))")),
      "![x](javascript:alert(1))",
    );
    assert.equal(
      formatInlineMarkdown(escapeHtml("![x](//evil.example/a.png)")),
      "![x](//evil.example/a.png)",
    );
  });

  it("keeps bold text and regular links working", () => {
    assert.equal(
      formatInlineMarkdown(escapeHtml("**bold** and [site](https://example.com)")),
      '<strong>bold</strong> and <a href="https://example.com" target="_blank" rel="noopener">site</a>',
    );
  });

  it("renders same-origin workspace video embeds as <video> tags", () => {
    const url =
      "/api/team/1/members/software-engineer/workspace/file?path=videos%2Fclip.mp4&raw=1";
    const html = formatInlineMarkdown(escapeHtml(`![Generated video](${url})`));
    assert.equal(
      html,
      '<video src="/api/team/1/members/software-engineer/workspace/file?path=videos%2Fclip.mp4&amp;raw=1" class="md-video" controls playsinline preload="metadata" aria-label="Generated video"></video>',
    );
    assert.match(
      formatInlineMarkdown(escapeHtml("![clip](https://example.com/a.webm)")),
      /^<video src="https:\/\/example\.com\/a\.webm" class="md-video" controls/,
    );
  });

  it("resolves workspace-relative screenshot paths in chat replies", () => {
    assert.equal(
      resolveChatWorkspaceImages("![Example Domain](browser/screenshots/shot.png)", "1", "member-a"),
      "![Example Domain](/api/team/1/members/member-a/workspace/file?path=browser%2Fscreenshots%2Fshot.png&raw=1)",
    );
    assert.equal(
      resolveChatWorkspaceImages("![Example](workspace/browser/screenshots/shot.png)", "1", "member-a"),
      "![Example](/api/team/1/members/member-a/workspace/file?path=browser%2Fscreenshots%2Fshot.png&raw=1)",
    );
    assert.equal(
      resolveChatWorkspaceImages("![clip](videos/clip.mp4)", "1", "member-a"),
      "![clip](/api/team/1/members/member-a/workspace/file?path=videos%2Fclip.mp4&raw=1)",
    );
  });

  it("leaves external, already-resolved, traversal, and non-image embeds untouched", () => {
    const cases = [
      "![x](https://example.com/shot.png)",
      "![x](/api/team/1/members/member-a/workspace/file?path=browser%2Fscreenshots%2Fshot.png&raw=1)",
      "![x](../secret.png)",
      "![x](browser/screenshots/notes.txt)",
    ];
    for (const markdown of cases) {
      assert.equal(resolveChatWorkspaceImages(markdown, "1", "member-a"), markdown);
    }
    assert.equal(
      resolveChatWorkspaceImages("![x](browser/screenshots/shot.png)"),
      "![x](browser/screenshots/shot.png)",
    );
  });

  it("styles markdown images to fit chat and workflow previews", () => {
    const styles = readClientAsset("styles.css").text;
    assert.match(
      styles,
      /\.bubble\.md img\.md-image,\s*\.wf-inspector-markdown img\.md-image\s*\{[^}]*max-width: 100%;/s,
    );
    assert.match(
      styles,
      /\.bubble\.md video\.md-video,\s*\.wf-inspector-markdown video\.md-video\s*\{[^}]*max-width: 100%;/s,
    );
    assert.match(styles, /\.workspace-preview-video\s*\{/);
    const app = readClientAsset("app.js").text;
    assert.match(app, /workspace-preview-video/);
  });

  it("renders markdown blocks and escapes raw HTML", () => {
    const html = renderMarkdown(
      [
        "## Step 1 — Gather activity",
        "",
        "Reads `inputs.scope` and returns **prioritized** items.",
        "",
        "- failed steps",
        "- open tasks",
        "",
        "```json",
        '{"ok":true}',
        "```",
        "",
        "| Col | Value |",
        "| --- | --- |",
        "| A | 1 |",
        "<script>alert(1)</script>",
      ].join("\n"),
    );
    assert.match(html, /<h3>Step 1 — Gather activity<\/h3>/);
    assert.match(html, /<p>Reads <code>inputs\.scope<\/code> and returns <strong>prioritized<\/strong> items\.<\/p>/);
    assert.match(html, /<ul>\s*<li>failed steps<\/li>\s*<li>open tasks<\/li>\s*<\/ul>/s);
    assert.match(html, /<pre class="wf-md-code" data-lang="json"><code>\{&quot;ok&quot;:true\}<\/code><\/pre>/);
    assert.match(html, /<table class="md-table">/);
    assert.match(html, /<th>Col<\/th>/);
    assert.match(html, /<td>A<\/td>/);
    assert.match(html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
    assert.doesNotMatch(html, /<script>/);
  });
});
