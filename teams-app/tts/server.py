#!/usr/bin/env python3
"""Self-hosted Kokoro neural TTS sidecar.

Loads the Kokoro ONNX model once at startup and serves small HTTP endpoints on
the Docker Compose network:

  GET  /health      -> readiness probe
  GET  /voices      -> available Kokoro voices
  POST /synthesize  -> {"text", "voice", "speed", "pitch", "volume"} => audio/mpeg

The Node app splits replies into short chunks, calls /synthesize per chunk, and
streams the returned MP3 to the browser (see ui/tts/kokoro-tts.ts).
"""

from __future__ import annotations

import json
import os
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import lameenc
import numpy as np
import onnxruntime as rt
from kokoro_onnx import Kokoro

MODEL_PATH = os.environ.get("KOKORO_MODEL_PATH", "/models/kokoro-v1.0.onnx")
VOICES_PATH = os.environ.get("KOKORO_VOICES_PATH", "/models/voices-v1.0.bin")
HOST = os.environ.get("KOKORO_HOST", "0.0.0.0")
PORT = int(os.environ.get("KOKORO_PORT", "8765"))
MAX_TEXT_LENGTH = int(os.environ.get("KOKORO_MAX_TEXT_LENGTH", "12000"))
MAX_BODY_BYTES = 64 * 1024


def default_kokoro_threads() -> int:
    """Match the CPU quota visible to the container (capped at 8).

    Pinning more threads than available CPUs causes heavy contention: measured
    on a 1 vCPU host, 8 threads made synthesis ~3x slower than 1 thread (30s+
    per chunk, tripping the client timeout). Extra threads still help on larger
    machines, so scale with the available CPUs instead of a fixed default.
    """
    try:
        cpus = len(os.sched_getaffinity(0))
    except (AttributeError, OSError):
        cpus = os.cpu_count() or 1
    return max(1, min(8, cpus))


def resolve_kokoro_threads(raw: object) -> int:
    """KOKORO_THREADS > 0 pins the count; unset/0/invalid picks an automatic value."""
    try:
        configured = int(str(raw).strip()) if raw is not None and str(raw).strip() else 0
    except (TypeError, ValueError):
        configured = 0
    return configured if configured > 0 else default_kokoro_threads()


KOKORO_THREADS = resolve_kokoro_threads(os.environ.get("KOKORO_THREADS"))
# The UI pitch slider is 0..2 with 1 = neutral. Kokoro's ONNX model has no
# pitch input, so we resample the waveform (and compensate the speaking rate
# with Kokoro's speed parameter). The exponent keeps the full slider range
# clearly audible (~0.66x..1.52x fundamental) without chipmunk extremes.
PITCH_EXPONENT = 0.6

# Curated voices exposed by the app. Keep in sync with KOKORO_EDGE_VOICE_MAP in
# ui/tts/kokoro-tts.ts.
VOICE_LANGS = {
    "af_heart": "en-us",
    "af_bella": "en-us",
    "af_aoede": "en-us",
    "af_sarah": "en-us",
    "af_nova": "en-us",
    "am_michael": "en-us",
    "am_fenrir": "en-us",
    "am_puck": "en-us",
    "am_onyx": "en-us",
    "am_liam": "en-us",
}

print(f"[kokoro-tts] loading model from {MODEL_PATH}", flush=True)
session_options = rt.SessionOptions()
if KOKORO_THREADS > 0:
    session_options.intra_op_num_threads = KOKORO_THREADS
    session_options.inter_op_num_threads = 1
session = rt.InferenceSession(
    MODEL_PATH,
    sess_options=session_options,
    providers=["CPUExecutionProvider"],
)
kokoro = Kokoro.from_session(session, VOICES_PATH)
print(
    f"[kokoro-tts] model ready (intra_op threads={KOKORO_THREADS})",
    flush=True,
)

# Kokoro's phonemizer (espeak-ng) is not thread-safe; serialize model calls so
# concurrent HTTP requests cannot corrupt phonemization.
SYNTH_LOCK = threading.Lock()


def clamp(value: object, default: float, low: float, high: float) -> float:
    try:
        parsed = float(value)  # type: ignore[arg-type]
    except (TypeError, ValueError):
        return default
    if not np.isfinite(parsed):
        return default
    return max(low, min(high, parsed))


def pitch_factor(pitch: float) -> float:
    """Map the 0..2 UI pitch (1 = neutral) to a waveform resample ratio."""
    clamped = max(0.0, min(2.0, pitch))
    if abs(clamped - 1.0) < 1e-3:
        return 1.0
    return float(2.0 ** ((clamped - 1.0) * PITCH_EXPONENT))


def _lowpass(samples: np.ndarray, factor: float) -> np.ndarray:
    """Windowed-sinc lowpass applied before decimating by `factor` (> 1)."""
    taps = 31
    grid = np.arange(taps, dtype=np.float64) - (taps - 1) / 2.0
    cutoff = min(1.0, 1.0 / factor)
    kernel = cutoff * np.sinc(cutoff * grid) * np.hanning(taps)
    kernel /= kernel.sum()
    return np.convolve(samples, kernel, mode="same").astype(np.float32)


