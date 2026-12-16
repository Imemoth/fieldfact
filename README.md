# FieldFact

**Right people. Right place. Right time.**

FieldFact egy helyszíni szervizmunkákat szervező webalkalmazás: munkalap, ügyfél-időpontfoglalás linkről, technikus-ütemezés terület, szaktudás és valós kapacitás alapján, mobil munkavégzés, lezárás és PDF munkalap.

Ez az **első kiadás**, amely **kizárólag helyi Firebase Emulator Suite környezetben** fut (`demo-fieldfact` projekt). Éles Firebase-projekt, fizetős erőforrás és valódi levélküldés nincs benne. Minden demóadat fiktív.

## Előfeltételek

| Eszköz | Verzió | Megjegyzés |
|---|---|---|
| Node.js | 22.x | `node -v` |
| npm | 10.x | |
| Java | 21 vagy újabb | a Firestore- és Auth-emulátorhoz (`java -version`) |
| Chrome vagy Chromium | friss | csak az E2E tesztekhez |

A Firebase CLI-t nem kell globálisan telepíteni, mert a projekt saját `firebase-tools` függőséggel jön.

## Telepítés

```bash
git clone <repó> fieldfact && cd fieldfact
npm run install:all          # gyökér + functions + web függőségek
npx playwright install chromium   # csak az E2E-hez; vagy CHROME_PATH=/út/a/chrome-hoz
```

## Indítás (demó)

```bash
npm run demo
```

Ez lefordítja a Functionst és a webes felületet, elindítja az emulátorokat, majd betölti a demóadatot. Ha kiírja, hogy `FieldFact fut: http://localhost:5000`, nyisd meg:

| Cím | Mi ez |
|---|---|
| http://localhost:5000 | FieldFact alkalmazás |
| http://localhost:5000/fejleszto/levelek | **Helyi levélnézet**: minden kiküldött levél (foglalási link, visszaigazolás, PDF-melléklet, meghívó) itt olvasható |
| http://localhost:4000 | Firebase Emulator UI (adatok, Auth-fiókok) |

Leállítás: `Ctrl+C`. Az emulátor nem ment adatot; újraindításkor a demóadat újra betöltődik.

### Demó belépések

Jelszó mindenkinek: **`Demo1234!`**

| Név | Szerepkör | E-mail | Terület / szaktudás |
|---|---|---|---|
| Admin Anna | adminisztrátor | `admin@fieldfact-demo.example.test` | |
| Szervező Szilvia | munkaszervező | `szervezo@fieldfact-demo.example.test` | |
| Kovács Kristóf | munkaszervező + technikus | `kovacs.kristof@fieldfact-demo.example.test` | Budapest; tűzjelző, klíma |
| Tóth Tamás | technikus | `toth.tamas@fieldfact-demo.example.test` | Pécs; tűzjelző, klíma |
| Nagy Noémi | technikus | `nagy.noemi@fieldfact-demo.example.test` | Pécs; CCTV, beléptető |
| Szabó Sándor | technikus | `szabo.sandor@fieldfact-demo.example.test` | Budapest + Győr; tűzjelző, CCTV, beléptető |

Az ügyfél kapcsolattartója (Kiss Katalin, `kiss.katalin@pelda-uzletlanc.example.test`) nem lép be. Ő a levélnézetben kapott foglalási linket használja.

### Fejlesztői mód (gyors újratöltés)

```bash
npm run emulators            # 1. terminál: emulátorok (a Functionst előtte: npm run build:functions)
npm run seed                 # 2. terminál: demóadat
npm run dev:web              # 3. terminál: Angular dev szerver – http://localhost:4200
```

### Első adminisztrátor létrehozása (seed nélkül)

```bash
npm run create-admin -- --email admin@pelda.example.test --name "Admin Anna" --password Titok123!
```

Jelszó nélkül a szkript jelszóbeállító linket ír ki. A szkript alapból az emulátorra ír.

## Ellenőrzések

| Parancs | Mit futtat |
|---|---|
| `npm run build` | Functions (esbuild) + Angular production build |
| `npm run lint` | ESLint a webes kódra (benne az architektúra-szabály: Firebase SDK csak az adapterrétegben) + TypeScript-ellenőrzés a Functionsre, a közös logikára és a tesztekre |
| `npm run test:unit` | közös üzleti logika (Vitest) + Angular egységtesztek |
| `npm run test:integration` | Security Rules, Cloud Functions és az elfogadási próbák (A-02…A-08) emulátor ellen; magától indítja és leállítja az emulátorokat |
| `npm run test:e2e` | Playwright végponttól végpontig (asztali + mobil nézet); a bemutató teljes története. Képernyőképek: `artifacts/screenshots/` |
| `npm run test:stability` | az A-05 versenyhelyzeti próba tízszer egymás után |
| `bash scripts/fresh-install-check.sh` | A-01: tiszta klón → telepítés → build → emulátor + seed + füstpróba |

Az integrációs és E2E parancsok saját emulátort indítanak, ezért előtte állítsd le a futó `npm run demo`-t (ugyanazokat a portokat használják).

Ha a Playwright saját böngészője nincs telepítve, a rendszer Chrome-ja is megadható: `CHROME_PATH=/usr/bin/google-chrome npm run test:e2e`.

## Szerkezet

```
shared/      közös, keretrendszer-független üzleti logika (ütemezés, link-szabályok, időzóna) + egységtesztek
functions/   Cloud Functions (callable-ök): minden kritikus írás, tranzakciós foglalás, levél, PDF
web/         Angular 21 felület (signals, zoneless, Bootstrap); a Firebase csak a src/app/data/firebase adapterben
tests/       integrációs és elfogadási tesztek emulátor ellen
e2e/         Playwright E2E
scripts/     seed, create-admin, A-01 és A-05 ellenőrző szkriptek
docs/        termék, folyamatok, domain, architektúra, UX, döntések, szállítás, demóforgatókönyv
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
- [docs/FINAL-REPORT.md](docs/FINAL-REPORT.md): zárójelentés

## Csak helyben működő részek

- A levélküldés a `mail` kollekcióba ír (a Firebase Trigger Email bővítménnyel kompatibilis szerkezetben), és a helyi levélnézetben olvasható. Valódi kézbesítés nincs.
- A `devMailbox` végpont csak emulátorban válaszol.
- Az Auth meghívó és a jelszóbeállító link az Auth-emulátor linkje.
