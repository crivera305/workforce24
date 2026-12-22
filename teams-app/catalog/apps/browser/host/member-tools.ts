import { isAppEnabled } from "../../../../bot/lib/team-settings.js";
import {
  getAppPerms,
  hasAnyPerm,
  type MemberAppTool,
  type MemberToolBuildContext,
} from "../../../../bot/lib/app-plugin.js";
import { appendMemberLog } from "../../../../bot/lib/member-logs.js";
import {
  browserClick,
  browserClose,
  browserNavigate,
  browserPressKey,
  browserRead,
  browserScreenshot,
  browserScroll,
  browserType,
  browserWait,
} from "./browser.js";
import { webSearch } from "./search.js";

const NAVIGATE = { tools: ["browser.navigate"], procedures: ["browser.open-page"] };
const READ = { tools: ["browser.read"], procedures: ["browser.read-page"] };
const INTERACT = { tools: ["browser.interact"], procedures: ["browser.interact-page"] };
const SEARCH = { tools: ["browser.search"], procedures: ["browser.web-search"] };
const SCREENSHOT = { tools: ["browser.screenshot"], procedures: ["browser.capture-screenshot"] };

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

export function buildBrowserMemberTools(ctx: MemberToolBuildContext): MemberAppTool[] {
  const perms = getAppPerms(ctx.apps, "browser");
  if (!perms || !isAppEnabled("browser")) return [];
  const tools: MemberAppTool[] = [];

  const can = (perm: { tools: string[]; procedures: string[] }) =>
    hasAnyPerm(perms, perm.tools, perm.procedures);

  const log = (
    level: "action" | "error",
    message: string,
    details?: Record<string, unknown>,
  ) => {
    try {
      appendMemberLog(ctx.memberId, {
        level,
        source: "browser",
        message,
        ...(details ? { details } : {}),
      });
    } catch {
      // Member logging must never break tool execution.
    }
  };

  const run = async <T>(
    toolName: string,
    action: () => Promise<T>,
    describe?: (result: T) => string,
  ): Promise<T> => {
    try {
      const result = await action();
      log("action", describe ? describe(result) : `${toolName} completed`, { tool: toolName });
      return result;
    } catch (err) {
      log("error", `${toolName} failed: ${errorMessage(err)}`, { tool: toolName });
      throw err;
    }
  };

  if (can(NAVIGATE)) {
    tools.push({
      name: "browser_navigate",
      description:
        "Open an http(s) URL in the member's browser. Waits for the page to load; call browser_read afterwards to inspect content and interactive elements.",
      parameters: {
        type: "object",
        properties: {
          url: {
            type: "string",
            description: "http:// or https:// URL to open.",
          },
        },
        required: ["url"],
      },
      execute: async (input) => {
        const url = typeof input.url === "string" ? input.url : "";
        return run(
          "browser_navigate",
          () => browserNavigate(ctx.memberId, url),
          (result) => `Opened ${result.url}`,
        );
      },
    });
  }

  if (can(READ)) {
    tools.push({
      name: "browser_read",
      description:
        "Read the current browser page: title, URL, visible text excerpt, and interactive elements with refs for browser_click/browser_type.",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async () =>
        run(
          "browser_read",
          () => browserRead(ctx.memberId),
          (result) => `Read ${result.url || "page"}${result.title ? ` (${result.title})` : ""}`,
        ),
    });
  }

  if (can(INTERACT)) {
    tools.push({
      name: "browser_click",
      description:
        "Click an element on the current page by its ref from browser_read or by a CSS selector. Verify the result with browser_read.",
      parameters: {
        type: "object",
        properties: {
          ref: { type: "string", description: "Element ref from browser_read, e.g. e3." },
          selector: { type: "string", description: "CSS selector (alternative to ref)." },
        },
      },
      execute: async (input) => {
        const ref = typeof input.ref === "string" ? input.ref : undefined;
        const selector = typeof input.selector === "string" ? input.selector : undefined;
        return run(
          "browser_click",
          () => browserClick(ctx.memberId, { ref, selector }),
          (result) => `Clicked ${result.clicked}`,
        );
      },
    });

    tools.push({
      name: "browser_type",
      description:
        "Focus an element and type text into it. Use ref from browser_read or a CSS selector. Set submit to press Enter after typing.",
      parameters: {
        type: "object",
        properties: {
          ref: { type: "string", description: "Element ref from browser_read, e.g. e4." },
          selector: { type: "string", description: "CSS selector (alternative to ref)." },
          text: { type: "string", description: "Text to type." },
          clear: { type: "boolean", description: "Clear the existing value first." },
          submit: { type: "boolean", description: "Press Enter after typing." },
        },
        required: ["text"],
      },
      execute: async (input) => {
        const ref = typeof input.ref === "string" ? input.ref : undefined;
        const selector = typeof input.selector === "string" ? input.selector : undefined;
        const text = typeof input.text === "string" ? input.text : "";
        return run(
          "browser_type",
          () =>
            browserType(ctx.memberId, {
              ref,
              selector,
              text,
              clear: Boolean(input.clear),
              submit: Boolean(input.submit),
            }),
          (result) => `Typed ${result.characters} characters`,
        );
      },
    });

    tools.push({
      name: "browser_press_key",
      description: "Press a key in the active browser page (Enter, Tab, Escape, arrows, Backspace, etc.).",
      parameters: {
        type: "object",
        properties: {
          key: { type: "string", description: "Key name, e.g. Enter, Tab, Escape, ArrowDown." },
        },
        required: ["key"],
      },
      execute: async (input) => {
        const key = typeof input.key === "string" ? input.key : "";
        return run(
          "browser_press_key",
          () => browserPressKey(ctx.memberId, key),
          (result) => `Pressed ${result.key}`,
        );
      },
    });

    tools.push({
      name: "browser_scroll",
      description: "Scroll the current page up, down, to the top, or to the bottom.",
      parameters: {
        type: "object",
        properties: {
          direction: {
            type: "string",
            enum: ["down", "up", "top", "bottom"],
            description: "Scroll direction (default down).",
          },
          amount: { type: "number", description: "Pixels to scroll (default 600)." },
        },
      },
      execute: async (input) => {
        const direction = typeof input.direction === "string" ? input.direction : undefined;
        const amount = typeof input.amount === "number" ? input.amount : undefined;
        return run(
          "browser_scroll",
          () => browserScroll(ctx.memberId, { direction, amount }),
          (result) => `Scrolled ${result.direction} (y=${result.scroll_y})`,
        );
      },
    });

    tools.push({
      name: "browser_wait",
      description:
        "Wait for a number of milliseconds or until a CSS selector appears on the page.",
      parameters: {
        type: "object",
        properties: {
          ms: { type: "number", description: "Milliseconds to wait (max 30000)." },
          selector: { type: "string", description: "Optional CSS selector to wait for." },
        },
      },
      execute: async (input) => {
        const ms = typeof input.ms === "number" ? input.ms : undefined;
        const selector = typeof input.selector === "string" ? input.selector : undefined;
        return run(
          "browser_wait",
          () => browserWait(ctx.memberId, { ms, selector }),
          (result) =>
            result.selector
              ? `Waited for ${result.selector}: ${result.found ? "found" : "timed out"}`
              : `Waited ${result.waited_ms}ms`,
        );
      },
    });

    tools.push({
      name: "browser_close",
      description: "Close the member's browser context and discard its page, cookies, and storage.",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async () =>
        run("browser_close", () => browserClose(ctx.memberId), () => "Closed browser session"),
    });
  }

  if (can(SEARCH)) {
    tools.push({
      name: "browser_web_search",
      description:
        "Search the web and return titles, URLs, and snippets. Use it to discover pages, then open a result with browser_navigate and inspect it with browser_read.",
      parameters: {
        type: "object",
        properties: {
          query: { type: "string", description: "Search query." },
          limit: { type: "number", description: "Max results (default 5, max 10)." },
        },
        required: ["query"],
      },
      execute: async (input) => {
        const query = typeof input.query === "string" ? input.query : "";
        const limit = typeof input.limit === "number" ? input.limit : undefined;
        return run(
          "browser_web_search",
          () => webSearch(ctx.memberId, { query, limit }),
          (result) =>
            `Web search "${result.query}" via ${result.engine || "browser"}: ${result.count} result(s)`,
        );
      },
    });
  }

  if (can(SCREENSHOT)) {
    tools.push({
      name: "browser_screenshot",
      description:
        "Capture a PNG screenshot of the current page, save it in the member workspace under browser/screenshots/, and return a ready-to-display markdown image embed. When showing the screenshot to the user, include the returned `markdown` field verbatim in your reply so the image renders inline in chat.",
      parameters: {
        type: "object",
        properties: {},
      },
      execute: async () =>
        run(
          "browser_screenshot",
          () => browserScreenshot(ctx.memberId),
          (result) => `Saved screenshot ${result.path}`,
        ),
    });
  }

  return tools;
}
