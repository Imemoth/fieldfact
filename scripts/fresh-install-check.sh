#!/usr/bin/env bash
# A-01: tiszta klónból telepítés, build, helyi Supabase + demóadat + füstpróba.
# Használat: bash scripts/fresh-install-check.sh [forrás-repó-útvonal]   (a helyi Supabase ne fusson más példányban)
set -euo pipefail
SRC="${1:-$(git rev-parse --show-toplevel)}"
WORK="$(mktemp -d)"
echo "== Tiszta klón: $WORK/fieldfact"
git clone -q "$SRC" "$WORK/fieldfact"
cd "$WORK/fieldfact"
echo "== Környezet: node $(node -v), npm $(npm -v), $(docker --version)"
echo "== npm run install:all"; npm run install:all --silent
echo "== npm run build"; npm run build --silent
echo "== helyi Supabase + seed + füstpróba"
npm run db:start --silent </dev/null
npm run seed --silent
npm run serve --silent & SERVER=$!
trap 'kill $SERVER 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do curl -sf http://127.0.0.1:5000/ >/dev/null && break; sleep 1; done
node scripts/smoke-check.mjs
echo "A-01: SIKERES ($WORK/fieldfact)"
