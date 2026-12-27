.PHONY: secrets-init docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify \
	agents-build agents-up agents-down agents-bash agents-logs agents-test agents-verify

secrets-init docker-build docker-up docker-down docker-bash docker-logs docker-test docker-verify:
	$(MAKE) -C teams-app $@

agents-build agents-up agents-down agents-bash agents-logs agents-test agents-verify:
	$(MAKE) -C agents-app docker-$(patsubst agents-%,%,$@)
