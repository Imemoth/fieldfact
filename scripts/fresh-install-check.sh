#!/usr/bin/env bash
# A-01: tiszta klónból telepítés, build, emulátorok + demóadat + füstpróba.
# Használat: bash scripts/fresh-install-check.sh [forrás-repó-útvonal]
set -euo pipefail
SRC="${1:-$(git rev-parse --show-toplevel)}"
WORK="$(mktemp -d)"
echo "== Tiszta klón: $WORK/fieldfact"
git clone -q "$SRC" "$WORK/fieldfact"
cd "$WORK/fieldfact"
echo "== Környezet: node $(node -v), npm $(npm -v)"; java -version 2>&1 | grep -i version | head -1
echo "== npm run install:all"; npm run install:all --silent
echo "== npm run build"; npm run build --silent
echo "== emulátorok + seed + füstpróba"
npx firebase emulators:exec --project demo-fieldfact --only auth,firestore,functions,hosting "npm run seed && node scripts/smoke-check.mjs"
echo "A-01: SIKERES ($WORK/fieldfact)"
