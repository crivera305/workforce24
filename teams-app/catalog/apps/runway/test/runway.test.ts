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
import { validateRunwayCredentials } from "../host/credentials.js";
import { buildRunwayMemberTools } from "../host/member-tools.js";
import {
  parseRunwayImageList,
  resolveRunwayModel,
  sanitizeVideoFilename,
  generateRunwayVideo,
} from "../host/runway.js";
import { executeAppWorkflowStep, workflowSteps } from "../host/workflow.js";
import type { WorkflowExecuteHelpers } from "../../../../bot/lib/app-plugin.js";
import { listMemberLogs } from "../../../../bot/lib/member-logs.js";
import {
  memberLogsPath,
  memberWorkspaceDir,
  withTeam,
} from "../../../../bot/lib/paths.js";
import { assignMemberApp, createMember } from "../../../../bot/lib/team.js";
import { updateTeam, updateTeamSecrets } from "../../../../bot/lib/team-settings.js";
import type { StepRunContext, WorkflowStep } from "../../../../bot/lib/types.js";
import {
  workflowConfigString,
  workflowIsTruthyWhen,
} from "../../../../bot/lib/workflow-step-kit.js";
import { readYamlFile } from "../../../../bot/lib/yaml.js";
import {
  createMaterializedTempTeam,
  removeTempTeam,
} from "../../../../test/temp-team.js";

const SECRET_KEY = "key_test_runway_secret_1234567890";
const TEAM_ON = createMaterializedTempTeam("runway-on");
const TEAM_OFF = createMaterializedTempTeam("runway-off");
const MEMBER = "runway-tester";
const APP_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

type RecordedRequest = {
  method: string;
  url: string;
  headers: IncomingHttpHeaders;
  body: Record<string, unknown> | null;
  rawBody: Buffer;
};

type FakeResponse = { status: number; body: unknown };

type FakeTask = {
  status: string;
  progress?: number;
  output?: string[];
  failure?: string;
  failureCode?: string;
  cost?: { credits: number };
};

type FakeRunwayState = {
  requests: RecordedRequest[];
  taskResponses: FakeTask[];
  createOverride: FakeResponse | null;
  orgOverride: FakeResponse | null;
  uploadBodies: Buffer[];
  videoBytes: Buffer;
};

const PNG_BYTES = Buffer.concat([
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
  Buffer.from("runway-test-image"),
]);

const fake = {
  server: null as unknown as Server,
  origin: "",
  state: {
    requests: [],
    taskResponses: [],
    createOverride: null,
    orgOverride: null,
    uploadBodies: [],
    videoBytes: Buffer.from("FAKE-MP4-VIDEO-BYTES"),
  } as FakeRunwayState,
};

function resetFakeState(): void {
  fake.state.requests = [];
  fake.state.taskResponses = [];
  fake.state.createOverride = null;
  fake.state.orgOverride = null;
  fake.state.uploadBodies = [];
  fake.state.videoBytes = Buffer.from("FAKE-MP4-VIDEO-BYTES");
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "content-type": "application/json" });
  res.end(JSON.stringify(body));
}

