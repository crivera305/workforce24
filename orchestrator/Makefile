COMPOSE := docker compose
SERVICE := orchestrator
PORT := $(or $(WORKFORCE_UI_PORT),3924)

.PHONY: docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify

docker-build:
	$(COMPOSE) build

docker-up:
	$(COMPOSE) up -d --renew-anon-volumes
	@echo "Workforce UI running at http://127.0.0.1:$(PORT)"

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
