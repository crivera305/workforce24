import type { WorkflowStep } from "../../../../bot/lib/types.js";
import type {
  StepRunContext,
  WorkflowExecuteHelpers,
  WorkflowStepTypeDef,
} from "../../../../bot/lib/app-plugin.js";
import {
  browserNavigate,
  browserRead,
  browserScreenshot,
  type BrowserSnapshot,
} from "./browser.js";
import { webSearch } from "./search.js";

function summarizeSnapshot(snapshot: BrowserSnapshot): string {
  const header = [snapshot.title, snapshot.url].filter(Boolean).join(" — ");
  const body = snapshot.text ? snapshot.text.slice(0, 4_000) : "";
  return [header, body].filter(Boolean).join("\n\n");
}

function requireMemberId(ctx: StepRunContext): string {
  const memberId = ctx.defaultMemberId || "";
  if (!memberId) {
    throw new Error(
      "The Browser workflow step needs a member context. Assign the workflow to a member before running it.",
    );
  }
  return memberId;
}

export const workflowSteps: WorkflowStepTypeDef[] = [
  {
    type: "browser.navigate",
    label: "Browser: navigate",
    description:
      "Open an http(s) URL in the workflow member's browser and wait for it to load.",
    fields: [
      {
        key: "url",
        label: "URL",
        placeholder: "{{input.url}}",
        required: true,
      },
    ],
    outputs: [
      { key: "text", label: "Navigation summary" },
      { key: "url", label: "Final URL" },
      { key: "title", label: "Page title" },
    ],
  },
  {
    type: "browser.read",
    label: "Browser: read page",
    description:
      "Read the current browser page title, URL, visible text, and interactive elements. Optionally navigate to a URL first.",
    fields: [
      {
        key: "url",
        label: "URL to open first (optional)",
        placeholder: "{{input.url}}",
      },
    ],
    outputs: [
      { key: "text", label: "Readable page content" },
      { key: "title", label: "Page title" },
      { key: "url", label: "Page URL" },
      { key: "interactive", label: "Interactive elements JSON" },
      { key: "interactive_count", label: "Interactive element count" },
    ],
  },
  {
    type: "browser.web_search",
    label: "Browser: web search",
    description:
      "Search the web through the bundled browser and return titles, URLs, and snippets.",
    fields: [
      {
        key: "query",
        label: "Search query",
        placeholder: "{{input.query}}",
        required: true,
      },
      { key: "limit", label: "Limit", placeholder: "5", defaultValue: "5" },
    ],
    outputs: [
      { key: "text", label: "Search summary" },
      { key: "count", label: "Result count" },
      { key: "empty", label: "No results" },
      { key: "results", label: "Results JSON" },
      { key: "engine", label: "Search engine" },
      { key: "url", label: "First result URL" },
      { key: "title", label: "First result title" },
      { key: "snippet", label: "First result snippet" },
    ],
  },
  {
    type: "browser.screenshot",
    label: "Browser: screenshot",
    description:
      "Capture a PNG screenshot of the current browser page into the workflow member's workspace.",
    fields: [],
    outputs: [
      { key: "path", label: "Workspace-relative path" },
      { key: "bytes", label: "Bytes" },
      { key: "title", label: "Page title" },
      { key: "url", label: "Page URL" },
      { key: "embed_url", label: "Image URL" },
      { key: "markdown", label: "Markdown image embed" },
      { key: "text", label: "Screenshot summary" },
    ],
  },
];

export async function executeAppWorkflowStep(
  step: WorkflowStep,
  ctx: StepRunContext,
  helpers: WorkflowExecuteHelpers,
): Promise<unknown | undefined> {
  switch (step.type) {
    case "browser.navigate": {
      const memberId = requireMemberId(ctx);
      const url = helpers.configString(step, "url", ctx);
      if (!url) throw new Error("Browser navigate requires a URL.");
      const result = await browserNavigate(memberId, url);
      return {
        ...result,
        text: result.title ? `${result.title}\n${result.url}` : result.url,
      };
    }

    case "browser.read": {
      const memberId = requireMemberId(ctx);
      const url = helpers.configString(step, "url", ctx);
      if (url) await browserNavigate(memberId, url);
      const snapshot = await browserRead(memberId);
      return {
        title: snapshot.title,
        url: snapshot.url,
        text: summarizeSnapshot(snapshot),
        interactive: snapshot.interactive,
        interactive_count: snapshot.interactive.length,
      };
    }

    case "browser.web_search": {
      const memberId = requireMemberId(ctx);
      const query = helpers.configString(step, "query", ctx);
      if (!query) throw new Error("Browser web search requires a query.");
      const limitRaw = helpers.configString(step, "limit", ctx);
      const limit = limitRaw ? Number(limitRaw) : undefined;
      const result = await webSearch(memberId, { query, limit });
      const first = result.results[0];
      return {
        text: result.summary,
        count: result.count,
        empty: result.count === 0,
        results: result.results,
        engine: result.engine,
        url: first?.url ?? "",
        title: first?.title ?? "",
        snippet: first?.snippet ?? "",
      };
    }

    case "browser.screenshot": {
      const memberId = requireMemberId(ctx);
      const result = await browserScreenshot(memberId);
      return {
        ...result,
        text: `Saved screenshot to ${result.path} (${result.bytes} bytes).\n\n${result.markdown}`,
      };
    }

    default:
      return undefined;
  }
}