async function startFakeRunway(): Promise<void> {
  fake.server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(chunk as Buffer));
    req.on("end", () => {
      const rawBody = Buffer.concat(chunks);
      const raw = rawBody.toString("utf8");
      let body: Record<string, unknown> | null = null;
      if (raw && String(req.headers["content-type"] || "").includes("application/json")) {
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

      if (req.method === "POST" && url === "/upload-target") {
        fake.state.uploadBodies.push(rawBody);
        res.writeHead(200);
        res.end("");
        return;
      }

      if (req.method === "GET" && url === "/files/out.mp4") {
        res.writeHead(200, { "content-type": "video/mp4" });
        res.end(fake.state.videoBytes);
        return;
      }

      const isApiRoute = url.startsWith("/v1/");
      if (isApiRoute) {
        const auth = req.headers.authorization;
        const version = req.headers["x-runway-version"];
        if (auth !== `Bearer ${SECRET_KEY}`) {
          sendJson(res, 401, { error: "Incorrect API key provided" });
          return;
        }
        if (version !== "2024-11-06") {
          sendJson(res, 400, { error: "Missing or invalid X-Runway-Version header" });
          return;
        }
      }

      if (req.method === "GET" && url === "/v1/organization") {
        sendJson(
          res,
          fake.state.orgOverride?.status ?? 200,
          fake.state.orgOverride?.body ?? {
            creditBalance: 420,
            tier: { maxMonthlyCreditSpend: 1000, models: {} },
            usage: { models: {} },
          },
        );
        return;
      }

      if (req.method === "POST" && url === "/v1/uploads") {
        sendJson(res, 200, {
          uploadUrl: `${fake.origin}/upload-target`,
          fields: { key: "uploads/image.png", policy: "test-policy" },
          runwayUri: "runway://uploaded-image-1",
        });
        return;
      }

      if (
        req.method === "POST" &&
        (url === "/v1/text_to_video" || url === "/v1/image_to_video")
      ) {
        if (fake.state.createOverride) {
          sendJson(res, fake.state.createOverride.status, fake.state.createOverride.body);
          return;
        }
        sendJson(res, 200, { id: "task-123", estimatedCost: { credits: 40 } });
        return;
      }

      const taskMatch = /^\/v1\/tasks\/([^/?]+)$/.exec(url);
      if (req.method === "GET" && taskMatch) {
        const queue = fake.state.taskResponses;
        const next =
          queue.length > 1
            ? queue.shift()!
            : queue[0] ?? {
                status: "SUCCEEDED",
                output: [`${fake.origin}/files/out.mp4`],
                cost: { credits: 36 },
              };
        const payload: Record<string, unknown> = {
          id: taskMatch[1],
          createdAt: new Date().toISOString(),
          status: next.status,
          ...(next.progress !== undefined ? { progress: next.progress } : {}),
          ...(next.output ? { output: next.output } : {}),
          ...(next.failure ? { failure: next.failure } : {}),
          ...(next.failureCode ? { failureCode: next.failureCode } : {}),
          ...(next.cost ? { cost: next.cost } : {}),
        };
        sendJson(res, 200, payload);
        return;
      }

      sendJson(res, 404, { error: `unexpected fake route ${req.method} ${url}` });
    });
  });
  await new Promise<void>((resolve) => {
    fake.server.listen(0, "127.0.0.1", () => resolve());
  });
  const address = fake.server.address();
  if (!address || typeof address === "string") {
    throw new Error("fake Runway server did not bind");
  }
  fake.origin = `http://127.0.0.1:${address.port}`;
}

async function stopFakeRunway(): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    fake.server.close((err) => (err ? reject(err) : resolve()));
  });
}

function writeWorkspaceImage(relPath: string, bytes = PNG_BYTES): void {
  withTeam(TEAM_ON, () => {
    const target = join(memberWorkspaceDir(MEMBER), relPath);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, bytes);
  });
}

const originalRunwayKeyEnv = process.env.RUNWAYML_API_SECRET;
const originalRunwayBaseEnv = process.env.RUNWAY_API_BASE_URL;

