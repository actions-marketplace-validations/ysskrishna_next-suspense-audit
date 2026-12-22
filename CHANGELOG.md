# Changelog

All notable changes to `next-suspense-audit` are documented here.

Format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Fixed

- Removed CLAUDE.md, which only pointed at AGENTS.md, so Claude Code loads the repository rules.

## [1.0.2] - 2026-12-22

### Added

- Add Context7 and DeepWiki documentation badges to the README.

### Fixed

- Publish to npm only for full version tags so updating the `v1` Action alias does not start another publish.

## [1.0.1] - 2026-12-13

### Changed

- Use the Title Case product name in the Action and package listings

## [1.0.0] - 2026-12-13

First release.

### Added

- `next-suspense-audit` CLI that reads the raw server HTML of Next.js App Router pages and fails when a page ships only its `loading.tsx` / Suspense fallback
- Token scanner for React 19 streaming markers: pending, resolved, errored and nested Suspense boundaries, hidden `S:n` segments in any parent element, `$RC` / `$RS` / `$RX` scripts
- Verdicts `TRAPPED`, `FALLBACK_ONLY`, `SOFT_404`, `STREAMED_REDIRECT`, `ERROR_BOUNDARY`, `EMPTY_SHELL`, `TIMEOUT`, `HTTP_ERROR`, `MOSTLY_HIDDEN`, `THIN`, `NO_MAIN`, `HIDE_FOUC`, `NOT_HTML`, `PPR_SHELL` and `OK`, with severities that set the exit code
- Live URL sources: `--url`, `--routes` (file, JSON or comma list), `--sitemap` (indexes followed, `--rebase` to a local origin), `--crawl` with `--depth`, `--max-pages` and `--exclude`
- Prerendered build folders (`.next/server/app`, `out/`), skipping error pages and reporting Partial Prerendering shells as info
- `--timeout` that still analyses a partial stream, `--wait` for a booting server, `--header`, `--user-agent` and `--concurrency`
- `--fail-on-error-boundary`, `--fail-on-warn`, `--warn-only` and `--json`; exit codes `0` pass, `1` failures, `2` usage errors
- GitHub annotations and a job summary table when running in GitHub Actions
- Composite GitHub Action with 16 inputs, passed as environment variables and never interpolated into shell code
- Programmatic API: `run()` and the pure `audit()` function

[Unreleased]: https://github.com/ysskrishna/next-suspense-audit/compare/v1.0.2...HEAD
[1.0.2]: https://github.com/ysskrishna/next-suspense-audit/compare/v1.0.1...v1.0.2
[1.0.1]: https://github.com/ysskrishna/next-suspense-audit/releases/tag/v1.0.1
[1.0.0]: https://github.com/ysskrishna/next-suspense-audit/releases/tag/v1.0.0
