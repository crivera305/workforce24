import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { assertNoSecretsInConfig, redactSecrets } from "./app-credentials.js";
import { runCursorToolChat } from "./cursor-chat.js";
import { resolvePiModel } from "./harness/pi-model.js";
import {
  buildPiPrompt,
  createPiSession,
  promptPiSession,
  readPiSessionReply,
  type PiToolSpec,
} from "./harness/pi-session.js";
import { resolveLocalChatTarget } from "./local-backends.js";
import { defaultModelForProvider, normalizeProvider } from "./models.js";
import { PROVIDER_IDS } from "./providers.js";
import {
  assignMemberApp,
  assignMemberSkill,
  createMember,
  createWorkflow,
  listApps,
  listMemberTemplates,
  listMembers,
  listSkills,
  listWorkflows,
  memberExists,
  readApp,
  readWorkflow,
  updateMember,
  updateWorkflow,
  workflowExists,
} from "./team.js";
import {
  getDefaultProvider,
  getProviderRuntimeSettings,
  listConfiguredEnabledProviders,
  listEnabledApps,
  listEnabledProviders,
  readTeam,
  updateTeam,
} from "./team-settings.js";
import { teamPaths } from "./paths.js";
import type { ModelProvider } from "./types.js";
import { runWorkflowSteps, testWorkflowStep, workflowStepTypes } from "./workflow-steps.js";

const SESSION_ID_RE = /^[a-z0-9-]+$/i;

export type BuilderQuestionOption = {
  id: string;
  label: string;
};

export type BuilderQuestion = {
  id: string;
  prompt: string;
  type: "single" | "multi" | "text";
  options?: BuilderQuestionOption[];
  placeholder?: string;
};

export type BuilderPendingQuestions = {
  title: string;
  questions: BuilderQuestion[];
};

export type BuilderTestResult = {
  kind: "workflow";
  id: string;
  ok: boolean;
  summary: string;
  at: string;
};

export type ToolCallTrace = {
  name: string;
  input: Record<string, unknown>;
  ok: boolean;
  output: unknown;
};

export type BuilderMessage = {
  role: "user" | "assistant";
  content: string;
  at: string;
  tool_calls?: ToolCallTrace[];
};

export type BuilderSession = {
  id: string;
  title: string;
  provider: ModelProvider;
  created_at: string;
  updated_at: string;
  messages: BuilderMessage[];
  pending_questions: BuilderPendingQuestions | null;
  artifacts: {
    members: string[];
    workflows: string[];
  };
  test_results: BuilderTestResult[];
};

export type BuilderSessionSummary = {
  id: string;
  title: string;
  provider: ModelProvider;
  created_at: string;
  updated_at: string;
  message_count: number;
  artifacts: BuilderSession["artifacts"];
};

function builderSessionsDir(): string {
  const dir = join(teamPaths().runtimeRoot, "builder-sessions");
  mkdirSync(dir, { recursive: true });
  return dir;
}

function sessionPath(id: string): string {
  const clean = String(id || "").trim();
  if (!SESSION_ID_RE.test(clean)) throw new Error(`Invalid builder session id "${id}".`);
  return join(builderSessionsDir(), `${clean}.json`);
}

function writeSession(session: BuilderSession): BuilderSession {
  const path = sessionPath(session.id);
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  writeFileSync(tmp, JSON.stringify(session, null, 2) + "\n", { encoding: "utf8", mode: 0o600 });
  renameSync(tmp, path);
  return session;
}

