import { listHubSpotTicketPipelines } from "../host/hubspot.js";
import { validateHubSpotAccessToken } from "../host/credentials.js";
import { readBody, sendJson } from "../../../../ui/http.js";
import type { IntegrationRoutePlugin } from "../../../../ui/routes/integrations/registry.js";

const hubspotPlugin: IntegrationRoutePlugin = {
  id: "hubspot",

  async handleTeamRoute({ req, res, pathname }) {
    if (req.method === "POST" && pathname === "/api/team-settings/secrets/hubspot/validate") {
      const body = (await readBody(req)) as { HUBSPOT_ACCESS_TOKEN?: string };
      const result = await validateHubSpotAccessToken(body.HUBSPOT_ACCESS_TOKEN);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/hubspot/ticket-stages") {
      try {
        const pipelines = await listHubSpotTicketPipelines();
        const stages = pipelines.flatMap((p) =>
          p.stages.map((s) => ({
            label: s.label,
            id: s.id,
            pipeline: p.label,
            value: s.label,
          })),
        );
        sendJson(res, 200, { stages });
      } catch (err) {
        sendJson(res, 200, {
          stages: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    return false;
  },
};

export default hubspotPlugin;
