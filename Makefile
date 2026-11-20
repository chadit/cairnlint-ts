.PHONY: update-deps

# --peer holds a package below a release its dependents' peer ranges reject.
# TypeScript stays on 6.0.x for that reason: typescript-eslint 8.73.0 accepts
# typescript ">=4.8.4 <6.1.0", and TypeScript 7.0.2 is outside it.
# pinact runs as a one-shot so nothing is installed; the token keeps it under the API rate limit.
update-deps: ## Move every package.json pin to the newest release its peers accept, refresh the lockfile, and move the workflow's action pins
	npx --yes npm-check-updates@latest --upgrade --peer && npm update
	GITHUB_TOKEN="$$(gh auth token)" go run github.com/suzuki-shunsuke/pinact/v3/cmd/pinact@latest run --update
