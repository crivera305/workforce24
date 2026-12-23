import { prompt } from "@grok/agent-sdk";
import { defineTool } from "@grok/agent-sdk/tools";
import * as z from "zod/v4";
import { createMember } from "../lib/team.js";
import { assertTeamPresent } from "../lib/paths.js";
import { MEMBER_LANGUAGE_IDS } from "../lib/member-language.js";
import { DEFAULT_PROVIDER_ID, PROVIDER_IDS } from "../lib/providers.js";

export default defineTool({
  description: prompt`
    Create a new AI member directory in the current team.
    Pass template to copy a shared catalog member (instructions, permissions,
    assigned skills). Skills listed must already exist in the catalog or this team.
  `,
  inputSchema: z
    .object({
      id: z.string().min(1),
      name: z.string().min(1).optional(),
      description: z.string().min(1).optional(),
      provider: z.enum(PROVIDER_IDS).optional(),
      language: z.enum(MEMBER_LANGUAGE_IDS).optional(),
      model: z.string().min(1).default("auto"),
      autonomous: z.boolean().optional(),
      skills: z.array(z.string()).optional(),
      template: z.string().min(1).optional(),
    })
    .strict()
    .refine(
      (input) => Boolean(input.template) || Boolean(input.name && input.description),
      {
        message: "name and description are required unless template is set",
      },
    ),
  effect: "write",
  dryRunResult: (input) => ({
    created: false,
    member: {
      id: input.id,
      name: input.name ?? input.template ?? input.id,
      description: input.description ?? "",
      provider: input.provider ?? DEFAULT_PROVIDER_ID,
      language: input.language ?? "en",
      model: input.model,
      delegation: { autonomous: input.autonomous ?? false },
      skills: input.skills ?? [],
      template: input.template,
    },
  }),
  async execute(input) {
    assertTeamPresent();
    const member = await createMember({
      id: input.id,
      name: input.name ?? "",
      description: input.description ?? "",
      provider: input.provider,
      language: input.language,
      model: input.model,
      autonomous: input.autonomous,
      skills: input.skills,
      template: input.template,
    });
    return { created: true, member };
  },
});
