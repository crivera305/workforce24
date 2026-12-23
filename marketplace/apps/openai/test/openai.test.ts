import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import { dirname, join } from "node:path";
import { after, before, beforeEach, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import plugin from "../plugin.js";
import { validateOpenAICredentials } from "../host/credentials.js";
import { buildOpenAIMemberTools } from "../host/member-tools.js";
import {
  generateOpenAIImages,
  resolveOpenAIBaseUrl,
  sanitizeImageFilename,
} from "../host/openai.js";
import { executeAppWorkflowStep, workflowSteps } from "../host/workflow.js";
import type { WorkflowExecuteHelpers } from "../../../../bot/lib/app-plugin.js";
import { listMemberLogs } from "../../../../bot/lib/member-logs.js";
import {
  memberLogsPath,
  memberWorkspaceDir,
  withTeam,
} from "../../../../bot/lib/paths.js";
import { assignMemberApp, createMember } from "../../../../bot/lib/team.js";
import {
  updateTeam,
  updateTeamSecrets,
} from "../../../../bot/lib/team-settings.js";
import type { StepRunContext, WorkflowStep } from "../../../../bot/lib/types.js";
import {
  workflowConfigString,
  workflowIsTruthyWhen,
} from "../../../../bot/lib/workflow-step-kit.js";
import { summarizeStepOutput } from "../../../../bot/lib/workflow-steps.js";
import { readYamlFile } from "../../../../bot/lib/yaml.js";
import {
  createMaterializedTempTeam,
  removeTempTeam,
} from "../../../../test/temp-team.js";

const SECRET_KEY = "sk-test-openai-secret-key-123456";
const TEAM_ON = createMaterializedTempTeam("openai-on");
const TEAM_OFF = createMaterializedTempTeam("openai-off");
const MEMBER = "openai-tester";
const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

type RecordedRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown> | null;
  rawBody: Buffer;
};

const PNG_REFERENCE_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("reference-image-bytes"),
]);

function writeReferenceImage(relPath: string, bytes = PNG_REFERENCE_BYTES): void {
  withTeam(TEAM_ON, () => {
    const target = join(memberWorkspaceDir(MEMBER), relPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  });
}

type FakeResponse = { status: number; body: unknown };

type FakeOpenAIState = {
  requests: RecordedRequest[];
  imagePayloads: Buffer[];
  imageResponseOverride: FakeResponse | null;
  modelsResponse: FakeResponse | null;
  responseModel: string | null;
  usage: Record<string, unknown> | null;
};

const fake = {
  server: null as unknown as Server,
  origin: "",
  baseUrl: "",
  state: {
    requests: [],
    imagePayloads: [],
    imageResponseOverride: null,
    modelsResponse: null,
    responseModel: null,
    usage: null,
  } as FakeOpenAIState,
};

function resetFakeState(): void {
  fake.state.requests = [];
  fake.state.imagePayloads = [];
  fake.state.imageResponseOverride = null;
  fake.state.modelsResponse = null;
  fake.state.responseModel = null;
  fake.state.usage = null;
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function startFakeOpenAI(): Promise<void> {
  fake.server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks);
      const raw = rawBody.toString("utf8");
      let body: Record<string, unknown> | null = null;
      if (raw) {
        try {
          body = JSON.parse(raw) as Record<string, unknown>;
        } catch {
          body = null;
        }
      }
      const url = req.url || "";
      fake.state.requests.push({
        method: req.method || "",
        url,
        headers: req.headers,
        body,
        rawBody,
      });

      if (req.method === "GET" && url === "/v1/models") {
        const out = fake.state.modelsResponse ?? {
          status: 200,
          body: {
            object: "list",
            data: [{ id: "gpt-image-2.6-flare" }, { id: "gpt-image-2.6-sunburst" }],
          },
        };
        sendJson(res, out.status, out.body);
        return;
      }

      if (req.method === "POST" && url === "/v1/images/generations") {
        if (fake.state.imageResponseOverride) {
          sendJson(
            res,
            fake.state.imageResponseOverride.status,
            fake.state.imageResponseOverride.body,
          );
          return;
        }
        const n = typeof body?.n === "number" ? body.n : 1;
        const data = Array.from({ length: n }, (_, index) => ({
          b64_json: (
            fake.state.imagePayloads[index] ?? Buffer.from(`fake-image-${index + 1}`)
          ).toString("base64"),
        }));
        sendJson(res, 200, {
          created: 123,
          data,
          model: fake.state.responseModel ?? body?.model ?? "gpt-image-2.6-flare",
          usage: fake.state.usage ?? { input_tokens: 10, output_tokens: 20 },
        });
        return;
      }

      if (req.method === "POST" && url === "/v1/images/edits") {
        if (fake.state.imageResponseOverride) {
          sendJson(
            res,
            fake.state.imageResponseOverride.status,
            fake.state.imageResponseOverride.body,
          );
          return;
        }
        const data = [
          {
            b64_json: (fake.state.imagePayloads[0] ?? Buffer.from("fake-edited-image")).toString(
              "base64",
            ),
          },
        ];
        sendJson(res, 200, {
          created: 123,
          data,
          model: fake.state.responseModel ?? "gpt-image-2.6-flare",
          usage: fake.state.usage ?? { input_tokens: 10, output_tokens: 20 },
        });
        return;
      }

      sendJson(res, 404, { error: { message: "not found" } });
    });
  });
  await new Promise<void>((resolve) => {
    fake.server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = fake.server.address();
  if (!address || typeof address === "string") {
    throw new Error("fake OpenAI server did not bind");
  }
  fake.origin = `http://127.0.0.1:${address.port}`;
  fake.baseUrl = `${fake.origin}/v1`;
}

async function stopFakeOpenAI(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    fake.server.close((err) => (err ? reject(err) : resolve()));
  });
}

