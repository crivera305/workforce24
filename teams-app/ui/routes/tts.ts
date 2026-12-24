import { readBody, safeErrorMessage, sendJson, type RouteContext } from "../http.js";
import {
  resolveTtsVoice,
  synthesizeSpeech,
  synthesizeSpeechStream,
  ttsProviderInfo,
  type SpeechStreamEvent,
} from "../tts/index.js";

export async function handleTtsRoutes({ req, res, pathname }: RouteContext): Promise<boolean> {
  if (req.method === "GET" && pathname === "/api/tts/voices") {
    sendJson(res, 200, ttsProviderInfo());
    return true;
  }

  if (req.method === "POST" && pathname === "/api/tts") {
    let body: {
      text?: unknown;
      voice?: unknown;
      rate?: unknown;
      pitch?: unknown;
      volume?: unknown;
      stream?: unknown;
    };
    try {
      body = (await readBody(req)) as typeof body;
    } catch {
      sendJson(res, 400, { error: "Invalid request body." });
      return true;
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) {
      sendJson(res, 400, { error: "Text is required." });
      return true;
    }
    const voice = resolveTtsVoice(body.voice);
    if (!voice) {
      sendJson(res, 400, { error: "Unknown or unsupported voice." });
      return true;
    }
    const options = {
      text,
      voice: voice.id,
      rate: typeof body.rate === "number" ? body.rate : undefined,
      pitch: typeof body.pitch === "number" ? body.pitch : undefined,
      volume: typeof body.volume === "number" ? body.volume : undefined,
    };

    if (body.stream === true) {
      res.writeHead(200, {
        "content-type": "application/x-ndjson; charset=utf-8",
        "cache-control": "no-store",
        "x-accel-buffering": "no",
      });
      if (typeof res.flushHeaders === "function") res.flushHeaders();
      const controller = new AbortController();
      const onClose = () => controller.abort();
      res.on("close", onClose);
      const emit = (event: SpeechStreamEvent | { type: "error"; message: string }) => {
        if (res.writableEnded || res.destroyed || controller.signal.aborted) return;
        res.write(`${JSON.stringify(event)}\n`);
      };
      try {
        await synthesizeSpeechStream(options, emit, controller.signal);
      } catch (err) {
        emit({ type: "error", message: safeErrorMessage(err) });
      } finally {
        res.off("close", onClose);
        if (!res.writableEnded && !res.destroyed) res.end();
      }
      return true;
    }

    try {
      const audio = await synthesizeSpeech(options);
      res.writeHead(200, {
        "content-type": "audio/mpeg",
        "content-length": String(audio.length),
        "cache-control": "private, max-age=86400",
      });
      res.end(audio);
    } catch (err) {
      sendJson(res, 502, {
        error: "Neural voice synthesis failed.",
        detail: safeErrorMessage(err),
      });
    }
    return true;
  }

  return false;
}
