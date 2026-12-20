.PHONY: docker-build docker-up docker-down docker-bash docker-logs docker-test

docker-build docker-up docker-down docker-bash docker-logs docker-test:
	$(MAKE) -C orchestrator $@
