# FieldFact – Szállítási terv, elfogadási tesztek, állapot

## 1. Mérföldkövek

| MK | Tartalom | Függ | Ellenőrzés |
|---|---|---|---|
| MK0 | Terv és dokumentáció (`docs/*.md`), belső tervellenőrzés | – | független terv-review |
| MK1 | Indítható alkalmazás, emulátorok, seed, belépés, szerepkörök, Rules | MK0 | szabálytesztek, build, belépés E2E |
| MK2 | Ügyfél, objektum, kapcsolattartó, szolgáltatás, ütemezetlen munkalap | MK1 | integrációs + E2E |
| MK3 | Technikusok, területek, kompetenciák, munkaidő, távollét, kézi kiosztás naptárral | MK2 | egység + integrációs |
| MK4 | Automatikus ajánlás, ütközésvédelem, ügyféllink | MK3 | egység + versenyhelyzet-teszt + E2E |
| MK5 | Mobil munkavégzés, lezárás, PDF, értesítések | MK4 | integrációs (PDF-tartalom) + E2E mobil |
| MK6 | Teljes folyamat E2E, hibajavítás, felületi finomítás, átadás | MK5 | teljes tesztkészlet + végső audit |

## 2. Elfogadási próbák (a megbízás 9. fejezete)

| ID | Próba | Elvárt eredmény | Automatizált ellenőrzés |
|---|---|---|---|
| A-01 | Új telepítés | README alapján üres környezetből indul, demóadat betölthető | `scripts/fresh-install-check.sh` (tiszta klón → install → build → emulátor + seed) |
| A-02 | Több szerepkör | Egy munkatárs munkaszervező + technikus; csak technikus fiók idegen munkalapot közvetlenül sem ér el | `tests/rules.test.ts`, `tests/functions.test.ts`, E2E |
| A-03 | Terület és szaktudás | Pécsi munkára területen kívüli / kompetencia nélküli kolléga nem választható | `shared` egység + `tests/functions.test.ts` + E2E |
| A-04 | Valós kapacitás | 10–12 rés, 30–30 perc utazás: 60 perc belefér, 90 nem; távollét kizár | `shared` egységteszt + integráció |
| A-05 | Versenyhelyzet | Egy alkalmas technikus átfedő idejére két egyidejű kérésből legfeljebb egy sikeres; a másik új időpontot választhat | `tests/functions.test.ts` (párhuzamos hívások) |
| A-06 | Átütemezés és lemondás | Ütközéskor a régi időpont marad; sikeres módosítás/lemondás után a régi kapacitás felszabadul | `tests/functions.test.ts` |
| A-07 | Ügyféllink | Érvényes link csak az érintett munkát éri el; lejárt/visszavont linkkel nincs művelet | `tests/functions.test.ts` + E2E |
| A-08 | Lezárás | Telefonos nézetben végigvihető; PDF megnyitható, a megfelelő tesztcímzetthez kerül, előzmény újratöltés után megmarad | `e2e/demo-flow.spec.ts` (mobil nézet) + PDF-tartalom teszt |

Követelmény-hozzárendelés: A-01→R-22 · A-02→R-01, R-19, R-23 · A-03→R-05, R-10 · A-04→R-06, R-10 · A-05→R-13 · A-06→R-09, R-13 · A-07→R-12 · A-08→R-14, R-15, R-16, R-17.

## 3. Követelmények állapota

Állapot: ⬜ nincs kész · 🟨 folyamatban · ✅ kész és ellenőrizve · ⚠️ kész, részben ellenőrizve

| ID | Állapot | Ellenőrzés módja | Legutóbbi eredmény |
|---|---|---|---|
| R-01 | ⬜ | integráció: `inviteStaff`/`updateStaff` csak admin, több szerepkör; E2E: admin munkatárslista | |
| R-02 | ⬜ | integráció: meghívó levél + jelszóbeállítás; `create-admin` szkript futtatása | |
| R-03 | ⬜ | integráció + E2E: munkalap létrehozása objektum/kapcsolattartó egyezés ellenőrzéssel | |
| R-04 | ⬜ | egység: ékezetfüggetlen keresés; E2E: ügyfél/objektum keresés, objektum előzmények | |
| R-05 | ⬜ | egység: illetékesség irányítószám alapján (A-03) | |
| R-06 | ⬜ | egység + integráció: munkaidő, távollét, időtartam, puffer (A-04) | |
| R-07 | ⬜ | integráció: ütemezetlen munkalap, további kiszállás az előzmény megőrzésével | |
| R-08 | ⬜ | E2E: napi/heti naptár, technikus- és területszűrő | |
| R-09 | ⬜ | integráció: `scheduleVisit` (foglalás és átütemezés), `cancelVisit`, `suggestSlots` | |
| R-10 | ⬜ | egység + integráció: azonos szabályfüggvény kézi/automatikus/link úton (A-03, A-04) | |
| R-11 | ⬜ | egység: determinisztikus választás, indoklás üres eredménynél | |
| R-12 | ⬜ | integráció (A-07) + E2E: ügyféllink foglalás/módosítás/lemondás | |
| R-13 | ⬜ | integráció (A-05, A-06) | |
| R-14 | ⬜ | integráció + E2E mobil (A-08) | |
| R-15 | ⬜ | integráció: PDF szövegkinyerés (ékezetek, belső megjegyzés hiánya az ügyfélpéldányban) | |
| R-16 | ⬜ | integráció: `mail` dokumentumok fajtánként; E2E: levélnézetből link megnyitása | |
| R-17 | ⬜ | integráció: események a fő állapotváltásoknál, végrehajtóval | |
| R-18 | ⬜ | E2E: munkaszervezői pult ütemezésre váró lista + naptár | |
| R-19 | ⬜ | Rules-teszt + E2E mobil: saját feladatok | |
| R-20 | ⬜ | egység: formázás és időzóna (DST); E2E: magyar felület | |
| R-21 | ⬜ | ESLint `no-restricted-imports` szabály a Firebase-importokra; dokumentáció | |
| R-22 | ⬜ | A-01: `scripts/fresh-install-check.sh`; README | |
| R-23 | ⬜ | Rules-tesztek + Functions jogosultsági tesztek (A-02) | |
| R-24 | ⬜ | E2E + kézi ellenőrzés képernyőképekkel (asztali + mobil) | |
| R-25 | ⬜ | kódátnézés a végső auditban | |

## 4. Aktuális állapot, nyitott hibák, következő lépés

- **Utolsó ellenőrzött eredmény:** MK0 – dokumentáció elkészült; független tervellenőrzés (külön ellenőrző agent, csak olvasás) lefutott: 0 blokkoló, 9 jelentős, 8 kisebb megállapítás – mindegyik javítva a dokumentumokban (D-22…D-24, WORKFLOWS 6–7. fejezet, DOMAIN 3. fejezet, ARCHITECTURE 3. fejezet, követelmény-hozzárendelés).
- **Nyitott hibák:** –
- **Következő konkrét lépés:** független tervellenőrzés, majd MK1.
