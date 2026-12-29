import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, it } from "node:test";
import { projectRoot } from "../bot/lib/paths.js";
import { readClientAsset } from "../ui/client-source.js";

const read = (rel: string) => readFileSync(join(projectRoot, rel), "utf8");

describe("Teams Builder markdown rendering", () => {
  it("renders assistant Builder replies through the shared Markdown renderer", () => {
    const builder = read("ui/public/builder.js");

    assert.match(builder, /import\s+\{\s*renderMarkdown\s*\}\s+from\s+"\.\/core\/markdown\.js"/);
    assert.match(builder, /renderMarkdown\(m\.content\)/);
    assert.match(builder, /"builder-msg-body wf-inspector-markdown"/);
    // User messages keep their literal line breaks instead of being parsed as Markdown.
    assert.match(builder, /esc\(m\.content\)\.replace\(\/\\n\/g, "<br>"\)/);
  });

  it("shares one Markdown implementation between /app.js and the Builder drawer", () => {
    const app = readClientAsset("app.js").text;
    const workflowBuilder = read("ui/client/app/07-workflow-builder.js");

    assert.match(workflowBuilder, /import\s+\{\s*renderMarkdown\s*\}\s+from\s+"\.\/core\/markdown\.js"/);
    assert.doesNotMatch(workflowBuilder, /function renderMarkdown\(raw\)/);
    assert.ok(app.includes("renderMarkdown(outputText)"));
  });

  it("styles Markdown bodies inside the Builder drawer", () => {
    const styles = readClientAsset("styles.css").text;

    assert.match(styles, /#builder-view\.builder-drawer \.builder-msg-body\.wf-inspector-markdown\s*\{/);
    assert.match(
      styles,
      /#builder-view\.builder-drawer \.builder-msg-body\.wf-inspector-markdown h2[\s\S]*?margin: 12px 0 5px;/,
    );
  });
});
