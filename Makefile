.PHONY: secrets-init docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify

secrets-init docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify:
	$(MAKE) -C teams-app $@
