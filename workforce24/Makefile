HOST ?= 127.0.0.1
PORT ?= 4100
COMPOSE := docker compose
SERVICE := workforce24

.PHONY: start test sync-install docker-build docker-up docker-down docker-logs docker-bash docker-test

start:
	HOST=$(HOST) PORT=$(PORT) node server.mjs

test:
	node --test test/*.test.mjs

# Keep the bundled copy in sync with the repo-root Teams installer.
sync-install:
	cp ../install.sh install.sh
	chmod +x install.sh

docker-build:
	$(COMPOSE) build

docker-up:
	$(COMPOSE) up -d --build
	@echo "Workforce24 main site running at http://workforce24.localhost (direct: :$(or $(WORKFORCE24_PORT),4100))"

docker-down:
	$(COMPOSE) down

docker-logs:
	$(COMPOSE) logs -f $(SERVICE)

docker-bash:
	@if $(COMPOSE) ps --status running --services | grep -qx "$(SERVICE)"; then \
		$(COMPOSE) exec $(SERVICE) sh; \
	else \
		$(COMPOSE) run --rm $(SERVICE) sh; \
	fi

docker-test: docker-build
	docker run --rm workforce24-site:latest node --test test/*.test.mjs