export function listBuilderSessions(): BuilderSessionSummary[] {
  const dir = builderSessionsDir();
  if (!existsSync(dir)) return [];
  const out: BuilderSessionSummary[] = [];
  for (const file of readdirSync(dir)) {
    if (!file.endsWith(".json")) continue;
    try {
      const raw = JSON.parse(readFileSync(join(dir, file), "utf8")) as BuilderSession;
      if (!raw?.id) continue;
      out.push({
        id: raw.id,
        title: raw.title || "Untitled build",
        provider: raw.provider || getDefaultProvider(),
        created_at: raw.created_at,
        updated_at: raw.updated_at,
        message_count: Array.isArray(raw.messages) ? raw.messages.length : 0,
        artifacts: raw.artifacts || { members: [], workflows: [] },
      });
    } catch (err) {
      // skip corrupt session, but leave a trace for diagnosis
      console.warn(
        `[builder] skipping corrupt session ${file}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }
  return out.sort((a, b) => (b.updated_at || "").localeCompare(a.updated_at || ""));
}

export function getBuilderSession(id: string): BuilderSession {
  const path = sessionPath(id);
  if (!existsSync(path)) throw new Error(`Unknown builder session "${id}".`);
  return JSON.parse(readFileSync(path, "utf8")) as BuilderSession;
}

export function createBuilderSession(input?: {
  title?: string;
  provider?: string;
}): BuilderSession {
  const now = new Date().toISOString();
  const enabled = listEnabledProviders();
  const configured = listConfiguredEnabledProviders();
  let provider: ModelProvider;
  if (input?.provider && input.provider.trim()) {
    const requested = normalizeProvider(input.provider);
    if (!enabled.includes(requested)) {
      throw new Error(
        `AI provider "${requested}" is disabled in Team Settings. Enabled providers: ${enabled.join(", ")}.`,
      );
    }
    provider = requested;
  } else {
    const def = getDefaultProvider();
    provider = configured.includes(def) ? def : enabled.includes(def) ? def : configured[0] || enabled[0] || def;
  }

  const session: BuilderSession = {
    id: `bld-${randomUUID().slice(0, 8)}`,
    title: input?.title?.trim() || "New Teams Build",
    provider,
    created_at: now,
    updated_at: now,
    messages: [],
    pending_questions: null,
    artifacts: { members: [], workflows: [] },
    test_results: [],
  };
  return writeSession(session);
}

export function deleteBuilderSession(id: string): { deleted: true; id: string } {
  const path = sessionPath(id);
  if (!existsSync(path)) throw new Error(`Unknown builder session "${id}".`);
  rmSync(path, { force: true });
  return { deleted: true, id };
}

function addUnique(list: string[], id: string): void {
  if (!list.includes(id)) list.push(id);
}

function buildSystemPrompt(): string {
  const team = readTeam();
  const stepTypes = workflowStepTypes().map((s) => `${s.type} (${s.label})`).join(", ");

  return [
    `You are the in-app Teams Builder for team "${team.name}" (${team.id}).`,
    "Your job is to interview the user, design and create shareable configuration (team members and workflows), and verify everything end-to-end — all 100% inside the app with zero external IDE needed.",
    "",
    "## STRICT SECURITY & ARCHITECTURE INVARIANTS",
    "1. **Config vs. Runtime separation is mandatory**:",
    "   - Shareable config (`member.yaml`, `instructions.md`, `workflow.yaml`, `team.yaml`) MUST NEVER contain API keys, tokens, passwords, or signing secrets.",
    "   - Actual credentials live ONLY in the private state directory (`<state root>/team/<id>/secrets.json`, team scope) or per-member runtime credential files.",
    "2. **NEVER ask the user to paste API keys, tokens, or passwords in chat.**",
    "   - Direct them to Team Settings → Apps / Member → Apps so credentials are stored in runtime storage.",
    "3. **Inspect before inventing**: Call `get_team_overview` first to see existing members, workflows, enabled apps, and available apps.",
    "4. **Ask concise structured questions first**: When the user starts with a broad request (e.g. 'build a support agent'), call `ask_questions` with 2–4 crisp questions (prefer clickable `single`/`multi` options with sensible choices) covering role/goals, apps, triggers/outputs, and autonomy before creating artifacts.",
    "5. **Create complete, valid artifacts**:",
    "   - Use `create_or_update_member` with clear, actionable `instructions` tailored to the user's answers and assign the relevant enabled apps.",
    "   - Use `create_or_update_workflow` using ONLY registered step types: " + stepTypes + ".",
    '   - Workflow names MUST follow "<App>: <Action>" using a real app display name (for example "HubSpot: Create Ticket" or "GitHub: Vulnerability Check"), or "Team: <Action>" for workflows that use only core steps and are not tied to an app.',
    "6. **Verify and self-heal**: Call `test_workflow_step` or `run_workflow`. If a test fails, read the error, fix the config, and retest.",
    "",
    "Keep replies concise, structured, and action-oriented.",
  ].join("\n");
}

const BUILDER_TOOLS: Array<{
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}> = [
  {
    name: "get_team_overview",
    description:
      "Read the team's current shareable configuration (members, workflows, enabled apps, catalog apps, step types). Never returns secret values.",
    parameters: { type: "object", properties: {} },
  },
  {
    name: "ask_questions",
    description:
      "Present 1 to 5 structured onboarding questions as clickable cards in the Builder UI, then pause for the user's answers.",
    parameters: {
      type: "object",
      properties: {
        title: { type: "string", description: "Short heading for the question card." },
        questions: {
          type: "array",
          items: {
            type: "object",
            properties: {
              id: { type: "string" },
              prompt: { type: "string" },
              type: { type: "string", enum: ["single", "multi", "text"] },
              placeholder: { type: "string" },
              options: {
                type: "array",
                items: {
                  type: "object",
                  properties: {
                    id: { type: "string" },
                    label: { type: "string" },
                  },
                  required: ["id", "label"],
                },
              },
            },
            required: ["id", "prompt", "type"],
          },
        },
      },
      required: ["title", "questions"],
    },
  },
  {
    name: "create_or_update_member",
    description:
      "Create or update a team member under team/<id>/member/<id>/ with shareable AGENTS.md, member.yaml, instructions.md, and enabled app/skill assignments.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Lowercase kebab-case member id (e.g. support-triage)." },
        name: { type: "string" },
        description: { type: "string" },
        instructions: { type: "string", description: "Tailored markdown persona & operating instructions." },
        provider: { type: "string", enum: [...PROVIDER_IDS] },
        model: { type: "string" },
        autonomous: { type: "boolean" },
        apps: { type: "array", items: { type: "string" } },
        skills: { type: "array", items: { type: "string" } },
      },
      required: ["id", "name", "description", "instructions"],
    },
  },
  {
    name: "create_or_update_workflow",
    description:
      "Create a new workflow or update an existing workflow under team/<id>/workflows/<id>/workflow.yaml. Validates all step types, rejects any literal secrets, and requires names in the format \"<App>: <Action>\" using an app display name, or \"Team: <Action>\" for app-less workflows (for example \"HubSpot: Create Ticket\").",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Existing workflow id to update; omit to create a new workflow." },
        name: { type: "string", description: "Workflow display name as \"<App>: <Action>\" using an app display name, or \"Team: <Action>\" for app-less workflows, e.g. \"HubSpot: Create Ticket\"." },
        description: { type: "string" },
        members: { type: "array", items: { type: "string" } },
        inputs: {
          type: "array",
          items: {
            type: "object",
            properties: {
              key: { type: "string" },
              label: { type: "string" },
              required: { type: "boolean" },
              placeholder: { type: "string" },
            },
            required: ["key"],
          },
        },
        steps: {
          type: "array",
          items: {
            type: "object",
            properties: {
              name: { type: "string" },
              type: { type: "string" },
              config: { type: "object" },
            },
            required: ["name", "type", "config"],
          },
        },
      },
      required: ["name", "steps"],
    },
  },
  {
    name: "test_workflow_step",
    description: "Run one step of a workflow with sample input to validate templates and wiring.",
    parameters: {
      type: "object",
      properties: {
        workflow_id: { type: "string" },
        step_index: { type: "number", description: "1-based step index (e.g. 1)." },
        input: { type: "object" },
        member_id: { type: "string" },
      },
      required: ["workflow_id", "step_index"],
    },
  },
  {
    name: "run_workflow",
    description: "Execute a workflow end-to-end with sample inputs and return per-step pass/fail outcomes.",
    parameters: {
      type: "object",
      properties: {
        workflow_id: { type: "string" },
        member_id: { type: "string" },
        input: { type: "object" },
      },
      required: ["workflow_id"],
    },
  },
];

async function executeBuilderTool(
  session: BuilderSession,
  name: string,
  input: Record<string, unknown>,
): Promise<{ ok: boolean; output: unknown; pauseTurn?: boolean; assistantMessage?: string }> {
  try {
    if (name === "get_team_overview") {
      const team = readTeam();
      return {
        ok: true,
        output: {
          team: {
            id: team.id,
            name: team.name,
            default_provider: team.settings?.default_provider,
            enabled_apps: listEnabledApps(),
          },
          members: listMembers().map((m) => ({
            id: m.id,
            name: m.name,
            description: m.description,
            apps: m.apps,
            skills: m.skills,
          })),
          workflows: listWorkflows().map((w) => ({
            id: w.id,
            name: w.name,
            members: w.members,
            step_count: (w.steps || []).length,
          })),
          available_apps: listApps().map((a) => ({
            id: a.id,
            name: a.name,
            source: a.source,
            tools: a.tools,
          })),
          skills: listSkills().map((s) => ({ id: s.id, name: s.name })),
          member_templates: listMemberTemplates().map((t) => ({ id: t.id, name: t.name })),
          workflow_step_types: workflowStepTypes().map((s) => ({
            type: s.type,
            label: s.label,
            fields: s.fields.map((f) => ({ key: f.key, required: Boolean(f.required) })),
          })),
        },
      };
    }

    if (name === "ask_questions") {
      const title = String(input.title || "A few quick questions").trim();
      const rawQuestions = Array.isArray(input.questions) ? input.questions : [];
      const questions: BuilderQuestion[] = rawQuestions
        .map((q, idx) => {
          const obj = q && typeof q === "object" ? (q as Record<string, unknown>) : {};
          const prompt = String(obj.prompt || "").trim();
          if (!prompt) return null;
          const qType = obj.type === "multi" || obj.type === "text" ? obj.type : "single";
          const options = Array.isArray(obj.options)
            ? obj.options
                .map((opt, optIdx) => {
                  const o = opt && typeof opt === "object" ? (opt as Record<string, unknown>) : {};
                  const label = String(o.label || o.id || "").trim();
                  if (!label) return null;
                  return { id: String(o.id || `opt-${optIdx + 1}`).trim(), label };
                })
                .filter((x): x is BuilderQuestionOption => x !== null)
            : undefined;
          return {
            id: String(obj.id || `q-${idx + 1}`).trim(),
            prompt,
            type: qType,
            ...(options && options.length > 0 ? { options } : {}),
            ...(typeof obj.placeholder === "string" && obj.placeholder.trim()
              ? { placeholder: obj.placeholder.trim() }
              : {}),
          };
        })
        .filter((x): x is BuilderQuestion => x !== null);

      if (questions.length === 0) {
        return { ok: false, output: { error: "questions must include at least one valid question." } };
      }

      session.pending_questions = { title, questions };
      return {
        ok: true,
        pauseTurn: true,
        assistantMessage: `I have ${questions.length} quick question${questions.length === 1 ? "" : "s"} before I generate your member and workflows:`,
        output: { presented: true, count: questions.length },
      };
    }

    if (name === "create_or_update_member") {
      const id = String(input.id || "").trim();
      const memberName = String(input.name || "").trim();
      const description = String(input.description || "").trim();
      const instructions = String(input.instructions || "").trim();

      assertNoSecretsInConfig({ name: memberName, description, instructions }, `member "${id}"`);

      const provider = input.provider ? normalizeProvider(input.provider) : getDefaultProvider();
      const model = String(input.model || "").trim() || defaultModelForProvider(provider);
      const requestedApps = Array.isArray(input.apps)
        ? [...new Set(input.apps.map(String).map((s) => s.trim()).filter(Boolean))]
        : [];
      const requestedSkills = Array.isArray(input.skills)
        ? [...new Set(input.skills.map(String).map((s) => s.trim()).filter(Boolean))]
        : [];

      // Ensure requested apps are enabled on the team before assigning.
      if (requestedApps.length > 0) {
        const team = readTeam();
        const enabled = new Set(team.settings?.enabled_apps ?? []);
        let changed = false;
        for (const appId of requestedApps) {
          if (readApp(appId) && !enabled.has(appId)) {
            enabled.add(appId);
            changed = true;
          }
        }
        if (changed) {
          updateTeam({ settings: { enabled_apps: [...enabled] } });
        }
      }

      let member;
      if (memberExists(id)) {
        member = await updateMember(id, {
          name: memberName || undefined,
          description: description || undefined,
          provider,
          model,
          autonomous: typeof input.autonomous === "boolean" ? input.autonomous : undefined,
          instructions: instructions || undefined,
        });
      } else {
        member = await createMember({
          id,
          name: memberName,
          description,
          provider,
          model,
          autonomous: Boolean(input.autonomous),
          apps: [],
          skills: [],
        });
        if (instructions) {
          member = await updateMember(id, { instructions });
        }
      }

      for (const appId of requestedApps) {
        const appSummary = readApp(appId);
        if (!appSummary) continue;
        assignMemberApp(id, appId, {
          tools: appSummary.tools,
          procedures: appSummary.procedures,
        });
      }
      for (const skillId of requestedSkills) {
        try {
          assignMemberSkill(id, skillId);
        } catch (err) {
          // ignore unknown optional skill, but leave a trace for diagnosis
          console.warn(
            `[builder] skipping optional skill ${skillId} for member ${id}: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
      }

      addUnique(session.artifacts.members, id);
      return {
        ok: true,
        output: {
          saved: true,
          member_id: id,
          name: member.name,
          apps: requestedApps,
          config_path: `team/${readTeam().id}/member/${id}/member.yaml`,
        },
      };
    }

    if (name === "create_or_update_workflow") {
      const wfId = typeof input.id === "string" && input.id.trim() ? input.id.trim() : "";
      const wfName = String(input.name || "").trim();
      const description = String(input.description || "").trim();
      const members = Array.isArray(input.members)
        ? [...new Set(input.members.map(String).map((s) => s.trim()).filter(Boolean))]
        : [];
      const inputs = Array.isArray(input.inputs) ? input.inputs : [];
      const steps = Array.isArray(input.steps) ? input.steps : [];

      const workflow =
        wfId && workflowExists(wfId)
          ? updateWorkflow(wfId, { name: wfName, description, members, inputs, steps })
          : createWorkflow({ name: wfName, description, members, inputs, steps });

      addUnique(session.artifacts.workflows, workflow.id);
      return {
        ok: true,
        output: {
          saved: true,
          workflow_id: workflow.id,
          name: workflow.name,
          step_count: (workflow.steps || []).length,
          config_path: `team/${readTeam().id}/workflows/${workflow.id}/workflow.yaml`,
        },
      };
    }

    if (name === "test_workflow_step") {
      const workflowId = String(input.workflow_id || "").trim();
      const stepIndex = Math.max(1, Number(input.step_index) || 1);
      const stepId = `step-${stepIndex}`;
      const runInput =
        input.input && typeof input.input === "object" && !Array.isArray(input.input)
          ? (input.input as Record<string, unknown>)
          : {};
      const memberId = typeof input.member_id === "string" && input.member_id.trim() ? input.member_id.trim() : null;

      const res = await testWorkflowStep({
        workflowId,
        stepId,
        input: runInput,
        executingMemberId: memberId,
      });
      session.test_results.unshift({
        kind: "workflow",
        id: workflowId,
        ok: res.ok,
        summary: res.ok ? `${workflowId} ${stepId} passed (${res.duration_ms}ms)` : res.error || "Step failed",
        at: new Date().toISOString(),
      });
      session.test_results = session.test_results.slice(0, 20);
      return {
        ok: res.ok,
        output: {
          ok: res.ok,
          step_id: res.step_id,
          type: res.type,
          duration_ms: res.duration_ms,
          output: res.output,
          error: res.error ? redactSecrets(res.error) : undefined,
        },
      };
    }

    if (name === "run_workflow") {
      const workflowId = String(input.workflow_id || "").trim();
      const wf = readWorkflow(workflowId);
      const memberId =
        typeof input.member_id === "string" && input.member_id.trim()
          ? input.member_id.trim()
          : wf.members[0] || undefined;
      const runInput =
        input.input && typeof input.input === "object" && !Array.isArray(input.input)
          ? (input.input as Record<string, unknown>)
          : {};

      const run = await runWorkflowSteps({
        workflowId: wf.id,
        input: runInput,
        executingMemberId: memberId,
      });
      const failedStepId = run.results.find((r) => !r.ok)?.step_id ?? null;
      session.test_results.unshift({
        kind: "workflow",
        id: workflowId,
        ok: run.ok,
        summary: run.ok
          ? `${workflowId} passed (${run.results.length} steps)`
          : `${workflowId} failed at ${failedStepId || "unknown"}`,
        at: new Date().toISOString(),
      });
      session.test_results = session.test_results.slice(0, 20);
      return {
        ok: run.ok,
        output: {
          ok: run.ok,
          failed_step_id: failedStepId,
          blocked: run.blocked,
          steps: run.results.map((r) => ({
            step_id: r.step_id,
            type: r.type,
            ok: r.ok,
            duration_ms: r.duration_ms,
            error: r.error ? redactSecrets(r.error) : undefined,
          })),
        },
      };
    }

    return { ok: false, output: { error: `Unknown builder tool "${name}".` } };
  } catch (err) {
    const message = redactSecrets(err instanceof Error ? err.message : String(err));
    return { ok: false, output: { error: message } };
  }
}

