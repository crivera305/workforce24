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

# Agents is its own product/container, but it runs on the shared Teams backend
# modules (`../teams-app/bot`, `../teams-app/ui`, catalog apps). Keep the repo
# layout under /app so those relative imports and `projectRoot` resolve unchanged.
WORKDIR /app

COPY teams-app/package.json teams-app/package-lock.json ./teams-app/
RUN cd teams-app && npm ci

COPY --chown=node:node teams-app/bot ./teams-app/bot
COPY --chown=node:node teams-app/catalog ./teams-app/catalog
COPY --chown=node:node teams-app/team-seeds ./teams-app/team-seeds
COPY --chown=node:node teams-app/ui ./teams-app/ui
COPY --chown=node:node teams-app/scripts ./teams-app/scripts
COPY --chown=node:node teams-app/test/setup-env.ts ./teams-app/test/setup-env.ts
COPY --chown=node:node teams-app/package.json teams-app/tsconfig.json ./teams-app/
# Installable agents/apps live at /marketplace (compose bind-mounts the repo
# copy there read-only so the catalog stays in sync with Teams).
COPY --chown=node:node marketplace /marketplace
COPY --chown=node:node agents-app ./agents-app

# Bind loopback inside the container by default so a bare `docker run -p`
# stays unreachable from other hosts. docker-compose.yml explicitly sets
# AGENTS_UI_HOST=0.0.0.0 and maps the port to 127.0.0.1 on the host.
ENV AGENTS_UI_HOST=127.0.0.1 \
    AGENTS_UI_PORT=4190 \
    AGENTS_STATE_ROOT=/state \
    TEAMS_MARKETPLACE_ROOT=/marketplace

RUN mkdir -p /state && chown node:node /state

EXPOSE 4190

HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4190/api/health >/dev/null || exit 1

# Never run the server as root when invoked outside docker-compose (compose
# additionally pins TEAMS_UID/TEAMS_GID to keep bind-mounted files writable).
USER node

WORKDIR /app/agents-app

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["npm", "start"]