const originalRewrite = process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
const originalOpenAIKeyEnv = process.env.OPENAI_API_KEY;

before(async () => {
  await startFakeOpenAI();
  process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = "0";
  if (originalOpenAIKeyEnv === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = "";

  await withTeam(TEAM_ON, async () => {
    updateTeam({
      settings: {
        enabled_apps: ["openai"],
        installed_apps: ["openai"],
        openai: { base_url: fake.baseUrl },
      },
    });
    updateTeamSecrets({ OPENAI_API_KEY: SECRET_KEY });
    await createMember({
      id: MEMBER,
      name: "OpenAI Tester",
      description: "Tests OpenAI image generation.",
      provider: "cursor",
      model: "auto",
    });
    assignMemberApp(MEMBER, "openai", {
      tools: ["openai.image"],
      procedures: ["openai.image.generate"],
    });
  });

  withTeam(TEAM_OFF, () => {
    updateTeam({ settings: { enabled_apps: [], installed_apps: ["openai"] } });
    updateTeamSecrets({ OPENAI_API_KEY: SECRET_KEY });
  });
});

beforeEach(() => {
  resetFakeState();
  withTeam(TEAM_ON, () => {
    updateTeam({
      settings: { enabled_apps: ["openai"], openai: { base_url: fake.baseUrl } },
    });
    updateTeamSecrets({ OPENAI_API_KEY: SECRET_KEY });
    rmSync(memberWorkspaceDir(MEMBER), { recursive: true, force: true });
    rmSync(memberLogsPath(MEMBER), { force: true });
  });
});

after(async () => {
  await stopFakeOpenAI();
  if (originalRewrite === undefined) delete process.env.TEAMS_DOCKER_REWRITE_LOCALHOST;
  else process.env.TEAMS_DOCKER_REWRITE_LOCALHOST = originalRewrite;
  if (originalOpenAIKeyEnv === undefined) delete process.env.OPENAI_API_KEY;
  else process.env.OPENAI_API_KEY = originalOpenAIKeyEnv;
  removeTempTeam(TEAM_ON);
  removeTempTeam(TEAM_OFF);
});

describe("OpenAI app package", () => {
  it("registers the plugin contract and workflow step", () => {
    assert.equal(plugin.id, "openai");
    assert.equal(typeof plugin.chatOrder, "number");
    assert.deepEqual(plugin.secretKeys, ["OPENAI_API_KEY"]);
    assert.deepEqual(plugin.publicSecretKeys, []);
    assert.equal(typeof plugin.executeWorkflowStep, "function");
    assert.equal(typeof plugin.buildMemberTools, "function");
    assert.equal(typeof plugin.handleTeamRoute, "function");
    assert.deepEqual(
      (plugin.workflowSteps || []).map((step) => step.type),
      ["openai.generate_image"],
    );
    assert.equal(workflowSteps.length, 1);
  });

  it("ships app metadata and starter workflows", () => {
    const appYaml = readYamlFile<Record<string, unknown>>(join(APP_ROOT, "app.yaml"));
    assert.equal(appYaml.id, "openai");
    assert.equal(appYaml.name, "OpenAI Image");
    assert.equal(appYaml.version, "1.0.0");
    assert.deepEqual(appYaml.tools, ["openai.image"]);
    assert.deepEqual(appYaml.procedures, [
      "openai.image.generate",
      "openai.image.create-transparent",
      "openai.image.generate-detailed",
    ]);

    const expected = [
      {
        id: "openai-generate-image",
        model: "gpt-image-2.6-flare",
        size: "1024x1024",
        quality: "auto",
        format: "png",
        background: undefined,
      },
      {
        id: "openai-generate-high-detail-image",
        model: "gpt-image-2.6-sunburst",
        size: "1536x1024",
        quality: "high",
        format: "png",
        background: undefined,
      },
      {
        id: "openai-generate-transparent-graphic",
        model: "gpt-image-2.6-sunburst",
        size: "1024x1024",
        quality: "high",
        format: "png",
        background: "transparent",
      },
    ];
    for (const entry of expected) {
      const path = join(APP_ROOT, "workflows", entry.id, "workflow.yaml");
      assert.equal(existsSync(path), true);
      const wf = readYamlFile<{
        id: string;
        name: string;
        steps: Array<{ type: string; config: Record<string, unknown> }>;
      }>(path);
      assert.equal(wf.id, entry.id);
      assert.match(wf.name, /^OpenAI Image: /);
      assert.equal(wf.steps.length, 1);
      assert.equal(wf.steps[0]?.type, "openai.generate_image");
      const config = wf.steps[0]?.config || {};
      assert.equal(config.model, entry.model);
      assert.equal(config.size, entry.size);
      assert.equal(config.quality, entry.quality);
      assert.equal(config.output_format, entry.format);
      assert.equal(config.background, entry.background);
      assert.equal(config.prompt, "{{input.prompt}}");
    }

  });
});

describe("OpenAI image generation", () => {
  it("sends the expected request and saves decoded image bytes with embed output", async () => {
    fake.state.imagePayloads = [Buffer.from("fake-png-bytes")];
    fake.state.responseModel = "gpt-image-2.6-flare-2026-12-01";
    fake.state.usage = { input_tokens: 11, output_tokens: 22 };

    const result = await withTeam(TEAM_ON, () =>
      generateOpenAIImages({
        prompt: "  A red bicycle  ",
        filename: "red-bike.png",
        memberId: MEMBER,
        baseUrl: fake.baseUrl,
      }),
    );

    assert.equal(fake.state.requests.length, 1);
    const request = fake.state.requests[0]!;
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/images/generations");
    assert.equal(request.headers.authorization, `Bearer ${SECRET_KEY}`);
    assert.match(String(request.headers["content-type"]), /application\/json/);
    assert.deepEqual(request.body, {
      model: "gpt-image-2.6-flare",
      prompt: "A red bicycle",
      n: 1,
      size: "1024x1024",
      quality: "auto",
      output_format: "png",
      background: "auto",
    });

    assert.equal(result.model, "gpt-image-2.6-flare-2026-12-01");
    assert.equal(result.count, 1);
    assert.equal(result.output_format, "png");
    assert.equal(result.size, "1024x1024");
    assert.equal(result.quality, "auto");
    assert.equal(result.background, "auto");
    assert.equal(result.path, "images/red-bike.png");
    assert.equal(result.bytes, 14);
    assert.equal(result.total_bytes, 14);
    assert.equal(
      result.embed_url,
      `/api/team/${TEAM_ON}/members/${MEMBER}/workspace/file?path=${encodeURIComponent("images/red-bike.png")}&raw=1`,
    );
    assert.equal(result.markdown, `![red-bike](${result.embed_url})`);
    assert.ok(result.text.includes(result.markdown));
    assert.ok(result.text.includes("images/red-bike.png"));
    assert.deepEqual(result.usage, { input_tokens: 11, output_tokens: 22 });
    assert.deepEqual(result.images, [
      {
        path: "images/red-bike.png",
        bytes: 14,
        embed_url: result.embed_url,
        markdown: result.markdown,
      },
    ]);

    await withTeam(TEAM_ON, () => {
      assert.deepEqual(
        readFileSync(join(memberWorkspaceDir(MEMBER), result.path)),
        Buffer.from("fake-png-bytes"),
      );
    });
  });

  it("uses timestamped defaults and numeric suffixes for multiple images", async () => {
    fake.state.imagePayloads = [Buffer.from("one"), Buffer.from("two")];
    const result = await withTeam(TEAM_ON, () =>
      generateOpenAIImages({
        prompt: "two cats",
        count: 2,
        memberId: MEMBER,
        baseUrl: fake.baseUrl,
      }),
    );

    assert.equal(result.count, 2);
    assert.equal(result.images.length, 2);
    assert.match(result.images[0]!.path, /^images\/image-\d+-1\.png$/);
    assert.match(result.images[1]!.path, /^images\/image-\d+-2\.png$/);
    assert.equal(
      result.images[0]!.path.replace(/-1\.png$/, ""),
      result.images[1]!.path.replace(/-2\.png$/, ""),
    );
    assert.equal(result.path, result.images[0]!.path);
    assert.equal(result.embed_url, result.images[0]!.embed_url);
    assert.equal(result.markdown, result.images[0]!.markdown);
    assert.equal(result.markdown, `![Generated image 1](${result.embed_url})`);
    assert.equal(
      result.images[1]!.markdown,
      `![Generated image 2](${result.images[1]!.embed_url})`,
    );
    assert.equal(result.bytes, 3);
    assert.equal(result.total_bytes, 6);
    assert.ok(result.text.includes(result.images[0]!.markdown));
    assert.ok(result.text.includes(result.images[1]!.markdown));
    assert.ok(result.text.includes("Generated 2 images"));

    await withTeam(TEAM_ON, () => {
      assert.deepEqual(
        readFileSync(join(memberWorkspaceDir(MEMBER), result.images[0]!.path)),
        Buffer.from("one"),
      );
      assert.deepEqual(
        readFileSync(join(memberWorkspaceDir(MEMBER), result.images[1]!.path)),
        Buffer.from("two"),
      );
    });

    fake.state.imagePayloads = [Buffer.from("a"), Buffer.from("b")];
    const custom = await withTeam(TEAM_ON, () =>
      generateOpenAIImages({
        prompt: "variations",
        count: 2,
        filename: "variation.webp",
        outputFormat: "webp",
        memberId: MEMBER,
        baseUrl: fake.baseUrl,
      }),
    );
    assert.deepEqual(
      custom.images.map((image) => image.path),
      ["images/variation-1.webp", "images/variation-2.webp"],
    );
    assert.equal(
      custom.images[0]!.markdown,
      `![variation-1](${custom.images[0]!.embed_url})`,
    );
  });

  it("edits reference images through the multipart images/edits endpoint", async () => {
    writeReferenceImage("chat-uploads/photo.png");
    fake.state.imagePayloads = [Buffer.from("edited-image")];

    const result = await withTeam(TEAM_ON, () =>
      generateOpenAIImages({
        prompt: "Make the background brighter and remove the clutter",
        filename: "brighter.png",
        referenceImages: ["chat-uploads/photo.png"],
        memberId: MEMBER,
        baseUrl: fake.baseUrl,
      }),
    );

    assert.equal(result.operation, "edit");
    assert.deepEqual(result.reference_images, ["chat-uploads/photo.png"]);
    assert.equal(result.path, "images/brighter.png");
    assert.equal(result.markdown, `![brighter](${result.embed_url})`);
    assert.match(String(result.text), /Edited 1 image with/);
    assert.match(String(result.text), /from chat-uploads\/photo\.png/);
    assert.equal(fake.state.requests.length, 1);
    const request = fake.state.requests[0]!;
    assert.equal(request.method, "POST");
    assert.equal(request.url, "/v1/images/edits");
    assert.equal(request.headers.authorization, `Bearer ${SECRET_KEY}`);
    assert.match(String(request.headers["content-type"]), /multipart\/form-data; boundary=/);
    const multipart = request.rawBody.toString("utf8");
    assert.match(multipart, /name="model"[\s\S]*gpt-image-2\.6-flare/);
    assert.match(multipart, /name="prompt"[\s\S]*Make the background brighter/);
    assert.match(multipart, /name="image"; filename="photo\.png"/);
    assert.match(multipart, /name="size"[\s\S]*1024x1024/);
  });

  it("validates reference images before contacting OpenAI", async () => {
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            referenceImages: ["chat-uploads/missing.png"],
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Reference image not found/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            referenceImages: ["../outside.png"],
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Invalid reference image path/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            referenceImages: Array.from({ length: 9 }, (_, index) => `image-${index}.png`),
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /At most 8 reference images/,
      );
    });
    writeReferenceImage("chat-uploads/not-an-image.png", Buffer.from("plain text bytes"));
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            referenceImages: ["chat-uploads/not-an-image.png"],
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /must be a PNG, JPEG, or WebP image/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });

  it("sanitizes filenames and keeps generated images inside the workspace", () => {
    assert.equal(
      sanitizeImageFilename("../../My Product Photo (final).PNG", "png"),
      "My_Product_Photo_final.png",
    );
    assert.equal(
      sanitizeImageFilename("C:\\tmp\\hero banner.jpeg", "webp"),
      "hero_banner.webp",
    );
    assert.equal(sanitizeImageFilename("hero.png", "jpeg", 1, 3), "hero-2.jpg");
    assert.equal(sanitizeImageFilename("..", "png", 0, 2, 123456), "image-123456-1.png");
    assert.equal(sanitizeImageFilename("", "png", 0, 1, 123456), "image-123456.png");
  });

  it("rejects invalid options before contacting OpenAI", async () => {
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "   ",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /prompt is required/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "x".repeat(32_001),
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /32,000 characters/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            model: "dall-e-3",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Unsupported OpenAI image model/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            size: "not-a-size",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Invalid OpenAI image size/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            quality: "ultra",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Invalid OpenAI image quality/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            outputFormat: "gif",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Invalid OpenAI image output format/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            background: "blur",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Invalid OpenAI image background/,
      );
      for (const count of [0, 11, 1.5]) {
        await assert.rejects(
          () =>
            generateOpenAIImages({
              prompt: "A cat",
              count,
              memberId: MEMBER,
              baseUrl: fake.baseUrl,
            }),
          /Image count must be an integer between 1 and 10/,
        );
      }
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            outputFormat: "jpeg",
            background: "transparent",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /Transparent backgrounds require PNG or WebP/,
      );
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            baseUrl: fake.baseUrl,
          }),
        /needs a member context/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });

  it("surfaces API errors readably without leaking the API key", async () => {
    fake.state.imageResponseOverride = {
      status: 401,
      body: { error: { message: `Incorrect API key provided: ${SECRET_KEY}` } },
    };
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          assert.match(message, /OpenAI image generation failed \(401\)/);
          assert.match(message, /Incorrect API key provided/);
          assert.match(message, /\[REDACTED\]/);
          assert.equal(message.includes(SECRET_KEY), false);
          return true;
        },
      );
    });
  });

  it("errors on malformed OpenAI image responses", async () => {
    fake.state.imageResponseOverride = { status: 200, body: { data: [] } };
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /did not return any image data/,
      );
    });

    fake.state.imageResponseOverride = { status: 200, body: { data: [{}] } };
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /did not include base64 image data/,
      );
    });
  });

  it("requires an enabled app, configured key, and member context", async () => {
    await withTeam(TEAM_OFF, async () => {
      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            memberId: MEMBER,
            baseUrl: fake.baseUrl,
          }),
        /not enabled for this team/,
      );
    });

    await withTeam(TEAM_ON, async () => {
      updateTeamSecrets({ OPENAI_API_KEY: "-" });
      try {
        await assert.rejects(
          () =>
            generateOpenAIImages({
              prompt: "A cat",
              memberId: MEMBER,
              baseUrl: fake.baseUrl,
            }),
          /OPENAI_API_KEY is not configured/,
        );
        const validation = await validateOpenAICredentials("", fake.baseUrl);
        assert.equal(validation.ok, false);
        assert.match(validation.error || "", /Paste an OpenAI API key/);
        assert.equal(validation.source, "saved");
      } finally {
        updateTeamSecrets({ OPENAI_API_KEY: SECRET_KEY });
      }

      await assert.rejects(
        () =>
          generateOpenAIImages({
            prompt: "A cat",
            baseUrl: fake.baseUrl,
          }),
        /needs a member context/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });

  it("resolves the endpoint from team settings and accepts explicit overrides", async () => {
    const teamUrl = await withTeam(TEAM_ON, () => resolveOpenAIBaseUrl());
    assert.equal(teamUrl, fake.baseUrl);
    const explicit = await withTeam(TEAM_ON, () =>
      resolveOpenAIBaseUrl("http://127.0.0.1:4321/v1///"),
    );
    assert.equal(explicit, "http://127.0.0.1:4321/v1");
    await withTeam(TEAM_ON, () => {
      assert.throws(
        () => resolveOpenAIBaseUrl("ftp://example.com/v1"),
        /http:\/\/ or https:\/\//,
      );
      assert.throws(() => resolveOpenAIBaseUrl("not a url"), /Invalid OpenAI base URL/);
    });

    const result = await withTeam(TEAM_ON, () =>
      generateOpenAIImages({ prompt: "Team endpoint image", memberId: MEMBER }),
    );
    assert.match(result.path, /^images\/image-\d+\.png$/);
    assert.equal(fake.state.requests.length, 1);
    assert.equal(fake.state.requests[0]!.url, "/v1/images/generations");
  });
});

