# Contributing

Guide for contributors and maintainers. End-user install and usage live in [README.md](README.md).

## Prerequisites

- **Node.js** >= 18.3
- **npm** (ships with Node)
- **bash** for the pack smoke test

## Getting started

```bash
git clone https://github.com/ysskrishna/next-suspense-audit.git
cd next-suspense-audit
npm ci
```

Run the full checkpoint before opening a PR or cutting a release:

```bash
npm ci && npm test && npm run test:pack && bash scripts/validate-release.sh
```

## Commands

| Command | Purpose |
|---------|---------|
| `npm ci` | Install from lockfile (CI and clean installs) |
| `npm test` | Unit and integration tests (no network) |
| `npm run test:pack` | Pack, install the tarball in a clean project, run the installed bin and API |
| `bash scripts/validate-release.sh` | Check `package.json`, `package-lock.json` and `CHANGELOG.md` agree on the version |
| `make release` | Tag `v$(version)` from `package.json` and push (triggers CI publish) |

## Conventions

- No runtime dependencies.
- New or changed verdicts need a fixture and a test; see [`test/fixtures/README.md`](test/fixtures/README.md) for how fixtures are captured.
- Action inputs reach the script only through environment variables.
- The `action.yml` description stays under 125 characters (GitHub Marketplace limit).

AI agents working in this repo should also read [AGENTS.md](AGENTS.md).

## CI

| Workflow | Trigger | Purpose |
|----------|---------|---------|
| `ci.yml` | PR and push to `main` | tests and pack smoke on Ubuntu and macOS with Node 18 and 24, release metadata checks, Action self-test (`uses: ./`) |
| `create-release.yml` | push tag `v*.*.*` | GitHub Release from the matching nonempty `CHANGELOG.md` section using `ysskrishna/changelog-release-action@v1` |
| `publish-npm.yml` | push tag `v*`, release published, manual dispatch | validate, test, `npm publish` via OIDC |

Publish uses the GitHub **`prod`** environment and [npm trusted publishing](https://docs.npmjs.com/trusted-publishers), so there is no `NPM_TOKEN` secret in CI.

## Releasing

Package: [`next-suspense-audit`](https://www.npmjs.com/package/next-suspense-audit)

1. Bump `version` in `package.json`, run `npm install --package-lock-only`, and move the `[Unreleased]` entries in `CHANGELOG.md` under a `## [x.y.z] - YYYY-MM-DD` section (required by **Create Release**).
2. Run `bash scripts/validate-release.sh` and the full checkpoint locally.
3. Merge to `main`.
4. Tag and push:

```bash
make release
```

5. Move the major Action tag: `git tag -f v1 && git push -f origin v1`. Its **Publish npm** run stops at tag validation, which is expected.

## Troubleshooting

| Problem | Fix |
|---------|-----|
| `Create Release` failed | Add a matching `## [x.y.z]` block in `CHANGELOG.md` |
| CI publish `403` | Trusted publisher must match repo, `publish-npm.yml`, and `prod` |
| Tag != `package.json` | Version on the tagged commit must match the tag (`v1.0.1` -> `"1.0.1"`) |
| `npm publish` version exists | Bump the version before tagging; npm cannot republish a version |
