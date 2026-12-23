import type { AppRouteContext } from "../../../../bot/lib/app-plugin.js";
import { currentTeamId } from "../../../../bot/lib/paths.js";
import { listSlackChannels } from "../host/slack.js";
import {
  getSlackInboundHealth,
  startSlackInbound,
  startSlackInboundForConfiguredTeams,
} from "../host/slack-inbound.js";
import { validateSlackBotToken } from "../host/credentials.js";
import { readBody, sendJson } from "../../../../ui/http.js";

export function onBoot(): void {
  startSlackInboundForConfiguredTeams();
}

export function onTeamSecretsUpdated(teamId: string): void {
  // Start Socket Mode once both Slack tokens exist (idempotent).
  startSlackInbound(teamId);
}

export async function handleTeamRoute({ req, res, pathname }: AppRouteContext): Promise<boolean> {
    if (req.method === "POST" && pathname === "/api/team-settings/secrets/slack/validate") {
      const body = (await readBody(req)) as { SLACK_BOT_TOKEN?: string };
      const result = await validateSlackBotToken(body.SLACK_BOT_TOKEN);
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    if (req.method === "GET" && pathname === "/api/slack/status") {
      try {
        const health = await getSlackInboundHealth(currentTeamId());
        sendJson(res, 200, health);
      } catch (err) {
        sendJson(res, 200, {
          teamId: currentTeamId(),
          level: "down",
          ok: false,
          connected: false,
          hasBotToken: false,
          hasAppToken: false,
          botUserId: null,
          lastHelloAt: null,
          lastEventAt: null,
          lastError: err instanceof Error ? err.message : String(err),
          filesRead: null,
          filesWrite: null,
          detail: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    if (req.method === "GET" && pathname === "/api/slack/channels") {
      try {
        const raw = await listSlackChannels();
        const channels = raw
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((c) => ({
            id: c.id,
            name: c.name,
            label: `#${c.name}${c.is_private ? " (private)" : ""}`,
            value: `#${c.name}`,
            is_private: c.is_private,
            is_member: c.is_member,
          }));
        sendJson(res, 200, { channels });
      } catch (err) {
        sendJson(res, 200, {
          channels: [],
          error: err instanceof Error ? err.message : String(err),
        });
      }
      return true;
    }

    return false;
}
