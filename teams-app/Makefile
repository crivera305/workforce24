COMPOSE := docker compose
SERVICE := teams-app
PORT := $(or $(TEAMS_UI_PORT),3924)
STATE_DIR ?= $(if $(TEAMS_STATE_HOST_DIR),$(TEAMS_STATE_HOST_DIR),$(HOME)/.local/state/teams-app)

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
	@mkdir -p "$(STATE_DIR)" && chmod 700 "$(STATE_DIR)"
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
