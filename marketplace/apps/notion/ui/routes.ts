import {
  appendNotionContent,
  createNotionPage,
  formatNotionDatabaseQuery,
  formatNotionPageDetail,
  formatNotionSearchResults,
  getNotionDatabase,
  getNotionPage,
  queryNotionDatabase,
  searchNotion,
} from "../host/notion.js";
import { validateNotionToken } from "../host/credentials.js";
import {
  ensureNotionMemoryProvisioned,
  getNotionMemoryOverview,
} from "../host/memory.js";
import { getNotionKnowledgeGraph } from "../host/graph.js";
import {
  ensureNotionDestination,
  trackNotionProvisioning,
} from "../host/provision.js";
import { withTeam } from "../../../../bot/lib/paths.js";
import { isAppEnabled, resolveSecret } from "../../../../bot/lib/team-settings.js";
import { readBody, safeErrorMessage, sendJson } from "../../../../ui/http.js";
import type { IntegrationRoutePlugin } from "../../../../ui/routes/integrations/registry.js";

const notionPlugin: IntegrationRoutePlugin = {
  id: "notion",

  onTeamSecretsUpdated(teamId: string) {
    // Auto-provision the Notion workspace, knowledge database, and memory pages
    // whenever the team connects or updates its Notion token (in the background
    // so saving settings stays fast).
    const task = withTeam(teamId, async () => {
      if (!isAppEnabled("notion") || !resolveSecret("NOTION_API_TOKEN")?.trim()) return;
      await ensureNotionMemoryProvisioned({ includeMembers: true });
    }).catch(() => undefined);
    trackNotionProvisioning(task);
  },

  async handleTeamRoute({ req, res, pathname, url }) {
    if (req.method === "POST" && pathname === "/api/team-settings/secrets/notion/validate") {
      const body = (await readBody(req)) as { NOTION_API_TOKEN?: string };
      const result = await validateNotionToken(body.NOTION_API_TOKEN);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/notion/search") {
      try {
        const query = url.searchParams.get("q") ?? undefined;
        const type = url.searchParams.get("type") ?? undefined;
        const limit = Number(url.searchParams.get("limit") || 25) || 25;
        const result = await searchNotion({ query, type, limit });
        sendJson(res, 200, {
          query: result.query,
          count: result.count,
          results: result.results,
          pages: result.pages,
          databases: result.databases,
          text: formatNotionSearchResults(result),
        });
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/notion/memory") {
      try {
        const memberId = (url.searchParams.get("member_id") || "").trim() || undefined;
        const overview = await getNotionMemoryOverview({ memberId });
        sendJson(res, 200, overview);
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/notion/graph") {
      try {
        const memberId = (url.searchParams.get("member_id") || "").trim() || undefined;
        const graph = await getNotionKnowledgeGraph({ memberId });
        sendJson(res, 200, graph);
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/notion/provision") {
      try {
        const result = await ensureNotionMemoryProvisioned({ includeMembers: true });
        sendJson(res, result.ok ? 200 : 400, result);
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/notion/database") {
      const explicitDatabase = (url.searchParams.get("database_id") || "").trim();
      const databaseValue = explicitDatabase || resolveSecret("NOTION_DATABASE_ID")?.trim() || "";
      if (!databaseValue) {
        sendJson(res, 200, {
          database_id: null,
          database: null,
          count: 0,
          pages: [],
          has_more: false,
        });
        return true;
      }
      try {
        const [database, query] = await Promise.all([
          getNotionDatabase(databaseValue),
          queryNotionDatabase(databaseValue, { limit: 25 }),
        ]);
        sendJson(res, 200, {
          database_id: query.database_id,
          database,
          count: query.count,
          pages: query.pages,
          has_more: query.has_more,
          text: formatNotionDatabaseQuery(query),
        });
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    if (req.method === "POST" && pathname === "/api/notion/pages") {
      try {
        const body = (await readBody(req)) as {
          title?: string;
          content?: string;
          database_id?: string;
          parent_page_id?: string;
        };
        const title = typeof body.title === "string" ? body.title.trim() : "";
        if (!title) {
          sendJson(res, 400, { error: "Page title is required." });
          return true;
        }
        const explicitDatabase = typeof body.database_id === "string" ? body.database_id.trim() : "";
        const explicitParent = typeof body.parent_page_id === "string" ? body.parent_page_id.trim() : "";
        if (!explicitDatabase && !explicitParent) await ensureNotionDestination();
        const page = await createNotionPage({
          title,
          content: typeof body.content === "string" ? body.content : "",
          databaseId: explicitDatabase || undefined,
          parentPageId: explicitParent || undefined,
        });
        sendJson(res, 201, { page });
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    const appendMatch = pathname.match(/^\/api\/notion\/pages\/([A-Za-z0-9-]+)\/append$/);
    if (req.method === "POST" && appendMatch) {
      try {
        const body = (await readBody(req)) as { content?: string };
        const content = typeof body.content === "string" ? body.content : "";
        if (!content.trim()) {
          sendJson(res, 400, { error: "Note content is required." });
          return true;
        }
        const result = await appendNotionContent(appendMatch[1], content);
        sendJson(res, 200, result);
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    const pageMatch = pathname.match(/^\/api\/notion\/pages\/([A-Za-z0-9-]+)$/);
    if (req.method === "GET" && pageMatch) {
      try {
        const page = await getNotionPage(pageMatch[1]);
        sendJson(res, 200, { page, text: formatNotionPageDetail(page) });
      } catch (err) {
        sendJson(res, 400, { error: safeErrorMessage(err) });
      }
      return true;
    }

    return false;
  },
};

export default notionPlugin;
