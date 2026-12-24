FROM node:22-bookworm-slim

RUN apt-get update \
  && apt-get install -y --no-install-recommends \
    bash \
    bubblewrap \
    ca-certificates \
    curl \
    git \
    openssh-client \
    tar \
    tini \
  && rm -rf /var/lib/apt/lists/*

WORKDIR /app

COPY --chown=node:node package.json package-lock.json ./
RUN npm ci

COPY --chown=node:node . .
RUN mkdir -p /app/runtime && chown node:node /app/runtime

# Bind loopback inside the container by default so a bare `docker run -p`
# stays unreachable from other hosts. docker-compose.yml explicitly sets
# TEAMS_UI_HOST=0.0.0.0 and maps the port to 127.0.0.1 on the host.
ENV TEAMS_UI_HOST=127.0.0.1 \
    TEAMS_UI_PORT=3924 \
    TEAMS_DOCKER_REWRITE_LOCALHOST=1

EXPOSE 3924

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:3924/api/health >/dev/null || exit 1

# Never run the server as root when invoked outside docker-compose (compose
# additionally pins TEAMS_UID/TEAMS_GID to keep bind-mounted files writable).
USER node

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npm", "run", "ui"]
