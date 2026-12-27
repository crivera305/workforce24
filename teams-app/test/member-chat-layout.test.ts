import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readClientAsset } from "../ui/client-source.js";

describe("member chat layout height", () => {
  const css = () => readClientAsset("styles.css").text;

  it("constrains the member shell to the viewport so chat fills the canvas", () => {
    const styles = css();
    assert.match(styles, /#member-view \.mw-shell\.detail-shell\s*\{[^}]*height: calc\(100vh - 130px\);/);
    assert.match(styles, /#member-view \.mw-shell\.detail-shell\s*\{[^}]*max-height: calc\(100vh - 130px\);/);
    assert.match(styles, /#member-view \.mw-canvas-pages\s*>\s*\.detail-page:not\(\.mw-chat-page\)\s*\{[^}]*overflow-y: auto;/);
  });

  it("lets thread messages flex to fill the pane instead of capping at 62vh", () => {
    const styles = css();
    const threadBlock = styles.slice(
      styles.indexOf("#member-view .mw-thread-messages.chat-messages {"),
      styles.indexOf("#member-view .mw-thread-messages > * {"),
    );
    assert.match(threadBlock, /flex: 1 1 0;/);
    assert.match(threadBlock, /min-height: 0;/);
    assert.equal(threadBlock.includes("max-height: 62vh"), false);
    assert.equal(threadBlock.includes("min-height: 360px"), false);
    assert.match(styles, /\.mw-thread-composer-dock\s*\{[^}]*flex-shrink: 0;/);
  });

  it("keeps home hero scrolling inside the fixed-height chat page", () => {
    const styles = css();
    assert.match(styles, /\.mw-chat-page\[data-chat-mode="home"\] \.mw-chat-home\s*\{[^}]*min-height: 0;/);
    assert.match(styles, /\.mw-hero-scroll\s*\{[^}]*min-height: 0;[^}]*overflow-y: auto;/);
  });

  it("runs the member shell edge-to-edge with no inset, padding, rounded corners, or shadow", () => {
    const styles = css();
    assert.match(styles, /body:has\(#member-view:not\(\.hidden\)\) \.hs-shell\s*\{[^}]*height: calc\(100dvh - 54px\);/s);
    assert.match(styles, /body:has\(#member-view:not\(\.hidden\)\) \.hs-main-canvas\s*\{[^}]*padding: 0;/s);
    assert.match(styles, /body:has\(#member-view:not\(\.hidden\)\) #member-view \.mw-shell\.detail-shell\s*\{[^}]*min-height: 0;[^}]*max-height: none;[^}]*margin: 0;[^}]*border: 0;[^}]*border-radius: 0;[^}]*box-shadow: none;/s);
  });
});
