import assert from "node:assert/strict";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import { afterEach, describe, it } from "node:test";
import {
  KOKORO_EDGE_VOICE_MAP,
  kokoroBaseUrl,
  kokoroVoiceId,
} from "../ui/tts/kokoro-tts.js";
import {
  TTS_VOICES,
  resolveTtsVoice,
  synthesizeSpeech,
  synthesizeSpeechStream,
  ttsProviderInfo,
  ttsProviderName,
  type SpeechStreamEvent,
} from "../ui/tts/index.js";
import { splitTtsText } from "../ui/tts/speech-pipeline.js";

const ORIGINAL_ENV = {
  KOKORO_TTS_URL: process.env.KOKORO_TTS_URL,
  KOKORO_TTS_TIMEOUT_MS: process.env.KOKORO_TTS_TIMEOUT_MS,
  TTS_CHUNK_CONCURRENCY: process.env.TTS_CHUNK_CONCURRENCY,
};

function restoreEnv(): void {
  for (const [key, value] of Object.entries(ORIGINAL_ENV)) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
}

afterEach(() => {
  restoreEnv();
});

type MockRequest = {
  text: string;
  voice: string;
  speed: number;
  pitch: number;
  volume: number;
};

async function withMockKokoro(
  handler: (body: MockRequest, res: ServerResponse) => void,
  run: (url: string, requests: MockRequest[]) => Promise<void>,
): Promise<void> {
  const requests: MockRequest[] = [];
  const server = createServer((req: IncomingMessage, res: ServerResponse) => {
    if (req.method !== "POST" || req.url !== "/synthesize") {
      res.writeHead(404).end();
      return;
    }
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => chunks.push(Buffer.from(chunk)));
    req.on("end", () => {
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")) as MockRequest;
      requests.push(body);
      handler(body, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("Mock server did not bind.");
  const url = `http://127.0.0.1:${address.port}`;
  try {
    await run(url, requests);
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe("Kokoro TTS provider", () => {
  it("serves Kokoro as the only TTS provider", () => {
    assert.equal(ttsProviderName(), "kokoro-neural");

    process.env.KOKORO_TTS_URL = "http://tts:8765/";
    process.env.KOKORO_TTS_TIMEOUT_MS = "1234";
    assert.equal(ttsProviderInfo().provider, "kokoro-neural");
    assert.equal(ttsProviderInfo().providerLabel, "Kokoro");
    assert.equal(ttsProviderInfo().voices.length, 10);
    assert.equal(
      ttsProviderInfo().voices.find((voice) => voice.id === "en-US-AvaMultilingualNeural")
        ?.providerVoiceId,
      "af_heart",
    );
    assert.equal(kokoroBaseUrl(), "http://tts:8765");
    delete process.env.KOKORO_TTS_URL;
    assert.equal(kokoroBaseUrl(), "http://127.0.0.1:8766");
  });

  it("maps every curated voice to a distinct Kokoro voice", () => {
    const mappedIds = Object.keys(KOKORO_EDGE_VOICE_MAP);
    assert.deepEqual(
      mappedIds.slice().sort(),
      TTS_VOICES.map((voice) => voice.id).sort(),
    );
    assert.equal(new Set(Object.values(KOKORO_EDGE_VOICE_MAP)).size, TTS_VOICES.length);
    for (const voice of TTS_VOICES) {
      assert.equal(resolveTtsVoice(`edge:${voice.id}`)?.name, voice.name);
      assert.match(kokoroVoiceId(voice.id), /^[ab][fm]_[a-z]+$/);
    }
    assert.equal(kokoroVoiceId("en-US-ChristopherNeural"), "am_onyx");
    assert.equal(kokoroVoiceId("unknown-voice-id"), "af_heart");
  });

  it("streams ordered MP3 chunks from the sidecar and caches repeated chunks", async () => {
    const text =
      `Kokoro stream check ${Date.now()} ${Math.random().toString(36).slice(2, 8)}. ` +
      "The JavaScript fixes are ready to go, but we have two Symfony CVEs that we cannot " +
      "address without upgrading Symfony. There is also a mitigation that is turned off " +
      "in the production config that we need to consider before shipping. " +
      "Once those are addressed, the deployment can proceed safely.";
    const chunks = splitTtsText(text);
    assert.ok(chunks.length >= 2, `expected multiple chunks, got ${chunks.length}`);
    let active = 0;
    let maxActive = 0;

    await withMockKokoro(
      (body, res) => {
        active += 1;
        maxActive = Math.max(maxActive, active);
        const audio = Buffer.from(`mp3:${body.voice}:${body.text}`);
        setTimeout(() => {
          active -= 1;
          res.writeHead(200, { "content-type": "audio/mpeg" }).end(audio);
        }, 5);
      },
      async (url, requests) => {
        process.env.KOKORO_TTS_URL = url;
        const events: SpeechStreamEvent[] = [];
        await synthesizeSpeechStream(
          {
            text,
            voice: "en-US-ChristopherNeural",
            rate: 1.25,
            pitch: 1.35,
            volume: 0.8,
          },
          (event) => events.push(event),
        );

        assert.equal(requests.length, chunks.length);
        assert.equal(maxActive, 1, "Kokoro requests should be serialized");
        for (const request of requests) {
          assert.equal(request.voice, "am_onyx");
          assert.equal(request.speed, 1.25);
          assert.equal(request.pitch, 1.35);
          assert.equal(request.volume, 0.8);
        }
        assert.deepEqual(
          requests.map((request) => request.text),
          chunks,
        );
        assert.deepEqual(events[0], {
          type: "start",
          total: chunks.length,
          voice: "en-US-ChristopherNeural",
        });
        assert.deepEqual(events.at(-1), { type: "done" });

        const audioEvents = events.filter(
          (event): event is Extract<SpeechStreamEvent, { type: "audio" }> =>
            event.type === "audio",
        );
        assert.equal(audioEvents.length, chunks.length);
        assert.deepEqual(
          audioEvents.map((event) => event.index),
          chunks.map((_chunk, index) => index),
        );
        for (const event of audioEvents) {
          const chunk = chunks[event.index];
          assert.equal(
            Buffer.from(event.data, "base64").toString("utf8"),
            `mp3:am_onyx:${chunk}`,
          );
        }
        const doneEvents = events.filter((event) => event.type === "chunk-done");
        assert.equal(doneEvents.length, chunks.length);

        // A repeated request is served from the in-memory audio cache.
        const before = requests.length;
        const audio = await synthesizeSpeech({
          text,
          voice: "en-US-ChristopherNeural",
          rate: 1.25,
          pitch: 1.35,
          volume: 0.8,
        });
        assert.equal(requests.length, before);
        assert.equal(
          audio.toString("utf8"),
          chunks.map((chunk) => `mp3:am_onyx:${chunk}`).join(""),
        );

        // A different pitch must not reuse the earlier cached audio.
        await synthesizeSpeech({
          text,
          voice: "en-US-ChristopherNeural",
          rate: 1.25,
          pitch: 0.8,
          volume: 0.8,
        });
        assert.equal(requests.length, before + chunks.length);
        assert.ok(requests.slice(before).every((request) => request.pitch === 0.8));
      },
    );
  });

  it("reports slow-chunk timeouts as chunk errors instead of hanging", async () => {
    let attempts = 0;
    await withMockKokoro(
      (_body, res) => {
        attempts += 1;
        setTimeout(() => {
          if (res.writableEnded || res.destroyed) return;
          res.writeHead(200, { "content-type": "audio/mpeg" }).end(Buffer.from("late-audio"));
        }, 300);
      },
      async (url) => {
        process.env.KOKORO_TTS_URL = url;
        process.env.KOKORO_TTS_TIMEOUT_MS = "50";
        const events: SpeechStreamEvent[] = [];
        await synthesizeSpeechStream(
          { text: `Slow chunk check ${Date.now()}.`, voice: "en-US-AvaMultilingualNeural" },
          (event) => events.push(event),
        );
        const errors = events.filter(
          (event): event is Extract<SpeechStreamEvent, { type: "chunk-error" }> =>
            event.type === "chunk-error",
        );
        assert.equal(errors.length, 1);
        assert.match(errors[0].message, /timed out after 50ms/);
        assert.equal(attempts, 2, "expected one retry after a timeout");
        assert.equal(events.at(-1)?.type, "done");
      },
    );
  });

  it("reports sidecar failures as chunk errors and rejects single-shot synthesis", async () => {
    let attempts = 0;
    await withMockKokoro(
      (_body, res) => {
        attempts += 1;
        res.writeHead(503, { "content-type": "application/json" }).end(
          JSON.stringify({ error: "Mock sidecar unavailable." }),
        );
      },
      async (url) => {
        process.env.KOKORO_TTS_URL = url;
        const text = `Failure check ${Date.now()} ${Math.random().toString(36).slice(2, 8)}.`;
        const events: SpeechStreamEvent[] = [];
        await synthesizeSpeechStream(
          { text, voice: "en-US-AvaMultilingualNeural" },
          (event) => events.push(event),
        );
        const errors = events.filter(
          (event): event is Extract<SpeechStreamEvent, { type: "chunk-error" }> =>
            event.type === "chunk-error",
        );
        assert.equal(errors.length, 1);
        assert.match(errors[0].message, /Mock sidecar unavailable/);
        assert.equal(events.at(-1)?.type, "done");
        assert.equal(attempts, 2, "expected one retry per chunk");

        await assert.rejects(
          () => synthesizeSpeech({ text, voice: "en-US-AvaMultilingualNeural" }),
          /Mock sidecar unavailable/,
        );
      },
    );
  });
});