const BUILDER_RUN_TIMEOUT_MS = Number(process.env.AGENT_BUILDER_RUN_TIMEOUT_MS) || 180_000;

/**
 * Run one Builder turn through the unified agent runtime: Pi for non-Cursor
 * providers, the native Cursor Agent adapter for Cursor.
 */
async function runBuilderTurn(args: {
  provider: ModelProvider;
  model: string;
  system: string;
  history: Array<{ role: "user" | "assistant"; content: string }>;
  userMessage: string;
  executeTool: (
    name: string,
    input: Record<string, unknown>,
  ) => Promise<{ ok: boolean; output: unknown; pauseTurn?: boolean; assistantMessage?: string }>;
}): Promise<{ reply: string; tool_calls: ToolCallTrace[] }> {
  if (args.provider === "cursor") {
    const result = await runCursorToolChat({
      model: args.model,
      system: args.system,
      history: args.history,
      userMessage: args.userMessage,
      label: "AI Builder",
      tools: BUILDER_TOOLS.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
        execute: async (input) => {
          const res = await args.executeTool(tool.name, input);
          return {
            ok: res.ok,
            output: res.output,
            ...(res.pauseTurn
              ? {
                  modelContent:
                    "Questions have been presented to the user. End your turn now with a brief message; wait for the user's answers.",
                }
              : {}),
          };
        },
      })),
    });
    return { reply: result.reply, tool_calls: result.toolCalls };
  }

  const traces: ToolCallTrace[] = [];
  let resolvedModel = args.model;
  let baseUrl: string | undefined;
  if (args.provider === "local") {
    const target = await resolveLocalChatTarget({ model: args.model });
    resolvedModel = target.model;
    baseUrl = target.baseUrl;
  }

  const resolved = await resolvePiModel({
    provider: args.provider,
    model: resolvedModel,
    baseUrl,
  });
  const workspaceDir = mkdtempSync(join(tmpdir(), "teams-builder-"));
  let sessionHandle: Awaited<ReturnType<typeof createPiSession>> | null = null;
  try {
    const tools: PiToolSpec[] = BUILDER_TOOLS.map((tool) => ({
      name: tool.name,
      description: tool.description,
      parameters: tool.parameters,
      execute: async (input) => {
        const res = await args.executeTool(tool.name, input);
        traces.push({ name: tool.name, input, ok: res.ok, output: res.output });
        return {
          text: JSON.stringify(res.output ?? { ok: res.ok }),
          isError: !res.ok,
          ...(res.pauseTurn ? { terminate: true } : {}),
        };
      },
    }));
    sessionHandle = await createPiSession(resolved, {
      workspaceDir,
      systemPrompt: args.system,
      includeWorkspaceTools: false,
      tools,
    });
    const prompt = buildPiPrompt({
      history: args.history,
      userMessage: args.userMessage,
      memberName: "Assistant",
    });
    await promptPiSession(sessionHandle.session, prompt, {
      timeoutMs: BUILDER_RUN_TIMEOUT_MS,
      label: "AI Builder",
    });
    const { reply } = readPiSessionReply(sessionHandle.session);
    return { reply, tool_calls: traces };
  } finally {
    try {
      sessionHandle?.dispose();
    } catch {
      // ignore
    }
    try {
      rmSync(workspaceDir, { recursive: true, force: true });
    } catch {
      // ignore
    }
    resolved.cleanup();
  }
}