def resample_for_pitch(audio: np.ndarray, factor: float) -> np.ndarray:
    """Resample by `factor` (>1 = higher and shorter, <1 = lower and longer)."""
    if abs(factor - 1.0) < 1e-3 or len(audio) < 2:
        return audio.astype(np.float32)
    samples = _lowpass(audio, factor) if factor > 1.0 else audio
    out_len = max(1, int(round(len(samples) / factor)))
    positions = np.arange(out_len, dtype=np.float64) * factor
    shifted = np.interp(
        positions,
        np.arange(len(samples), dtype=np.float64),
        samples,
    )
    return shifted.astype(np.float32)


def synthesize_mp3(
    text: str,
    voice: str,
    speed: float,
    volume: float,
    pitch: float = 1.0,
) -> bytes:
    lang = VOICE_LANGS.get(voice)
    if not lang:
        raise ValueError(f"Unknown Kokoro voice: {voice}")
    factor = pitch_factor(pitch)
    # Resampling changes both pitch and duration; synthesize at speed / factor
    # so the final pitch-shifted audio plays at the requested speaking rate.
    model_speed = max(0.25, min(4.0, speed / factor))
    with SYNTH_LOCK:
        samples, sample_rate = kokoro.create(
            text,
            voice=voice,
            speed=model_speed,
            lang=lang,
        )
    audio = resample_for_pitch(np.asarray(samples, dtype=np.float32), factor)
    if volume != 1.0:
        audio = audio * float(volume)
    pcm = (np.clip(audio, -1.0, 1.0) * 32767.0).astype(np.int16).tobytes()
    encoder = lameenc.Encoder()
    encoder.set_bit_rate(48)
    encoder.set_in_sample_rate(int(sample_rate))
    encoder.set_channels(1)
    encoder.set_quality(5)
    encoded = bytes(encoder.encode(pcm)) + bytes(encoder.flush())
    if not encoded:
        raise RuntimeError("Kokoro returned no audio.")
    return encoded


class Handler(BaseHTTPRequestHandler):
    server_version = "kokoro-tts/1.0"
    protocol_version = "HTTP/1.1"

    def log_message(self, fmt: str, *args: object) -> None:
        if os.environ.get("KOKORO_DEBUG"):
            super().log_message(fmt, *args)

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("content-type", "application/json; charset=utf-8")
        self.send_header("content-length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self) -> None:
        path = self.path.split("?", 1)[0]
        if path == "/health":
            self._send_json(
                200,
                {
                    "ok": True,
                    "ready": True,
                    "provider": "kokoro",
                    "voices": sorted(VOICE_LANGS),
                },
            )
            return
        if path == "/voices":
            self._send_json(
                200,
                {"provider": "kokoro", "voices": sorted(VOICE_LANGS)},
            )
            return
        self._send_json(404, {"error": "not_found"})

    def do_POST(self) -> None:
        path = self.path.split("?", 1)[0]
        if path != "/synthesize":
            self._send_json(404, {"error": "not_found"})
            return
        try:
            length = int(self.headers.get("content-length", "0"))
        except ValueError:
            length = 0
        if length <= 0 or length > MAX_BODY_BYTES:
            self._send_json(400, {"error": "Invalid request body."})
            return
        try:
            data = json.loads(self.rfile.read(length).decode("utf-8"))
        except Exception:
            self._send_json(400, {"error": "Invalid request body."})
            return
        if not isinstance(data, dict):
            self._send_json(400, {"error": "Invalid request body."})
            return
        text = str(data.get("text") or "").strip()
        if not text:
            self._send_json(400, {"error": "Text is required."})
            return
        if len(text) > MAX_TEXT_LENGTH:
            self._send_json(
                400,
                {"error": f"Text is too long (max {MAX_TEXT_LENGTH} characters)."},
            )
            return
        voice = str(data.get("voice") or "af_heart").strip()
        if voice not in VOICE_LANGS:
            self._send_json(400, {"error": f"Unknown Kokoro voice: {voice}"})
            return
        speed = clamp(data.get("speed"), 1.0, 0.5, 2.0)
        pitch = clamp(data.get("pitch"), 1.0, 0.0, 2.0)
        volume = clamp(data.get("volume"), 1.0, 0.0, 1.0)
        started = time.perf_counter()
        try:
            audio = synthesize_mp3(text, voice, speed, volume, pitch)
        except Exception as exc:  # noqa: BLE001 - report failure to the app
            print(f"[kokoro-tts] synthesis failed: {exc}", file=sys.stderr, flush=True)
            self._send_json(500, {"error": f"Kokoro synthesis failed: {exc}"})
            return
        elapsed_ms = (time.perf_counter() - started) * 1000
        if os.environ.get("KOKORO_DEBUG"):
            print(
                f"[kokoro-tts] synth voice={voice} chars={len(text)} "
                f"pitch={pitch} bytes={len(audio)} elapsed={elapsed_ms:.0f}ms",
                flush=True,
            )
        self.send_response(200)
        self.send_header("content-type", "audio/mpeg")
        self.send_header("content-length", str(len(audio)))
        self.send_header("cache-control", "no-store")
        self.end_headers()
        self.wfile.write(audio)


def warmup() -> None:
    """Run one tiny synthesis so the first real request does not pay ONNX warmup cost."""
    started = time.perf_counter()
    audio = synthesize_mp3("Ready.", "af_heart", 1.0, 1.0)
    elapsed_ms = (time.perf_counter() - started) * 1000
    print(f"[kokoro-tts] warmup ok ({len(audio)} bytes in {elapsed_ms:.0f}ms)", flush=True)


def main() -> None:
    warmup()
    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print(f"[kokoro-tts] listening on {HOST}:{PORT}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == "__main__":
    main()
