# AGENTS.md

Operating manual for AI agents working in this repository.

## Stack

- **Runtime:** Node.js >= 18.3, ESM (`.mjs`), zero runtime dependencies
- **Code:** plain JavaScript in `src/` (no build step); `bin/next-suspense-audit.mjs` is the CLI entry, `src/index.mjs` the library entry
- **Action:** `action.yml` is a composite step that runs the CLI with the runner's Node
- **Tests:** `node:test` (`test/*.test.mjs`), with HTML captured from real Next.js builds in `test/fixtures/real` and `test/fixtures/next-build`, replayed in chunks by `test/mock-server.mjs`
- **CI:** GitHub Actions on `pull_request` and `push` to `main`: tests and pack smoke on Ubuntu and macOS with Node 18 and 24, release metadata checks, and a self-test of the Action (`uses: ./`)

## Layout

| Path | Purpose |
|------|---------|
| `src/analyze.mjs` | HTML token scanner, Suspense boundary model, word counts and verdicts (pure, no I/O) |
| `src/sources.mjs` | Routes, sitemaps, crawl link extraction, build-folder listing, `.meta` parsing |
| `src/fetch.mjs` | HTTP fetch with wall-clock timeout and partial-stream capture |
| `src/report.mjs` | Text, JSON, GitHub annotations and job summary output |
| `src/cli.mjs` | Argument parsing, exit codes, orchestration |
| `src/index.mjs` | Public API: `run()`, `audit()` |

## Commands

| Command | Purpose |
|---------|---------|
| `npm ci` | Install from lockfile (CI and clean installs) |
| `npm test` | Unit and integration tests, no network |
| `npm run test:pack` | Pack, install the tarball in a clean project, run the installed bin and API |
| `bash scripts/validate-release.sh` | Check `package.json`, `package-lock.json` and `CHANGELOG.md` agree on the version |

Full checkpoint before merge:

```bash
npm ci && npm test && npm run test:pack && bash scripts/validate-release.sh
```

## Always

- Run `npm test` before committing; run the full checkpoint when changing behavior or packaging.
- A new or changed verdict gets a fixture and a test. Prefer HTML captured from a real `next build && next start` over hand-written HTML.
- Keep `action.yml` inputs passed through `env:` only, never interpolated into the `run:` script.
- Keep the `action.yml` description under 125 characters (GitHub Marketplace limit; CI checks it).
- Match existing code style and keep diffs minimal.

## Ask first

- Adding a runtime dependency.
- Changing verdict names, severities, exit codes or the `--json` shape (users gate CI on them).
- Publishing to npm or changing the package name.

## Never

- Commit secrets, tokens, or `.env` files.
- Execute page JavaScript; the tool reports what the raw HTML holds.

See [CONTRIBUTING.md](CONTRIBUTING.md) for local setup, CI, and release workflow.

## Releases

When the owner asks to ship a release:

1. Bump `version` in `package.json` and run `npm install --package-lock-only`.
2. Move the `[Unreleased]` entries in `CHANGELOG.md` under a new `## [x.y.z] - YYYY-MM-DD` heading and update the compare links. Run `bash scripts/validate-release.sh`.
3. Run the full checkpoint locally.
4. Merge to `main`.
5. Tag and push: `make release` (creates `v$(package.json version)` and triggers GitHub Release + npm publish).
6. Move the major Action tag so `@v1` users get the release: `git tag -f v1 && git push -f origin v1`.

Do not create tags or GitHub releases unless the owner asks.