describe("OpenAI credential validation", () => {
  it("validates a pasted key and reports the visible model count", async () => {
    fake.state.modelsResponse = {
      status: 200,
      body: {
        object: "list",
        data: [{ id: "a" }, { id: "b" }, { id: "c" }],
      },
    };
    const result = await validateOpenAICredentials(SECRET_KEY, fake.baseUrl);
    assert.equal(result.ok, true);
    assert.equal(result.error, null);
    assert.equal(result.models_count, 3);
    assert.equal(result.source, "input");
    assert.equal(result.base_url, fake.baseUrl);
    const request = fake.state.requests[0]!;
    assert.equal(request.method, "GET");
    assert.equal(request.url, "/v1/models");
    assert.equal(request.headers.authorization, `Bearer ${SECRET_KEY}`);
  });

  it("validates the saved team key when no key is pasted", async () => {
    const result = await withTeam(TEAM_ON, () =>
      validateOpenAICredentials("", fake.baseUrl),
    );
    assert.equal(result.ok, true);
    assert.equal(result.source, "saved");
    assert.equal(result.models_count, 2);
  });

  it("returns readable credential errors without echoing the key", async () => {
    fake.state.modelsResponse = {
      status: 401,
      body: { error: { message: "Incorrect API key provided: sk-wrong-key" } },
    };
    const result = await validateOpenAICredentials("sk-wrong-key", fake.baseUrl);
    assert.equal(result.ok, false);
    assert.equal(result.models_count, null);
    assert.equal(result.source, "input");
    assert.match(result.error || "", /Incorrect API key provided/);
    assert.equal((result.error || "").includes("sk-wrong-key"), false);
  });

  it("rejects invalid base URLs", async () => {
    const result = await validateOpenAICredentials(SECRET_KEY, "ftp://example.com/v1");
    assert.equal(result.ok, false);
    assert.match(result.error || "", /http:\/\/ or https:\/\//);
  });
});

describe("OpenAI member tools", () => {
  const toolCtx = {
    memberId: MEMBER,
    secrets: { OPENAI_API_KEY: true },
    apps: [
      {
        id: "openai",
        assignment: {
          permissions: {
            tools: ["openai.image"],
            procedures: ["openai.image.generate"],
          },
        },
      },
    ],
  };

  it("gates tools by app enablement, configured key, and permissions", () => {
    withTeam(TEAM_ON, () => {
      assert.deepEqual(buildOpenAIMemberTools({ ...toolCtx, apps: [] }), []);
      assert.deepEqual(
        buildOpenAIMemberTools({ ...toolCtx, secrets: { OPENAI_API_KEY: false } }),
        [],
      );
      assert.deepEqual(
        buildOpenAIMemberTools({
          ...toolCtx,
          apps: [
            {
              id: "openai",
              assignment: { permissions: { tools: ["openai.other"] } },
            },
          ],
        }),
        [],
      );
      assert.deepEqual(
        buildOpenAIMemberTools({
          ...toolCtx,
          apps: [
            {
              id: "slack",
              assignment: { permissions: { tools: ["slack.message"] } },
            },
          ],
        }),
        [],
      );
      assert.deepEqual(
        buildOpenAIMemberTools(toolCtx).map((tool) => tool.name),
        ["openai_generate_image"],
      );
      const procedureOnly = buildOpenAIMemberTools({
        ...toolCtx,
        apps: [
          {
            id: "openai",
            assignment: {
              permissions: { procedures: ["openai.image.create-transparent"] },
            },
          },
        ],
      });
      assert.deepEqual(
        procedureOnly.map((tool) => tool.name),
        ["openai_generate_image"],
      );
    });
    withTeam(TEAM_OFF, () => {
      assert.deepEqual(buildOpenAIMemberTools(toolCtx), []);
    });
  });

  it("executes the tool, saves the image, and logs the action", async () => {
    fake.state.imagePayloads = [Buffer.from("member-tool-image")];
    await withTeam(TEAM_ON, async () => {
      const tool = buildOpenAIMemberTools(toolCtx).find(
        (candidate) => candidate.name === "openai_generate_image",
      );
      assert.ok(tool);
      const result = (await tool.execute({
        prompt: "A friendly robot",
        filename: "robot.png",
        output_format: "png",
      })) as Record<string, unknown>;
      assert.equal(result.ok, true);
      assert.equal(result.path, "images/robot.png");
      assert.match(String(result.markdown), /^!\[robot\]\(\/api\/team\//);
      assert.equal(
        existsSync(join(memberWorkspaceDir(MEMBER), String(result.path))),
        true,
      );
      assert.equal(fake.state.requests.length, 1);
      const entry = listMemberLogs(MEMBER).find(
        (log) => log.source === "openai.image" && log.level === "action",
      );
      assert.ok(entry);
      assert.match(entry.message, /Generated 1 image\(s\)/);
      assert.deepEqual(
        (entry.details as { paths?: string[] } | undefined)?.paths,
        ["images/robot.png"],
      );
    });
  });

  it("passes reference_images from chat uploads to the edit endpoint", async () => {
    writeReferenceImage("chat-uploads/robot.png");
    fake.state.imagePayloads = [Buffer.from("improved-robot")];
    await withTeam(TEAM_ON, async () => {
      const tool = buildOpenAIMemberTools(toolCtx).find(
        (candidate) => candidate.name === "openai_generate_image",
      );
      assert.ok(tool);
      const result = (await tool.execute({
        prompt: "Improve the lighting and keep the robot friendly",
        filename: "robot-improved.png",
        reference_images: ["chat-uploads/robot.png"],
      })) as Record<string, unknown>;
      assert.equal(result.ok, true);
      assert.equal(result.operation, "edit");
      assert.deepEqual(result.reference_images, ["chat-uploads/robot.png"]);
      assert.equal(result.path, "images/robot-improved.png");
      assert.equal(fake.state.requests.length, 1);
      assert.equal(fake.state.requests[0]!.url, "/v1/images/edits");
      assert.match(
        fake.state.requests[0]!.rawBody.toString("utf8"),
        /name="image"; filename="robot\.png"/,
      );
      const entry = listMemberLogs(MEMBER).find(
        (log) => log.source === "openai.image" && log.level === "action",
      );
      assert.ok(entry);
      assert.match(entry.message, /Edited 1 image\(s\)/);
      assert.deepEqual(
        (entry.details as { reference_images?: string[] } | undefined)?.reference_images,
        ["chat-uploads/robot.png"],
      );
    });
  });
});

describe("OpenAI workflow step", () => {
  const helpers = (logs: string[]): WorkflowExecuteHelpers => ({
    configString: (step, key, ctx) => workflowConfigString(step, key, ctx),
    isTruthyWhen: workflowIsTruthyWhen,
    log: (message) => logs.push(message),
  });
  const makeStep = (
    config: Record<string, unknown>,
    type = "openai.generate_image",
  ): WorkflowStep => ({
    id: "step-1",
    name: "Generate image",
    type,
    config,
  });
  const baseCtx = (overrides: Partial<StepRunContext> = {}): StepRunContext => ({
    defaultMemberId: MEMBER,
    input: {
      prompt: "A lighthouse at dusk",
      filename: "lighthouse.png",
      count: "2",
    },
    previous: {},
    steps: {},
    ...overrides,
  });

  it("executes with rendered templates and returns image embed outputs", async () => {
    fake.state.imagePayloads = [Buffer.from("image-a"), Buffer.from("image-b")];
    const logs: string[] = [];
    const step = makeStep({
      prompt: "{{input.prompt}}",
      model: "gpt-image-2.6-sunburst",
      size: "1536x1024",
      quality: "high",
      output_format: "png",
      background: "transparent",
      count: "{{input.count}}",
      filename: "{{input.filename}}",
    });

    const result = (await withTeam(TEAM_ON, () =>
      executeAppWorkflowStep(step, baseCtx(), helpers(logs)),
    )) as Record<string, unknown>;

    assert.equal(fake.state.requests.length, 1);
    assert.deepEqual(fake.state.requests[0]!.body, {
      model: "gpt-image-2.6-sunburst",
      prompt: "A lighthouse at dusk",
      n: 2,
      size: "1536x1024",
      quality: "high",
      output_format: "png",
      background: "transparent",
    });
    assert.equal(result.count, 2);
    const images = result.images as Array<{ path: string; markdown: string }>;
    assert.deepEqual(
      images.map((image) => image.path),
      ["images/lighthouse-1.png", "images/lighthouse-2.png"],
    );
    assert.equal(result.path, "images/lighthouse-1.png");
    assert.match(
      String(result.embed_url),
      /workspace\/file\?path=images%2Flighthouse-1\.png&raw=1$/,
    );
    assert.equal(result.markdown, images[0]!.markdown);
    assert.equal(result.model, "gpt-image-2.6-sunburst");
    assert.ok(result.usage);
    assert.ok(logs.some((line) => line.includes("Generating image with OpenAI")));
    assert.ok(logs.some((line) => line.includes("Saved 2 image(s)")));

    const summary = summarizeStepOutput(result);
    assert.equal(summary.embed_url, result.embed_url);
    assert.equal(summary.markdown, result.markdown);
    assert.match(String(summary.summary), /!\[lighthouse-1\]/);
  });

  it("edits reference images configured on the step", async () => {
    writeReferenceImage("chat-uploads/source.png");
    fake.state.imagePayloads = [Buffer.from("workflow-edited")];
    const logs: string[] = [];
    const step = makeStep({
      prompt: "Make it pop while keeping the subject",
      reference_images: "chat-uploads/source.png",
      filename: "pop.png",
    });
    const result = (await withTeam(TEAM_ON, () =>
      executeAppWorkflowStep(step, baseCtx(), helpers(logs)),
    )) as Record<string, unknown>;
    assert.equal(result.operation, "edit");
    assert.deepEqual(result.reference_images, ["chat-uploads/source.png"]);
    assert.equal(result.path, "images/pop.png");
    assert.equal(fake.state.requests.length, 1);
    assert.equal(fake.state.requests[0]!.url, "/v1/images/edits");
    assert.ok(logs.some((line) => line.includes("Editing image with OpenAI")));
  });

  it("uses the member override when configured", async () => {
    fake.state.imagePayloads = [Buffer.from("override")];
    const logs: string[] = [];
    const overrideMember = "openai-override-member";
    const step = makeStep({
      prompt: "Override member",
      member: overrideMember,
      filename: "override.png",
    });
    try {
      const result = (await withTeam(TEAM_ON, () =>
        executeAppWorkflowStep(step, baseCtx(), helpers(logs)),
      )) as Record<string, unknown>;
      assert.equal(result.path, "images/override.png");
      await withTeam(TEAM_ON, () => {
        assert.equal(
          existsSync(join(memberWorkspaceDir(overrideMember), "images/override.png")),
          true,
        );
      });
    } finally {
      await withTeam(TEAM_ON, () => {
        rmSync(memberWorkspaceDir(overrideMember), { recursive: true, force: true });
      });
    }
  });

  it("errors without a prompt or member context and ignores unknown step types", async () => {
    const logs: string[] = [];
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          executeAppWorkflowStep(
            makeStep({ prompt: "{{input.missing}}" }),
            baseCtx({ input: {} }),
            helpers(logs),
          ),
        /requires a prompt/,
      );
      await assert.rejects(
        () =>
          executeAppWorkflowStep(
            makeStep({ prompt: "A cat" }),
            baseCtx({ defaultMemberId: undefined }),
            helpers(logs),
          ),
        /needs a member context/,
      );
    });
    assert.equal(
      await executeAppWorkflowStep(
        makeStep({}, "openai.unknown"),
        baseCtx(),
        helpers(logs),
      ),
      undefined,
    );
  });
});
