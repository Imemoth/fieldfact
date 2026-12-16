#!/usr/bin/env bash
# A-05 versenyhelyzeti próba ismételt futtatása (alapértelmezés: 10 kör) – futó emulátorok mellett.
set -u
N="${1:-10}"; pass=0; fail=0
for i in $(seq 1 "$N"); do
  if npx vitest run --config vitest.integration.config.ts -t "A-05" >/tmp/a05-$i.log 2>&1; then pass=$((pass+1)); else fail=$((fail+1)); echo "kör $i: HIBA (/tmp/a05-$i.log)"; fi
done
echo "A-05 stabilitás: $pass/$N sikeres, $fail hibás"
[ "$fail" -eq 0 ]
