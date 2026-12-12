#!/usr/bin/env bash
# Pack the package, install the tarball into a clean temp project and run the installed bin.
set -euo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT

cd "$ROOT"
TGZ="$(npm pack --silent --pack-destination "$TMP" | tail -n1)"
echo "packed: $TGZ"

# 1. contents: only what we mean to ship
LIST="$(tar -tzf "$TMP/$TGZ")"
for f in package/package.json package/README.md package/LICENSE package/action.yml package/bin/next-suspense-audit.mjs package/src/index.mjs package/src/analyze.mjs package/src/cli.mjs package/src/fetch.mjs package/src/sources.mjs package/src/report.mjs; do
  echo "$LIST" | grep -qx "$f" || { echo "MISSING from tarball: $f"; exit 1; }
done
if echo "$LIST" | grep -E '^package/(test|scripts|\.github|\.git)/' >/dev/null; then echo "tarball contains dev-only files"; echo "$LIST" | grep -E '^package/(test|scripts|\.github)/' | head; exit 1; fi
echo "tarball files: $(echo "$LIST" | wc -l | tr -d ' ')"

# 2. install into a clean project (no dependencies expected)
mkdir "$TMP/proj" && cd "$TMP/proj"
npm init -y >/dev/null
npm install --silent --no-audit --no-fund "$TMP/$TGZ"
[ "$(ls node_modules | wc -l | tr -d ' ')" = "1" ] || { echo "unexpected dependencies installed:"; ls node_modules; exit 1; }

# 3. run the installed bin the way users do
VERSION="$(node -p "require('$ROOT/package.json').version")"
[ "$(npx --no-install next-suspense-audit --version)" = "$VERSION" ] || { echo "version mismatch"; exit 1; }
npx --no-install next-suspense-audit --help | grep -q -- '--fail-on-error-boundary'

mkdir pages
cat > pages/ok.html <<'H'
<html><body><main><h1>Hello</h1><p>one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four twenty-five twenty-six twenty-seven twenty-eight twenty-nine thirty thirty-one thirty-two thirty-three thirty-four thirty-five thirty-six thirty-seven thirty-eight thirty-nine forty forty-one forty-two forty-three forty-four forty-five forty-six forty-seven forty-eight forty-nine fifty fifty-one</p></main></body></html>
H
cat > pages/trapped.html <<'H'
<html><body><!--$?--><template id="B:0"></template><main><div>Loading…</div></main><!--/$--><div hidden id="S:0"><main><p>one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty twenty-one twenty-two twenty-three twenty-four twenty-five twenty-six twenty-seven twenty-eight twenty-nine thirty thirty-one thirty-two thirty-three thirty-four thirty-five thirty-six thirty-seven thirty-eight thirty-nine forty forty-one forty-two forty-three forty-four forty-five forty-six forty-seven forty-eight forty-nine fifty fifty-one</p></main></div><script>$RC("B:0","S:0")<\/script></body></html>
H
npx --no-install next-suspense-audit pages/ok.html
set +e
npx --no-install next-suspense-audit pages; CODE=$?
set -e
[ "$CODE" = "1" ] || { echo "expected exit 1 for trapped page, got $CODE"; exit 1; }
set +e; npx --no-install next-suspense-audit --bogus >/dev/null 2>&1; CODE=$?; set -e
[ "$CODE" = "2" ] || { echo "expected exit 2 for bad flag, got $CODE"; exit 1; }

# 4. programmatic API from the installed package
node --input-type=module -e "
import { audit, run } from 'next-suspense-audit';
const r = audit('<html><body><main>Loading</main></body></html>');
if (typeof run !== 'function' || r.verdict !== 'THIN') { console.error('API check failed', r); process.exit(1); }
console.log('API ok');
"
echo "PACK SMOKE OK ($TGZ)"
