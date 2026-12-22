# FieldFact

**Right people. Right place. Right time.**

FieldFact egy helyszíni szervizmunkákat szervező webalkalmazás: munkalap, ügyfél-időpontfoglalás linkről, technikus-ütemezés terület, szaktudás és valós kapacitás alapján, mobil munkavégzés, lezárás és PDF munkalap.

**V1.1 (helyi fejlesztési ág `feat/v1.1-dispatch-ux`):** új munkaszervezői felület – oldalsávos elrendezés, sötét / világos / rendszer téma, napi idővonal vízszintes és függőleges tengellyel, heti nézet, várólista, kiosztás és átütemezés húzással, billentyűzettel és érintéssel, előnézettel és megerősítéssel; felhasználónkénti megjelenési beállítások. Részletek: [docs/V1.1-REPORT.md](docs/V1.1-REPORT.md).

Ez az ág a **Vercel + Supabase** változat: [docs/VERCEL-SUPABASE.md](docs/VERCEL-SUPABASE.md). Minden demóadat fiktív.

## Helyi indítás

Előfeltétel: Node.js 22, Docker, az E2E-hez Chrome.

```bash
npm run install:all          # gyökér + server + web függőségek
npm run db:start             # helyi Supabase
npm run demo                 # build, demóadat, http://localhost:5000
```

| Cím | Mi ez |
|---|---|
| http://localhost:5000 | FieldFact alkalmazás |
| http://localhost:5000/fejleszto/levelek | **Helyi levélnézet**: a helyi próba levelei (foglalási link, visszaigazolás, PDF-melléklet, meghívó); valódi levél nem megy ki |

Leállítás: `Ctrl+C`, majd `npm run db:stop`.

### Demó belépések

Jelszó mindenkinek: **`Demo-1234!`**

| Név | Szerepkör | E-mail | Terület / szaktudás |
|---|---|---|---|
| Admin Anna | adminisztrátor | `admin@fieldfact-demo.example.test` | |
| Szervező Szilvia | munkaszervező | `szervezo@fieldfact-demo.example.test` | |
| Kovács Kristóf | munkaszervező + technikus | `kovacs.kristof@fieldfact-demo.example.test` | Budapest; tűzjelző, klíma |
| Tóth Tamás | technikus | `toth.tamas@fieldfact-demo.example.test` | Pécs; tűzjelző, klíma |
| Nagy Noémi | technikus | `nagy.noemi@fieldfact-demo.example.test` | Pécs; CCTV, beléptető |
| Szabó Sándor | technikus | `szabo.sandor@fieldfact-demo.example.test` | Budapest + Győr; tűzjelző, CCTV, beléptető |

Az ügyfél kapcsolattartója (Kiss Katalin, `kiss.katalin@pelda-uzletlanc.example.test`) nem lép be. Ő a levélnézetben kapott foglalási linket használja.

### Első adminisztrátor létrehozása

```bash
npm run create-admin -- --email admin@pelda.example.test --name "Admin Anna"
```

A szkript egyszer használható jelszóbeállító linket ír ki (vagy `--password` értékkel azonnal használható fiókot hoz létre). Alapból a helyi adatbázisba ír.

## Ellenőrzések

| Parancs | Mit futtat |
|---|---|
| `npm run lint` | ESLint a webes kódra (benne: Supabase-kliens csak az adapterrétegben) + TypeScript-ellenőrzés |
| `npm run test:unit` | közös üzleti logika + Angular egységtesztek |
| `npm run test:integration` | jogosultságok, műveletek és az elfogadási próbák (A-02…A-08) a helyi Supabase ellen |
| `npm run test:e2e` | Playwright (asztali + mobil), WCAG AA méréssel; rendszer-Chrome-mal: `CHROME_PATH=/usr/bin/google-chrome` |
| `npm run test:perf` | terhelésmérés: 36 technikus, 200 kiszállás |
| `bash scripts/fresh-install-check.sh` | A-01: tiszta klón → telepítés → build → demóadat → füstpróba |

## Szerkezet

```
shared/      közös, keretrendszer-független üzleti logika + egységtesztek
server/      szerveroldali műveletek (Vercel-függvény): kritikus írások, foglalás, PDF, MiniCRM-szinkron
supabase/    adatbázis-migrációk, jogosultságok, fiókkezelő Edge Function
web/         Angular 21 felület; a Supabase-kliens csak a src/app/data/supabase adapterben
tests/       integrációs és elfogadási tesztek
e2e/         Playwright E2E
scripts/     helyi szerver, demóadat, create-admin, Vercel-összeállítás
docs/        dokumentáció
```

## Dokumentáció

- [docs/PRODUCT.md](docs/PRODUCT.md): követelmények és felhasználói történetek
- [docs/WORKFLOWS.md](docs/WORKFLOWS.md): folyamatok, állapotgépek, jogosultsági mátrix, foglalási szabályok
- [docs/DOMAIN.md](docs/DOMAIN.md): adatmodell, integritási szabályok, PostgreSQL-leképezés
- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md): rétegek, szerveroldali felelősségek, párhuzamosság, NestJS-migráció
- [docs/UX.md](docs/UX.md): arculat, képernyők, állapotok, hibaüzenetek
- [docs/DECISIONS.md](docs/DECISIONS.md): döntések és feltételezések
- [docs/DELIVERY.md](docs/DELIVERY.md): mérföldkövek, elfogadási próbák, követelmények állapota
- [docs/DEMO.md](docs/DEMO.md): 5 perces bemutató szerepkörönként
- [docs/FINAL-REPORT.md](docs/FINAL-REPORT.md): V1 zárójelentés
- [docs/V1.1-PLAN.md](docs/V1.1-PLAN.md): V1.1 terv
- [docs/V1.1-REPORT.md](docs/V1.1-REPORT.md): V1.1 beszámoló, ötperces demó, bizonyítékok
- [docs/V1.1-IPHONE-CHECKLIST.md](docs/V1.1-IPHONE-CHECKLIST.md): kézi próba valódi iPhone Safarin (még nem futott)
- [docs/MINICRM-SYNC.md](docs/MINICRM-SYNC.md): MiniCRM Munkalap → FieldFact szinkron (hatókör, leképezés, adatvédelem, párosítás, webhook)
- [docs/VERCEL-SUPABASE.md](docs/VERCEL-SUPABASE.md): **ennek az ágnak a felépítése, beállításai és telepítése**

Az ARCHITECTURE, DOMAIN, WORKFLOWS, DECISIONS, DELIVERY és a V1/V1.1 jelentések az eredeti, Firebase-alapú változathoz készültek. Az üzleti szabályok változatlanok; a technikai részletekben a VERCEL-SUPABASE.md az irányadó.
