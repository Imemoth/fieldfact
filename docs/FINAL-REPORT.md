# FieldFact első kiadás – zárójelentés

Dátum: 2026-12-16 · Környezet: helyi Firebase Emulator Suite (`demo-fieldfact`), Node 22.23, npm 10.9, Java 21, Chrome (rendszer). Nem történt publikálás, push, PR vagy éles telepítés, és fizetős erőforrás sem jött létre.

## 1. Futási eredmények

| Parancs | Kilépési kód | Eredmény |
|---|---|---|
| `npm run build` | 0 | Functions (esbuild) és Angular production build hibátlan |
| `npm run lint` | 0 | ESLint (az architektúra-szabállyal együtt) + `tsc` (functions, shared, tesztek): 0 hiba |
| `npm run test:unit` | 0 | shared: 36/36 sikeres · Angular: 8/8 sikeres · 0 hibás, 0 kihagyott |
| `npm run test:integration` | 0 | 3 fájl, 33/33 sikeres · 0 hibás, 0 kihagyott |
| `npm run test:e2e` | 0 | 10/10 sikeres · 0 hibás, 0 kihagyott, 0 instabil |
| `npm run test:stability` | 0 | A-05 versenyhelyzet: 10/10 kör sikeres |
| `bash scripts/fresh-install-check.sh` | 0 | A-01: tiszta klón → telepítés → build → emulátor + seed + füstpróba sikeres |

A naplók helyben, az `artifacts/logs/` mappában vannak (a mappa nincs verziókezelve). A képernyőképek az `artifacts/screenshots/` mappában vannak, és a teljes forgatókönyvet lefedik asztali és mobil nézetben.

## 2. Elfogadási próbák

| ID | Állapot | Bizonyíték |
|---|---|---|
| A-01 Új telepítés | ✅ | `scripts/fresh-install-check.sh` |
| A-02 Több szerepkör | ✅ | `tests/acceptance.test.ts`, `tests/audit-fixes.test.ts` (#2), E2E 4. lépés |
| A-03 Terület és szaktudás | ✅ | egység + integráció + E2E (kézi kiosztás indoklással, „nincs alkalmas”) |
| A-04 Valós kapacitás | ✅ | egység + szerveroldali integráció (60 perc belefér, 90 nem, a távollét kizár) |
| A-05 Versenyhelyzet | ✅ | integráció (két ügyfél egyszerre; átfedő kézi foglalások) + 10 körös ismétlés |
| A-06 Átütemezés és lemondás | ✅ | integráció (munkaszervezői és ügyféloldali ág) + E2E ütközés |
| A-07 Ügyféllink | ✅ | integráció (érvényes, lejárt, visszavont, lecserélt, címzettváltás, 24 óra, idempotencia) + E2E |
| A-08 Lezárás | ✅ | E2E mobil nézetben: lezárás, PDF, levél a kapcsolattartónak, előzmény újratöltés után |

## 3. Független ellenőrzések

- **Tervellenőrzés (MK0):** 0 blokkoló, 9 jelentős és 8 kisebb megállapítás. Mindegyik javítva a dokumentációban.
- **Záró audit** (külön ellenőrző, csak olvasott és tesztelt; a tesztkészletet is lefuttatta, és kézi emulátoros próbákat végzett): 0 blokkoló, 3 jelentős és 7 kisebb megállapítás.

| # | Súlyosság | Megállapítás | Kezelés |
|---|---|---|---|
| 1 | jelentős | Címzettváltáskor a korábbi kapcsolattartó linkje élt, és a napló rossz nevet írt | Javítva: visszavonás a tranzakcióban + linkszintű címzett-ellenőrzés (D-25), teszt |
| 2 | jelentős | A Rules a token claimből olvasta a szerepkört, így az elvétel kb. 1 óráig nem hatott | Javítva: szerepkör a `users` dokumentumból (D-26), teszt |
| 3 | jelentős | A DELIVERY.md elavult volt, a FINAL-REPORT.md hiányzott | Javítva |
| 4 | kisebb | Nem volt teszt az ügyfél sikeres átütemezésére és lemondására | Javítva: integrációs teszt + E2E módosítási lépés |
| 5 | kisebb | Az ügyfél foglalhatott olyan időpontot, amelyet utána már nem módosíthatott | Javítva: legkorábban most + 24 óra (D-27), teszt |
| 6 | kisebb | A levél törzsében (a `mail` kollekcióban) ott a nyers link | Dokumentálva (D-07). Éles használatnál a levéldokumentumok lejárata vagy törlése javasolt |
| 7 | kisebb | Hivatkozott kompetencia vagy terület törölhető volt | Javítva: a Rules tiltja (D-28), teszt |
| 8 | kisebb | A profil szűkítése érvénytelenné tehette a meglévő foglalásokat | Javítva: tranzakciós ellenőrzés (D-28), teszt |
| 9 | kisebb | Objektum hamis denormalizált ügyfélnévvel is rögzíthető volt | Javítva a Rulesban, teszt |
| 10 | kisebb (UX) | A kiválasztott nap nem különült el jól; az értesítés takarta az űrlapot | Javítva: pipa + telt kijelölés; mobilon felül megjelenő értesítés |

## 4. Funkciók állapota

**Ellenőrzött (automatikus teszttel):** belépés és szerepkörök (több szerepkör egy fióknál), meghívás jelszóbeállító linkkel, ügyfél, objektum és kapcsolattartó kezelése, ütemezetlen munkalap, technikusprofil (terület, kompetencia, munkaidő, távollét), napi és heti naptár szűrőkkel, időpontajánlás indoklással, kézi kiosztás ütközésvédelemmel, ügyféllink (foglalás, módosítás, lemondás), tranzakciós párhuzamosság-kezelés, mobil munkavégzés és lezárás, PDF ügyfél- és belső példánnyal, levelek, eseménynapló, objektum-előzmények.

**Csak helyben működő részek:**
- A levelek nem kézbesítődnek: a `mail` kollekcióba kerülnek, és a `/fejleszto/levelek` oldalon olvashatók. A `devMailbox` végpont csak emulátorban válaszol.
- A meghívó link az Auth-emulátoré.
- A Trigger Email bővítmény nincs telepítve.

**Nem ellenőrzött:**
- valós mobileszköz (csak emulált nézet volt);
- képernyőolvasós teszt (az akadálymentességi lint és a template-szabályok lefutottak);
- éles Firebase-projekt;
- teljesítmény nagy adatmennyiséggel.

## 5. Ismert korlátok, maradék hibák

- Munkaszüneti napokat a rendszer nem kezel külön (F-06). Ezeket távollétként vagy munkaidő-módosítással kell kizárni.
- A keresés kliensoldali (D-17), ezért nagy adatmennyiségnél keresőindex kell.
- A levéltörzsben tárolt link (audit #6) éles környezetben adatmegőrzési szabályt igényel.
- A technikus mobilnézete online működést feltételez (F-04).
- Nyitott, ismert funkcionális hiba nincs.

## 6. Legrövidebb indítás

```bash
npm run install:all && npm run demo
# http://localhost:5000  ·  szervezo@fieldfact-demo.example.test / Demo-1234!
# Levelek: http://localhost:5000/fejleszto/levelek  ·  Emulator UI: http://localhost:4000
```

A bemutató menete: [DEMO.md](DEMO.md).
