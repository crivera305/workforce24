COMPOSE := docker compose
SERVICE := teams-app
PORT := $(or $(TEAMS_UI_PORT),3924)
STATE_DIR ?= $(if $(TEAMS_STATE_HOST_DIR),$(TEAMS_STATE_HOST_DIR),$(HOME)/.local/state/teams-app)
TEAM_DIR ?= $(if $(TEAMS_TEAM_HOST_DIR),$(TEAMS_TEAM_HOST_DIR),$(HOME)/.local/state/teams-app-config)

.PHONY: secrets-init docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify

secrets-init:
	@node scripts/init-secrets-key.mjs

docker-build:
	$(COMPOSE) build

docker-up:
	@if [ -z "$${TEAMS_SECRETS_KEY:-}" ] && [ -z "$${TEAMS_SECRETS_KEY_FILE:-}" ] \
		&& ! grep -qE '^[[:space:]]*TEAMS_SECRETS_KEY(_FILE)?[[:space:]]*=[[:space:]]*[^[:space:]#]' .env.local .env 2>/dev/null; then \
		echo "No TEAMS_SECRETS_KEY configured. Run 'make secrets-init' (or 'npm run secrets:init' in teams-app/) first."; \
		exit 1; \
	fi
	@if { [ -z "$${TEAMS_UI_USERNAME:-}" ] || [ -z "$${TEAMS_UI_PASSWORD:-}" ]; } \
		&& ! { grep -qE '^[[:space:]]*TEAMS_UI_USERNAME[[:space:]]*=[[:space:]]*[^[:space:]#]' .env.local .env 2>/dev/null \
			&& grep -qE '^[[:space:]]*TEAMS_UI_PASSWORD[[:space:]]*=[[:space:]]*[^[:space:]#]' .env.local .env 2>/dev/null; }; then \
		echo "No portal login configured. Set TEAMS_UI_USERNAME and TEAMS_UI_PASSWORD in teams-app/.env.local (or the host environment) first."; \
		exit 1; \
	fi
	@mkdir -p "$(STATE_DIR)" "$(TEAM_DIR)" && chmod 700 "$(STATE_DIR)" "$(TEAM_DIR)"
	$(COMPOSE) up -d --renew-anon-volumes
	@echo "Teams UI running at http://teams.localhost:$(PORT) (bound to 127.0.0.1)"

docker-down:
	$(COMPOSE) down

docker-bash:
	@if $(COMPOSE) ps --status running --services | grep -qx "$(SERVICE)"; then \
		$(COMPOSE) exec $(SERVICE) bash; \
	else \
		$(COMPOSE) run --rm $(SERVICE) bash; \
	fi

docker-logs:
	$(COMPOSE) logs -f $(SERVICE)

docker-test:
	$(COMPOSE) run --rm $(SERVICE) npm test

docker-verify:
	$(COMPOSE) run --rm $(SERVICE) npm run verify