before(async () => {
  await startFakeRunway();
  process.env.RUNWAY_API_BASE_URL = fake.origin;
  process.env.RUNWAY_POLL_INTERVAL_MS = "5";
  if (originalRunwayKeyEnv === undefined) delete process.env.RUNWAYML_API_SECRET;
  else process.env.RUNWAYML_API_SECRET = "";

  await withTeam(TEAM_ON, async () => {
    updateTeam({
      settings: { enabled_apps: ["runway"], installed_apps: ["runway"] },
    });
    updateTeamSecrets({ RUNWAYML_API_SECRET: SECRET_KEY });
    await createMember({
      id: MEMBER,
      name: "Runway Tester",
      description: "Tests Runway video generation.",
      provider: "cursor",
      model: "auto",
    });
    assignMemberApp(MEMBER, "runway", {
      tools: ["runway.video"],
      procedures: ["runway.video.generate", "runway.video.animate-images"],
    });
  });

  withTeam(TEAM_OFF, () => {
    updateTeam({ settings: { enabled_apps: [], installed_apps: ["runway"] } });
    updateTeamSecrets({ RUNWAYML_API_SECRET: SECRET_KEY });
  });
});

beforeEach(() => {
  resetFakeState();
  process.env.RUNWAY_API_BASE_URL = fake.origin;
  withTeam(TEAM_ON, () => {
    updateTeam({ settings: { enabled_apps: ["runway"] } });
    updateTeamSecrets({ RUNWAYML_API_SECRET: SECRET_KEY });
    rmSync(memberWorkspaceDir(MEMBER), { recursive: true, force: true });
    rmSync(memberLogsPath(MEMBER), { force: true });
  });
});

after(async () => {
  await stopFakeRunway();
  if (originalRunwayKeyEnv === undefined) delete process.env.RUNWAYML_API_SECRET;
  else process.env.RUNWAYML_API_SECRET = originalRunwayKeyEnv;
  if (originalRunwayBaseEnv === undefined) delete process.env.RUNWAY_API_BASE_URL;
  else process.env.RUNWAY_API_BASE_URL = originalRunwayBaseEnv;
  delete process.env.RUNWAY_POLL_INTERVAL_MS;
  removeTempTeam(TEAM_ON);
  removeTempTeam(TEAM_OFF);
});

function postRequests(): RecordedRequest[] {
  return fake.state.requests.filter(
    (request) =>
      request.method === "POST" &&
      (request.url === "/v1/text_to_video" || request.url === "/v1/image_to_video"),
  );
}

describe("Runway app package", () => {
  it("registers the plugin contract and workflow step", () => {
    assert.equal(plugin.id, "runway");
    assert.equal(typeof plugin.chatOrder, "number");
    assert.deepEqual(plugin.secretKeys, ["RUNWAYML_API_SECRET"]);
    assert.deepEqual(plugin.publicSecretKeys, []);
    assert.equal(typeof plugin.executeWorkflowStep, "function");
    assert.equal(typeof plugin.buildMemberTools, "function");
    assert.equal(typeof plugin.handleTeamRoute, "function");
    assert.deepEqual(
      (plugin.workflowSteps || []).map((step) => step.type),
      ["runway.generate_video"],
    );
    assert.equal(workflowSteps.length, 1);
  });

  it("ships app metadata and starter workflows", () => {
    const appYaml = readYamlFile<Record<string, unknown>>(join(APP_ROOT, "app.yaml"));
    assert.equal(appYaml.id, "runway");
    assert.equal(appYaml.name, "Runway");
    assert.equal(appYaml.version, "1.0.0");
    assert.deepEqual(appYaml.tools, ["runway.video"]);

    const generate = readYamlFile<Record<string, any>>(
      join(APP_ROOT, "workflows", "runway-generate-video", "workflow.yaml"),
    );
    assert.equal(generate.name, "Runway: Generate Video");
    assert.equal(generate.steps[0].type, "runway.generate_video");
    const images = readYamlFile<Record<string, any>>(
      join(APP_ROOT, "workflows", "runway-images-to-video", "workflow.yaml"),
    );
    assert.equal(images.name, "Runway: Turn Multiple Images into a Video");
    assert.equal(images.steps[0].config.mode, "references");
  });

  it("validates model IDs, ratios, parsers, and filenames", () => {
    assert.equal(resolveRunwayModel(undefined).id, "seedance2_5");
    assert.equal(resolveRunwayModel("kling_4_5").id, "kling_4_5");
    assert.throws(() => resolveRunwayModel("sora"), /Unknown Runway model/);
    assert.deepEqual(parseRunwayImageList("images/a.png, images/b.png"), [
      "images/a.png",
      "images/b.png",
    ]);
    assert.deepEqual(
      parseRunwayImageList('[\n  {"path":"images/a.png"},\n  {"path":"images/b.png"}\n]'),
      ["images/a.png", "images/b.png"],
    );
    assert.equal(sanitizeVideoFilename("../../My Clip!.mov"), "My-Clip.mp4");
    assert.match(sanitizeVideoFilename(undefined), /^runway-video-[0-9a-f]{8}\.mp4$/);
  });
});

