FROM python:3.11-slim-bookworm

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    KOKORO_MODEL_PATH=/models/kokoro-v1.0.onnx \
    KOKORO_VOICES_PATH=/models/voices-v1.0.bin \
    KOKORO_HOST=0.0.0.0 \
    KOKORO_PORT=8765

WORKDIR /app

COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

COPY server.py ./

# Kokoro v1.0 ONNX model (~310 MB) and the curated voice embeddings (~27 MB).
ADD https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/kokoro-v1.0.onnx /models/kokoro-v1.0.onnx
ADD https://github.com/thewh1teagle/kokoro-onnx/releases/download/model-files-v1.0/voices-v1.0.bin /models/voices-v1.0.bin

RUN useradd --system --uid 10001 --create-home tts \
    && chown -R tts:tts /app /models

USER tts

EXPOSE 8765

HEALTHCHECK --interval=15s --timeout=5s --start-period=30s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/health', timeout=3)" || exit 1

CMD ["python", "/app/server.py"]
