import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { assertNoSecretsInConfig, getAppCredentialStatus, redactSecrets } from "./app-credentials.js";
import {
  listDeclarativeApps,
  readDeclarativeApp,
  saveTeamDeclarativeApp,
  testDeclarativeAppConnection,
} from "./declarative-app.js";
import { runToolLoop, type RunnerMessage, type ToolCallTrace, type ToolSchema } from "./llm-runner.js";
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
} from "./org.js";
import {
  getDefaultProvider,
  listConfiguredEnabledProviders,
  listEnabledApps,
  listEnabledProviders,
  readOrganization,
  updateOrganization,
} from "./team-settings.js";
import { teamPaths } from "./paths.js";
import type { ModelProvider } from "./types.js";
import { runWorkflowSteps, testWorkflowStep, WORKFLOW_STEP_TYPES } from "./workflow-steps.js";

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

export type BuilderPendingCredentials = {
  app_id: string;
  scope: "team" | "member";
  member_id: string | null;
  reason: string;
};

export type BuilderTestResult = {
  kind: "app" | "workflow";
  id: string;
  ok: boolean;
  summary: string;
  at: string;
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
  pending_credentials: BuilderPendingCredentials | null;
  artifacts: {
    apps: string[];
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
        artifacts: raw.artifacts || { apps: [], members: [], workflows: [] },
      });
    } catch {
      // skip corrupt session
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
    title: input?.title?.trim() || "New Workforce Build",
    provider,
    created_at: now,
    updated_at: now,
    messages: [],
    pending_questions: null,
    pending_credentials: null,
    artifacts: { apps: [], members: [], workflows: [] },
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
  const org = readOrganization();
  const stepTypes = WORKFLOW_STEP_TYPES.map((s) => `${s.type} (${s.label})`).join(", ");

  return [
    `You are the in-app Workforce Builder for team "${org.name}" (${org.id}).`,
    "Your job is to interview the user, design and create shareable configuration (declarative app integrations, team members, and workflows), request runtime credentials safely through the UI, and verify everything end-to-end — all 100% inside the app with zero external IDE needed.",
    "",
    "## STRICT SECURITY & ARCHITECTURE INVARIANTS",
    "1. **Config vs. Runtime separation is mandatory**:",
    "   - Shareable config (`team/<id>/apps/<id>/app.yaml`, `member.yaml`, `instructions.md`, `workflow.yaml`) MUST NEVER contain API keys, tokens, passwords, or signing secrets.",
    "   - Declarative apps declare `credentials: [{ key, label, secret, scope, required }]` and reference them ONLY via `{{credential.<key>}}`.",
    "   - Actual credentials live ONLY in gitignored `runtime/team/<id>/secrets.json` (team scope) or `runtime/team/<id>/member/<m>/apps/<app>.json` (member scope).",
    "2. **NEVER ask the user to paste API keys, tokens, or passwords in chat.**",
    "   - Instead, create the declarative app with `save_team_app` first, then call `request_credentials` so the UI renders a secure password form that writes directly to runtime storage.",
    "3. **Inspect before inventing**: Call `get_team_overview` first to see existing members, workflows, enabled apps, declarative apps, and credential status.",
    "4. **Ask concise structured questions first**: When the user starts with a broad request (e.g. 'build a support agent' or 'integrate Linear'), call `ask_questions` with 2–4 crisp questions (prefer clickable `single`/`multi` options with sensible choices) covering role/goals, integrations, triggers/outputs, and autonomy before creating artifacts.",
    "5. **Create complete, valid artifacts**:",
    "   - For new external REST APIs, use `save_team_app` with real endpoints, auth schema, `test_action`, and `actions`.",
    "   - Use `create_or_update_member` with clear, actionable `instructions` tailored to the user's answers and assign the relevant enabled apps.",
    "   - Use `create_or_update_workflow` using ONLY registered step types: " + stepTypes + ".",
    "   - For declarative app steps in workflows, use step type `app.action` with config `{ app_id, action, params_json }`.",
    "6. **Verify and self-heal**: After credentials are saved (or for workflows not needing external secrets), call `test_app_connection` and `test_workflow_step` or `run_workflow`. If a test fails, read the error, fix the config, and retest.",
    "",
    "Keep replies concise, structured, and action-oriented.",
  ].join("\n");
}

