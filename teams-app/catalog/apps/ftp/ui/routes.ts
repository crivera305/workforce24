import {
  readMemberFtpPublicSettings,
  saveMemberFtpSettings,
  validateFtpSettings,
} from "../host/ftp-app.js";
import { getMemberDetail } from "../../../../bot/lib/team.js";
import { readBody, sendJson } from "../../../../ui/http.js";
import type { IntegrationRoutePlugin } from "../../../../ui/routes/integrations/registry.js";

const ftpPlugin: IntegrationRoutePlugin = {
  id: "ftp",

  async handleTeamRoute({ req, res, pathname }) {
    if (req.method === "POST" && pathname === "/api/team-settings/secrets/ftp/validate") {
      const body = (await readBody(req)) as {
        FTP_HOST?: string;
        FTP_PORT?: string;
        FTP_USER?: string;
        FTP_PASSWORD?: string;
        FTP_ROOT?: string;
        FTP_SECURE?: string;
      };
      const result = await validateFtpSettings({
        host: body.FTP_HOST,
        port: body.FTP_PORT,
        user: body.FTP_USER,
        password: body.FTP_PASSWORD,
        root: body.FTP_ROOT,
        secure: body.FTP_SECURE,
      });
      sendJson(res, result.ok ? 200 : 400, result);
      return true;
    }

    const memberFtpValidateMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/ftp\/validate$/,
    );
    if (req.method === "POST" && memberFtpValidateMatch) {
      const memberId = memberFtpValidateMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as {
        host?: string;
        port?: string;
        user?: string;
        password?: string;
        root?: string;
        secure?: string;
      };
      const result = await validateFtpSettings(
        {
          host: body.host,
          port: body.port,
          user: body.user,
          password: body.password,
          root: body.root,
          secure: body.secure,
        },
        memberId,
      );
      sendJson(res, 200, result);
      return true;
    }

    const memberFtpMatch = pathname.match(
      /^\/api\/members\/([a-z0-9]+(?:-[a-z0-9]+)*)\/apps\/ftp$/,
    );
    if (req.method === "GET" && memberFtpMatch) {
      const memberId = memberFtpMatch[1];
      getMemberDetail(memberId);
      sendJson(res, 200, readMemberFtpPublicSettings(memberId));
      return true;
    }
    if (req.method === "PUT" && memberFtpMatch) {
      const memberId = memberFtpMatch[1];
      getMemberDetail(memberId);
      const body = (await readBody(req)) as {
        host?: string;
        port?: string | number;
        user?: string;
        password?: string;
        root?: string;
        secure?: string;
      };
      const saved = saveMemberFtpSettings(memberId, body);
      sendJson(res, 200, saved);
      return true;
    }

    return false;
  },
};

export default ftpPlugin;