export async function sendBuilderMessage(args: {
  sessionId: string;
  message: string;
  provider?: string;
}): Promise<{ session: BuilderSession; reply: string; tool_calls: ToolCallTrace[] }> {
  const session = getBuilderSession(args.sessionId);
  const text = String(args.message || "").trim();
  if (!text) throw new Error("message is required");

  // Guardrail: reject users accidentally pasting raw secret tokens into chat history.
  assertNoSecretsInConfig(text, "builder chat message");

  if (args.provider && args.provider.trim()) {
    const requested = normalizeProvider(args.provider);
    const enabled = listEnabledProviders();
    if (!enabled.includes(requested)) {
      throw new Error(
        `AI provider "${requested}" is disabled in Team Settings. Enabled providers: ${enabled.join(", ")}.`,
      );
    }
    session.provider = requested;
  } else if (!listEnabledProviders().includes(session.provider)) {
    session.provider = getDefaultProvider();
  }

  // Update title from first user message if still default.
  if (session.messages.length === 0 && session.title === "New Teams Build") {
    session.title = text.slice(0, 64);
  }

  session.pending_questions = null;
  session.messages.push({
    role: "user",
    content: text,
    at: new Date().toISOString(),
  });
  session.updated_at = new Date().toISOString();
  writeSession(session);

  if (getProviderRuntimeSettings(session.provider).api_enabled === false) {
    throw new Error(
      `API mode is disabled for provider "${session.provider}" in Team Settings. Enable API for host-side Builder tasks or switch this session to another provider.`,
    );
  }

  const history = session.messages.slice(-21, -1).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const loop = await runBuilderTurn({
    provider: session.provider,
    model: defaultModelForProvider(session.provider),
    system: buildSystemPrompt(),
    history,
    userMessage: text,
    executeTool: (toolName, toolInput) => executeBuilderTool(session, toolName, toolInput),
  });

  const pendingQuestions = session.pending_questions as BuilderPendingQuestions | null;
  const replyText = pendingQuestions
    ? `I have ${pendingQuestions.questions.length} quick question${
        pendingQuestions.questions.length === 1 ? "" : "s"
      } before I generate your member and workflows:`
    : loop.reply;
  const safeReply = redactSecrets(replyText);
  session.messages.push({
    role: "assistant",
    content: safeReply,
    at: new Date().toISOString(),
    ...(loop.tool_calls.length > 0 ? { tool_calls: loop.tool_calls } : {}),
  });
  session.updated_at = new Date().toISOString();
  writeSession(session);

  return {
    session,
    reply: safeReply,
    tool_calls: loop.tool_calls,
  };
}