describe("Runway credential validation", () => {
  it("validates a pasted key against the organization endpoint", async () => {
    const result = (await validateRunwayCredentials(SECRET_KEY)) as Record<string, unknown>;
    assert.equal(result.ok, true);
    assert.equal(result.source, "input");
    assert.equal(result.credit_balance, 420);
    const request = fake.state.requests[0]!;
    assert.equal(request.method, "GET");
    assert.equal(request.url, "/v1/organization");
    assert.equal(request.headers.authorization, `Bearer ${SECRET_KEY}`);
    assert.equal(request.headers["x-runway-version"], "2024-11-06");
  });

  it("validates the saved team secret when no key is submitted", async () => {
    const result = (await withTeam(TEAM_ON, () =>
      validateRunwayCredentials(""),
    )) as Record<string, unknown>;
    assert.equal(result.ok, true);
    assert.equal(result.source, "saved");
  });

  it("reports readable errors without echoing the key", async () => {
    const result = (await validateRunwayCredentials("key_wrong_secret")) as Record<string, unknown>;
    assert.equal(result.ok, false);
    assert.match(String(result.error), /Incorrect API key provided/);
    assert.equal(String(result.error).includes("key_wrong_secret"), false);
  });
});

describe("Runway video generation", () => {
  it("generates a text-to-video clip with the default Seedance model and saves it", async () => {
    const result = await withTeam(TEAM_ON, () =>
      generateRunwayVideo({
        memberId: MEMBER,
        prompt: "A drone flies over a misty lake at sunrise",
        filename: "lake.mp4",
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      }),
    );

    const posts = postRequests();
    assert.equal(posts.length, 1);
    assert.equal(posts[0]!.url, "/v1/text_to_video");
    assert.equal(posts[0]!.headers.authorization, `Bearer ${SECRET_KEY}`);
    assert.equal(posts[0]!.headers["x-runway-version"], "2024-11-06");
    assert.deepEqual(posts[0]!.body, {
      model: "seedance2_5",
      promptText: "A drone flies over a misty lake at sunrise",
      duration: 5,
      ratio: "1280:720",
      audio: true,
      outputFormat: "mp4",
    });

    assert.equal(result.task_id, "task-123");
    assert.equal(result.model, "seedance2_5");
    assert.equal(result.mode, "text");
    assert.equal(result.path, "videos/lake.mp4");
    assert.equal(result.bytes, fake.state.videoBytes.length);
    assert.equal(result.credits_used, 36);
    assert.equal(result.preview_url, result.embed_url);
    assert.match(
      result.preview_url,
      new RegExp(`/api/team/${TEAM_ON}/members/${MEMBER}/workspace/file\\?path=videos%2Flake\\.mp4&raw=1`),
    );
    assert.equal(result.markdown, `![Runway video: lake.mp4](${result.embed_url})`);
    assert.ok(result.text.includes(result.markdown));

    withTeam(TEAM_ON, () => {
      assert.deepEqual(
        readFileSync(join(memberWorkspaceDir(MEMBER), "videos/lake.mp4")),
        fake.state.videoBytes,
      );
      assert.equal(
        existsSync(join(memberWorkspaceDir(MEMBER), "videos/.runway/tasks/task-123.json")),
        true,
      );
    });

    const taskPolls = fake.state.requests.filter((request) => request.url === "/v1/tasks/task-123");
    assert.ok(taskPolls.length >= 1);
  });

  it("uses multiple workspace images as reference images in one video", async () => {
    writeWorkspaceImage("images/scene-1.png");
    writeWorkspaceImage("images/scene-2.png");

    const result = await withTeam(TEAM_ON, () =>
      generateRunwayVideo({
        memberId: MEMBER,
        prompt: "Combine the two scenes into one continuous tracking shot",
        images: ["images/scene-1.png", "images/scene-2.png"],
        duration: 8,
        ratio: "16:9",
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      }),
    );

    const request = postRequests()[0]!;
    assert.equal(request.url, "/v1/text_to_video");
    assert.equal(request.body!.model, "seedance2_5");
    assert.equal(request.body!.duration, 8);
    assert.equal(request.body!.ratio, "1280:720");
    assert.equal(request.body!.promptImage, undefined);
    const references = request.body!.references as Array<{ uri: string }>;
    assert.equal(references.length, 2);
    assert.ok(references[0]!.uri.startsWith("data:image/png;base64,"));
    assert.ok(references[1]!.uri.startsWith("data:image/png;base64,"));
    assert.equal(result.mode, "references");
    assert.equal(result.image_count, 2);
    assert.match(result.path, /^videos\/runway-video-[0-9a-f]{8}\.mp4$/);
  });

  it("animates first and last keyframes with Kling 4.5", async () => {
    writeWorkspaceImage("images/start.png");
    writeWorkspaceImage("images/end.png");

    const result = await withTeam(TEAM_ON, () =>
      generateRunwayVideo({
        memberId: MEMBER,
        prompt: "Smooth camera transition between the frames",
        images: ["images/start.png", "images/end.png"],
        model: "kling_4_5",
        mode: "keyframes",
        ratio: "auto_480p",
        duration: "auto",
        filename: "kling-transition.mp4",
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      }),
    );

    const request = postRequests()[0]!;
    assert.equal(request.url, "/v1/image_to_video");
    assert.equal(request.body!.model, "kling_4_5");
    assert.equal(request.body!.ratio, "auto_480p");
    assert.equal(request.body!.duration, "auto");
    assert.equal(request.body!.audio, undefined);
    assert.equal(request.body!.outputFormat, undefined);
    const frames = request.body!.promptImage as Array<{ uri: string; position: string }>;
    assert.deepEqual(
      frames.map((frame) => frame.position),
      ["first", "last"],
    );
    assert.equal(result.mode, "keyframes");
    assert.equal(result.audio, undefined);
  });

  it("validates keyframe ratios, audio, and model capabilities before calling the API", async () => {
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Transition",
            images: ["https://example.com/a.png", "https://example.com/b.png"],
            model: "kling_4_5",
            mode: "keyframes",
            ratio: "1920:1080",
          }),
        /ratio must be auto_1080p or auto_480p/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Transition",
            images: ["https://example.com/a.png"],
            model: "muse_video_2",
            mode: "keyframes",
          }),
        /does not support keyframes/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Transition",
            images: ["https://example.com/a.png"],
            model: "kling_4_5",
            audio: "off",
          }),
        /always generates native audio/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "References",
            images: Array.from({ length: 3 }, (_, index) => `https://example.com/${index}.png`),
            model: "kling_4_5",
            mode: "references",
          }),
        /does not support reference images/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });

  it("supports Muse Video 2 tagged references and PixVerse endpoints", async () => {
    await withTeam(TEAM_ON, async () => {
      const muse = await generateRunwayVideo({
        memberId: MEMBER,
        prompt: "@Image1 walks into the studio from @Image2",
        images: ["https://example.com/hero.png", "https://example.com/studio.png"],
        model: "muse_video_2",
        ratio: "21:9",
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      });
      assert.equal(muse.duration, 10);
      assert.equal(muse.ratio, "1680:720");
      let request = postRequests().at(-1)!;
      assert.equal(request.url, "/v1/text_to_video");
      assert.equal(request.body!.audio, undefined);
      assert.deepEqual(request.body!.references, [
        { uri: "https://example.com/hero.png", tag: "Image1" },
        { uri: "https://example.com/studio.png", tag: "Image2" },
      ]);

      resetFakeState();
      const pixverseRefs = await generateRunwayVideo({
        memberId: MEMBER,
        prompt: "Product reveal combining @Image1 and @Image2",
        images: ["https://example.com/a.png", "https://example.com/b.png"],
        model: "pixverse_v7",
        resolution: "1080p",
        audio: "off",
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      });
      assert.equal(pixverseRefs.mode, "references");
      assert.equal(pixverseRefs.ratio, "auto");
      assert.equal(pixverseRefs.resolution, "1080p");
      assert.equal(pixverseRefs.audio, false);
      request = postRequests().at(-1)!;
      assert.equal(request.url, "/v1/text_to_video");
      assert.equal(request.body!.ratio, "auto");
      assert.equal(request.body!.resolution, "1080p");
      assert.equal(request.body!.audio, false);
      assert.equal((request.body!.references as unknown[]).length, 2);

      resetFakeState();
      const pixverseFrame = await generateRunwayVideo({
        memberId: MEMBER,
        prompt: "Animate the frame",
        images: ["https://example.com/frame.png"],
        model: "pixverse_v7",
        resolution: "720p",
        audio: "on",
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      });
      assert.equal(pixverseFrame.mode, "keyframes");
      assert.equal(pixverseFrame.ratio, undefined);
      request = postRequests().at(-1)!;
      assert.equal(request.url, "/v1/image_to_video");
      assert.equal(request.body!.ratio, undefined);
      assert.equal(request.body!.resolution, "720p");
      assert.equal(request.body!.audio, true);
    });
  });

  it("uploads large workspace images via ephemeral uploads instead of data URIs", async () => {
    const large = Buffer.alloc(3_400_000, 0);
    PNG_BYTES.copy(large, 0);
    writeWorkspaceImage("images/huge.png", large);

    const result = await withTeam(TEAM_ON, () =>
      generateRunwayVideo({
        memberId: MEMBER,
        prompt: "Use the uploaded image",
        images: ["images/huge.png"],
        pollIntervalMs: 2,
        pollTimeoutMs: 5000,
      }),
    );

    const uploadSession = fake.state.requests.find((request) => request.url === "/v1/uploads");
    assert.ok(uploadSession);
    assert.deepEqual(uploadSession!.body, {
      filename: "huge.png",
      type: "ephemeral",
    });
    assert.equal(fake.state.uploadBodies.length, 1);
    assert.ok(fake.state.uploadBodies[0]!.length > 3_400_000);
    const request = postRequests()[0]!;
    assert.deepEqual(request.body!.promptImage, [
      { uri: "runway://uploaded-image-1", position: "first" },
    ]);
    assert.equal(result.mode, "keyframes");
  });

  it("rejects missing, unsafe, or invalid source images before calling Runway", async () => {
    writeWorkspaceImage("images/not-image.bin", Buffer.from("plain text"));
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Motion",
            images: ["images/missing.png"],
          }),
        /Source image not found/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Motion",
            images: ["../escape.png"],
          }),
        /escapes member workspace/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Motion",
            images: ["images/not-image.bin"],
          }),
        /Unsupported image type/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "",
            images: [],
          }),
        /A prompt is required/,
      );
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "x".repeat(2050),
            model: "pixverse_v7",
          }),
        /2,048 UTF-8 bytes or fewer/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });

  it("surfaces failed tasks and submit errors readably", async () => {
    fake.state.taskResponses = [
      { status: "RUNNING", progress: 0.25 },
      {
        status: "FAILED",
        failure: "Blocked by safety filter",
        failureCode: "SAFETY.INPUT.TEXT",
      },
    ];
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Unsafe prompt",
            pollIntervalMs: 2,
            pollTimeoutMs: 5000,
          }),
        /failed \(task task-123\): Blocked by safety filter \(SAFETY\.INPUT\.TEXT\)/,
      );
    });

    resetFakeState();
    fake.state.taskResponses = [{ status: "RUNNING", progress: 0.1 }];
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Slow render",
            pollIntervalMs: 5,
            pollTimeoutMs: 25,
          }),
        /timed out/,
      );
    });

    resetFakeState();
    fake.state.createOverride = {
      status: 401,
      body: { error: `Invalid key ${SECRET_KEY}` },
    };
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          generateRunwayVideo({
            memberId: MEMBER,
            prompt: "Auth error test",
            pollIntervalMs: 2,
            pollTimeoutMs: 5000,
          }),
        (err: unknown) => {
          const message = err instanceof Error ? err.message : String(err);
          assert.match(message, /Runway rejected the request \(HTTP 401\)/);
          assert.match(message, /\[REDACTED\]/);
          assert.equal(message.includes(SECRET_KEY), false);
          return true;
        },
      );
    });
  });

  it("requires the Runway app enabled, a configured key, and a member", async () => {
    await withTeam(TEAM_OFF, async () => {
      await assert.rejects(
        () =>
          generateRunwayVideo({ memberId: MEMBER, prompt: "A cat" }),
        /not enabled for this team/,
      );
    });

    await withTeam(TEAM_ON, async () => {
      updateTeamSecrets({ RUNWAYML_API_SECRET: "-" });
      try {
        await assert.rejects(
          () =>
            generateRunwayVideo({ memberId: MEMBER, prompt: "A cat" }),
          /RUNWAYML_API_SECRET is not configured/,
        );
      } finally {
        updateTeamSecrets({ RUNWAYML_API_SECRET: SECRET_KEY });
      }
      await assert.rejects(
        () => generateRunwayVideo({ memberId: "", prompt: "A cat" }),
        /needs a member context/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });
});

describe("Runway member tools", () => {
  const toolCtx = {
    memberId: MEMBER,
    secrets: { RUNWAYML_API_SECRET: true },
    apps: [
      {
        id: "runway",
        assignment: {
          permissions: {
            tools: ["runway.video"],
            procedures: ["runway.video.generate"],
          },
        },
      },
    ],
  };

  it("gates tools by app enablement, configured key, and permissions", () => {
    withTeam(TEAM_ON, () => {
      assert.equal(buildRunwayMemberTools(toolCtx).length, 1);
      assert.deepEqual(buildRunwayMemberTools({ ...toolCtx, apps: [] }), []);
      assert.deepEqual(
        buildRunwayMemberTools({ ...toolCtx, secrets: { RUNWAYML_API_SECRET: false } }),
        [],
      );
      assert.deepEqual(
        buildRunwayMemberTools({
          ...toolCtx,
          apps: [{ id: "runway", assignment: { permissions: { tools: ["runway.other"] } } }],
        }),
        [],
      );
    });
    withTeam(TEAM_OFF, () => {
      assert.deepEqual(buildRunwayMemberTools(toolCtx), []);
    });
  });

  it("exposes schema, executes a generation, and logs the action", async () => {
    const tools = buildRunwayMemberTools(toolCtx);
    const tool = tools[0]!;
    assert.equal(tool.name, "runway_generate_video");
    const params = tool.parameters as Record<string, any>;
    assert.deepEqual(params.required, ["prompt"]);
    assert.ok(params.properties.model.enum.includes("seedance2_5"));

    const result = (await withTeam(TEAM_ON, () =>
      tool.execute({
        prompt: "A lighthouse beam sweeps across foggy water",
        model: "seedance2_6",
        duration: "6",
        ratio: "16:9",
        filename: "lighthouse.mp4",
      }),
    )) as Record<string, unknown>;
    assert.equal(result.ok, true);
    assert.equal(result.model, "seedance2_6");
    assert.equal(result.path, "videos/lighthouse.mp4");
    const request = postRequests()[0]!;
    assert.equal(request.body!.model, "seedance2_6");
    assert.equal(request.body!.duration, 6);
    assert.equal(request.body!.ratio, "1280:720");

    const logs = await withTeam(TEAM_ON, () => listMemberLogs(MEMBER));
    assert.ok(
      logs.some(
        (entry) =>
          entry.source === "runway.video" &&
          String(entry.message).includes("videos/lighthouse.mp4"),
      ),
    );
  });
});

describe("Runway workflow step", () => {
  const helpers = (logs: string[]): WorkflowExecuteHelpers => ({
    configString: (step, key, ctx) => workflowConfigString(step, key, ctx),
    isTruthyWhen: workflowIsTruthyWhen,
    log: (message) => logs.push(message),
  });
  const makeStep = (config: Record<string, unknown>): WorkflowStep => ({
    id: "step-1",
    name: "Generate video",
    type: "runway.generate_video",
    config,
  });
  const baseCtx = (overrides: Partial<StepRunContext> = {}): StepRunContext => ({
    defaultMemberId: MEMBER,
    input: {
      prompt: "A paper boat sails down a rainy street",
      images: "images/scene-1.png\nimages/scene-2.png",
      filename: "paper-boat.mp4",
    },
    previous: {},
    steps: {},
    ...overrides,
  });

  it("executes with rendered templates, logs progress, and returns video outputs", async () => {
    writeWorkspaceImage("images/scene-1.png");
    writeWorkspaceImage("images/scene-2.png");
    const logs: string[] = [];
    const step = makeStep({
      prompt: "{{input.prompt}}",
      images: "{{input.images}}",
      mode: "references",
      model: "seedance2_5",
      duration: "5",
      ratio: "16:9",
      audio: "off",
      filename: "{{input.filename}}",
    });

    const result = (await withTeam(TEAM_ON, async () =>
      executeAppWorkflowStep(step, baseCtx(), helpers(logs)),
    )) as Record<string, unknown>;

    const request = postRequests()[0]!;
    assert.equal(request.url, "/v1/text_to_video");
    assert.equal(request.body!.mode, undefined);
    assert.equal(request.body!.audio, false);
    assert.equal(request.body!.duration, 5);
    assert.equal((request.body!.references as unknown[]).length, 2);
    assert.equal(result.path, "videos/paper-boat.mp4");
    assert.equal(result.mode, "references");
    assert.match(String(result.markdown), /^!\[Runway video: paper-boat\.mp4\]\(/);
    assert.ok(logs.some((line) => line.includes("Submitting seedance2_5 references request")));
    assert.ok(logs.some((line) => line.includes("Runway task task-123: SUCCEEDED")));
    assert.ok(logs.some((line) => line.includes("Saved video to videos/paper-boat.mp4")));
  });

  it("requires a member and a prompt for non-keyframe runs", async () => {
    await withTeam(TEAM_ON, async () => {
      await assert.rejects(
        () =>
          executeAppWorkflowStep(
            makeStep({ prompt: "A cat" }),
            baseCtx({ defaultMemberId: "" }),
            helpers([]),
          ),
        /needs a member context/,
      );
      await assert.rejects(
        () =>
          executeAppWorkflowStep(
            makeStep({ prompt: "  ", model: "seedance2_5" }),
            baseCtx(),
            helpers([]),
          ),
        /requires a prompt/,
      );
    });
    assert.equal(fake.state.requests.length, 0);
  });
});
