COMPOSE := docker compose
SERVICE := agents-app
IMAGE := agents-app:latest
PORT := $(or $(AGENTS_UI_PORT),4190)
STATE_DIR ?= $(if $(AGENTS_STATE_HOST_DIR),$(AGENTS_STATE_HOST_DIR),$(HOME)/.local/state/agents-app)

.PHONY: docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify

docker-build:
	$(COMPOSE) build

docker-up:
	@if [ -z "$${TEAMS_SECRETS_KEY:-}" ] && [ -z "$${TEAMS_SECRETS_KEY_FILE:-}" ] \
		&& ! grep -qE '^[[:space:]]*TEAMS_SECRETS_KEY(_FILE)?[[:space:]]*=[[:space:]]*[^[:space:]#]' ../teams-app/.env.local ../teams-app/.env .env.local .env 2>/dev/null; then \
		echo "No TEAMS_SECRETS_KEY configured. Run 'make secrets-init' (in teams-app/) first."; \
		exit 1; \
	fi
	@mkdir -p "$(STATE_DIR)" && chmod 700 "$(STATE_DIR)"
	$(COMPOSE) up -d --build
	@echo "Agents UI running at http://agents.localhost:$(PORT) (bound to 127.0.0.1)"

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

# Run checks in a throwaway container without the host team/state mounts so
# tests never write throwaway workspaces into the checkout.
docker-test: docker-build
	docker run --rm --entrypoint sh $(IMAGE) -c 'cd ../agents-app && npm test'

docker-verify: docker-build
	docker run --rm --entrypoint sh $(IMAGE) -c 'cd ../agents-app && npm run check && npm test'
