.PHONY: update-deps test eval clean

# A hijacked release is usually found and pulled within days, so update-deps
# takes nothing younger than this.
MIN_AGE_DAYS := 3

# The npm-check-updates and pinact releases update-deps runs. Fetching @latest
# would run a release published a minute ago, so update-deps runs these pins
# and scripts/bump-tool-pins.ts moves them under MIN_AGE_DAYS for the next run.
NCU_VERSION := 23.1.1
PINACT_VERSION := v5.0.2
# Go puts the major version in pinact's module path, so v5.0.2 is pinact/v5.
PINACT_MODULE := github.com/suzuki-shunsuke/pinact/$(firstword $(subst ., ,$(PINACT_VERSION)))

# --peer holds a package below a release its dependents' peer ranges reject.
# TypeScript stays on 6.0.x for that reason: typescript-eslint 8.73.0 accepts
# typescript ">=4.8.4 <6.1.0", and TypeScript 7.0.2 is outside it.
# pinact runs as a one-shot so nothing is installed; the token keeps it under the API rate limit.
update-deps: ## Move every package.json pin, the lockfile, the workflow's action pins, NCU_VERSION, and PINACT_VERSION to the newest release at least MIN_AGE_DAYS days old that its peers accept
	npx --yes npm-check-updates@$(NCU_VERSION) --upgrade --peer --cooldown $(MIN_AGE_DAYS) && npm update --min-release-age=$(MIN_AGE_DAYS)
	GITHUB_TOKEN="$$(gh auth token)" go run $(PINACT_MODULE)/cmd/pinact@$(PINACT_VERSION) run --update --min-age $(MIN_AGE_DAYS)
	npm run bump-tool-pins -- Makefile $(MIN_AGE_DAYS)

# npm ci installs exactly the lockfile and fails when package.json disagrees
# with it, which is what catches a half-applied update-deps.
test: ## Install exactly the lockfile, then run the tests and the eval
	npm ci
	npm test
	npm run eval

eval: ## Build dist/ and check the built command against the findings recorded in test/testdata/eval
	npm run eval

clean: ## Remove dist/ and any packed tarball
	rm -rf dist *.tgz