const BUILDER_TOOLS: ToolSchema[] = [
  {
    name: "get_team_overview",
    description:
      "Read the team's current shareable configuration (members, workflows, enabled apps, catalog apps, declarative app specs, step types) and boolean credential readiness (never secret values).",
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
    name: "save_team_app",
    description:
      "Create or update a shareable declarative REST integration under team/<id>/apps/<id>/app.yaml + instructions.md and enable it for the team. Must contain ZERO literal secrets; declare credential schemas and reference {{credential.<key>}}.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Lowercase kebab-case app id (e.g. linear, stripe, zendesk)." },
        name: { type: "string" },
        description: { type: "string" },
        software: { type: "array", items: { type: "string" } },
        instructions: { type: "string", description: "Markdown instructions for members using this app." },
        integration: {
          type: "object",
          properties: {
            kind: { type: "string", enum: ["rest"] },
            base_url: { type: "string" },
            credentials: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  key: { type: "string" },
                  label: { type: "string" },
                  secret: { type: "boolean" },
                  scope: { type: "string", enum: ["team", "member"] },
                  required: { type: "boolean" },
                  placeholder: { type: "string" },
                  help: { type: "string" },
                },
                required: ["key", "label", "secret"],
              },
            },
            auth: {
              type: "object",
              description:
                'One of {type:"none"} | {type:"bearer",secret_key} | {type:"header",header,template:"{{credential.key}}"} | {type:"basic",username_key,password_key} | {type:"query",param,secret_key}',
            },
            test_action: { type: "string" },
            actions: {
              type: "object",
              description: "Map of actionKey -> { label, description, method, path, query?, headers?, body?, inputs?, extract? }",
            },
          },
          required: ["base_url", "credentials", "auth", "actions"],
        },
      },
      required: ["id", "name", "description", "integration"],
    },
  },
  {
    name: "request_credentials",
    description:
      "Prompt the user with a secure Runtime Credential Vault form in the UI so credentials are saved directly into runtime/team/<id>/ without ever passing through chat or the LLM. Pauses the turn.",
    parameters: {
      type: "object",
      properties: {
        app_id: { type: "string" },
        scope: { type: "string", enum: ["team", "member"] },
        member_id: { type: "string", description: "Required only when scope is member." },
        reason: { type: "string", description: "Short note explaining why these credentials are needed." },
      },
      required: ["app_id", "reason"],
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
      "Create a new workflow or update an existing workflow under team/<id>/workflows/<id>/workflow.yaml. Validates all step types and rejects any literal secrets.",
    parameters: {
      type: "object",
      properties: {
        id: { type: "string", description: "Existing workflow id to update; omit to create a new workflow." },
        name: { type: "string" },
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
    name: "test_app_connection",
    description:
      "Test a declarative app's connection using its runtime credentials. Returns HTTP status and redacted response summary (never secret values).",
    parameters: {
      type: "object",
      properties: {
        app_id: { type: "string" },
        action: { type: "string" },
        params: { type: "object" },
        member_id: { type: "string" },
      },
      required: ["app_id"],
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
      const org = readOrganization();
      const declarative = listDeclarativeApps().map((app) => ({
        id: app.id,
        name: app.name,
        source: app.source,
        base_url: app.integration.base_url,
        actions: Object.keys(app.integration.actions),
        credentials: getAppCredentialStatus(app.id, app.integration.credentials),
      }));
      return {
        ok: true,
        output: {
          team: {
            id: org.id,
            name: org.name,
            default_provider: org.settings?.default_provider,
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
          declarative_apps: declarative,
          skills: listSkills().map((s) => ({ id: s.id, name: s.name })),
          member_templates: listMemberTemplates().map((t) => ({ id: t.id, name: t.name })),
          workflow_step_types: WORKFLOW_STEP_TYPES.map((s) => ({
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
        assistantMessage: `I have ${questions.length} quick question${questions.length === 1 ? "" : "s"} before I generate your member, workflows, and integrations:`,
        output: { presented: true, count: questions.length },
      };
    }

    if (name === "save_team_app") {
      const saved = saveTeamDeclarativeApp({
        id: String(input.id || ""),
        name: String(input.name || ""),
        description: String(input.description || ""),
        software: Array.isArray(input.software) ? input.software.map(String) : undefined,
        instructions: typeof input.instructions === "string" ? input.instructions : undefined,
        integration: input.integration,
        enableForTeam: true,
      });
      addUnique(session.artifacts.apps, saved.id);
      const credStatus = getAppCredentialStatus(saved.id, saved.integration.credentials);
      return {
        ok: true,
        output: {
          saved: true,
          config_path: `team/${readOrganization().id}/apps/${saved.id}/app.yaml`,
          app_id: saved.id,
          actions: Object.keys(saved.integration.actions),
          credentials_ready: credStatus.ready,
          credentials: credStatus.fields,
        },
      };
    }

    if (name === "request_credentials") {
      const appId = String(input.app_id || "").trim();
      const app = readDeclarativeApp(appId);
      if (!app) {
        return {
          ok: false,
          output: {
            error: `App "${appId}" does not have a declarative spec yet. Save it with save_team_app first.`,
          },
        };
      }
      const scope = input.scope === "member" ? "member" : "team";
      const memberId =
        scope === "member" && typeof input.member_id === "string" && input.member_id.trim()
          ? input.member_id.trim()
          : null;
      const reason =
        String(input.reason || "").trim() ||
        `Enter runtime credentials for ${app.name}. They are stored only in runtime/ and never saved to config or sent to the AI.`;
      session.pending_credentials = {
        app_id: app.id,
        scope,
        member_id: memberId,
        reason,
      };
      return {
        ok: true,
        pauseTurn: true,
        assistantMessage: `Please enter the runtime credentials for **${app.name}** below. They save directly into gitignored \`runtime/\` storage and are never written to shareable config.`,
        output: {
          requested: true,
          app_id: app.id,
          scope,
          member_id: memberId,
        },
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
        const org = readOrganization();
        const enabled = new Set(org.settings?.enabled_apps ?? []);
        let changed = false;
        for (const appId of requestedApps) {
          if (readApp(appId) && !enabled.has(appId)) {
            enabled.add(appId);
            changed = true;
          }
        }
        if (changed) {
          updateOrganization({ settings: { enabled_apps: [...enabled] } });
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
        } catch {
          // ignore unknown optional skill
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
          config_path: `team/${readOrganization().id}/member/${id}/member.yaml`,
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
          config_path: `team/${readOrganization().id}/workflows/${workflow.id}/workflow.yaml`,
        },
      };
    }

    if (name === "test_app_connection") {
      const appId = String(input.app_id || "").trim();
      const action = typeof input.action === "string" && input.action.trim() ? input.action.trim() : undefined;
      const params =
        input.params && typeof input.params === "object" && !Array.isArray(input.params)
          ? (input.params as Record<string, unknown>)
          : undefined;
      const memberId = typeof input.member_id === "string" && input.member_id.trim() ? input.member_id.trim() : null;

      const res = await testDeclarativeAppConnection({ appId, action, params, memberId });
      session.test_results.unshift({
        kind: "app",
        id: appId,
        ok: res.ok,
        summary: res.ok ? `${appId}.${res.action} HTTP ${res.status}` : res.error || res.text,
        at: new Date().toISOString(),
      });
      session.test_results = session.test_results.slice(0, 20);
      return {
        ok: res.ok,
        output: {
          ok: res.ok,
          app_id: res.app_id,
          action: res.action,
          status: res.status,
          extracted: res.extracted,
          summary: res.text.slice(0, 800),
          error: res.error,
          credentials_ready: res.credential_status.ready,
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
  if (session.messages.length === 0 && session.title === "New Workforce Build") {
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

  const history: RunnerMessage[] = session.messages.slice(-20).map((m) => ({
    role: m.role,
    content: m.content,
  }));

  const loop = await runToolLoop({
    provider: session.provider,
    system: buildSystemPrompt(),
    messages: history,
    tools: BUILDER_TOOLS,
    maxRounds: 10,
    executeTool: (toolName, toolInput) => executeBuilderTool(session, toolName, toolInput),
  });

  const safeReply = redactSecrets(loop.reply);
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

/**
 * Called by the UI immediately after saving runtime credentials directly via
 * `PUT /api/runtime/apps/:appId/credentials`. Never receives raw secret values.
 * Tests the connection immediately and records safe status in the session.
 */
export async function notifyBuilderCredentialsSaved(args: {
  sessionId: string;
  appId: string;
  memberId?: string | null;
  autoContinue?: boolean;
}): Promise<{
  session: BuilderSession;
  test: Awaited<ReturnType<typeof testDeclarativeAppConnection>>;
}> {
  const session = getBuilderSession(args.sessionId);
  const test = await testDeclarativeAppConnection({
    appId: args.appId,
    memberId: args.memberId ?? session.pending_credentials?.member_id ?? null,
  });

  if (session.pending_credentials?.app_id === args.appId) {
    session.pending_credentials = null;
  }

  const configuredKeys = test.credential_status.fields
    .filter((f) => f.configured)
    .map((f) => `${f.key} (${f.source || "runtime"})`)
    .join(", ");

  session.test_results.unshift({
    kind: "app",
    id: args.appId,
    ok: test.ok,
    summary: test.ok ? `${args.appId}.${test.action} HTTP ${test.status}` : test.error || test.text,
    at: new Date().toISOString(),
  });
  session.test_results = session.test_results.slice(0, 20);

  const safeNote = test.ok
    ? `Saved runtime credentials for \`${args.appId}\` (${configuredKeys}). Live connection test \`${test.action}\` succeeded (HTTP ${test.status}).`
    : `Saved runtime credentials for \`${args.appId}\` (${configuredKeys}), but connection test \`${test.action}\` failed: ${test.error || test.text}`;

  session.messages.push({
    role: "assistant",
    content: safeNote,
    at: new Date().toISOString(),
  });
  session.updated_at = new Date().toISOString();
  writeSession(session);

  if (args.autoContinue && test.ok) {
    try {
      await sendBuilderMessage({
        sessionId: session.id,
        message: `Runtime credentials for "${args.appId}" are saved and the connection test passed (HTTP ${test.status}). Continue creating or verifying any remaining members/workflows.`,
      });
    } catch {
      // If no LLM provider is configured, the deterministic connection verification already succeeded.
    }
  }

  return { session: getBuilderSession(session.id), test };
}
