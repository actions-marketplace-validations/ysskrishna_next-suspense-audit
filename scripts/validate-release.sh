#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$ROOT"

pkg_ver="$(node -p "require('./package.json').version")"

compare() {
  local label="$1"
  local a="$2"
  local b="$3"
  if [[ "$a" != "$b" ]]; then
    echo "error: $label mismatch ($a != $b)" >&2
    exit 1
  fi
}

lock_ver="$(node -p "require('./package-lock.json').version")"
lock_root_ver="$(node -p "require('./package-lock.json').packages[''].version")"
compare "package.json vs package-lock.json" "$pkg_ver" "$lock_ver"
compare "package.json vs package-lock.json packages[\"\"]" "$pkg_ver" "$lock_root_ver"

if ! grep -qE "^## \[$pkg_ver\]" CHANGELOG.md; then
  echo "error: CHANGELOG.md has no ## [$pkg_ver] section" >&2
  exit 1
fi

echo "release versions OK: $pkg_ver"
