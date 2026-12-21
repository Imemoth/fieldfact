# FieldFact – Szállítási terv, elfogadási tesztek, állapot

> **Vercel + Supabase ág:** ez a leírás az eredeti, Firebase-alapú változatról szól. Az üzleti szabályok változatlanok, a technikai felépítést lásd: [VERCEL-SUPABASE.md](VERCEL-SUPABASE.md).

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
| A-02 | Több szerepkör | Egy munkatárs munkaszervező + technikus; csak technikus fiók idegen munkalapot közvetlenül sem ér el | `tests/acceptance.test.ts` (A-02), `tests/audit-fixes.test.ts` (#2), `e2e/demo-flow.spec.ts` 4. lépés |
| A-03 | Terület és szaktudás | Pécsi munkára területen kívüli / kompetencia nélküli kolléga nem választható | `shared/test/scheduling.test.ts` + `tests/acceptance.test.ts` (A-03) + `e2e/demo-flow.spec.ts`, `e2e/edge-cases.spec.ts` |
| A-04 | Valós kapacitás | 10–12 rés, 30–30 perc utazás: 60 perc belefér, 90 nem; távollét kizár | `shared/test/scheduling.test.ts` + `tests/acceptance.test.ts` (A-04) |
| A-05 | Versenyhelyzet | Egy alkalmas technikus átfedő idejére két egyidejű kérésből legfeljebb egy sikeres; a másik új időpontot választhat | `tests/acceptance.test.ts` (A-05, párhuzamos hívások) + `npm run test:stability` (10 kör) |
| A-06 | Átütemezés és lemondás | Ütközéskor a régi időpont marad; sikeres módosítás/lemondás után a régi kapacitás felszabadul | `tests/acceptance.test.ts` (A-06) + `tests/audit-fixes.test.ts` (ügyfél saját átütemezése/lemondása) |
| A-07 | Ügyféllink | Érvényes link csak az érintett munkát éri el; lejárt/visszavont linkkel nincs művelet | `tests/acceptance.test.ts` (A-07) + `tests/audit-fixes.test.ts` (#1, #5) + `e2e/edge-cases.spec.ts` |
| A-08 | Lezárás | Telefonos nézetben végigvihető; PDF megnyitható, a megfelelő tesztcímzetthez kerül, előzmény újratöltés után megmarad | `e2e/demo-flow.spec.ts` (mobil nézet) + `tests/acceptance.test.ts` (A-08, PDF-szövegkinyerés) |

Követelmény-hozzárendelés: A-01→R-22 · A-02→R-01, R-19, R-23 · A-03→R-05, R-10 · A-04→R-06, R-10 · A-05→R-13 · A-06→R-09, R-13 · A-07→R-12 · A-08→R-14, R-15, R-16, R-17.

## 3. Követelmények állapota

Állapot: ⬜ nincs kész · 🟨 folyamatban · ✅ kész és ellenőrizve · ⚠️ kész, részben ellenőrizve

| ID | Állapot | Ellenőrzés módja | Legutóbbi eredmény |
|---|---|---|---|
| R-01 | ✅ | integráció: `inviteStaff`/`updateStaff` csak admin, több szerepkör; E2E: admin munkatárslista | integráció: `staff-and-data.test.ts`; E2E: admin meghívás több szerepkörrel |
| R-02 | ✅ | integráció: meghívó levél + jelszóbeállítás; `create-admin` szkript futtatása | integráció + E2E: meghívó → jelszóbeállítás → belépés; `create-admin` szkript (README) |
| R-03 | ✅ | integráció + E2E: munkalap létrehozása objektum/kapcsolattartó egyezés ellenőrzéssel | integráció + E2E 1. lépés |
| R-04 | ✅ | egység: ékezetfüggetlen keresés; E2E: ügyfél/objektum keresés, objektum előzmények | egység (`misc.test.ts`) + E2E 7. lépés (objektum előzmények) |
| R-05 | ✅ | egység: illetékesség irányítószám alapján (A-03) | egység + integráció A-03 |
| R-06 | ✅ | egység + integráció: munkaidő, távollét, időtartam, puffer (A-04) | egység + integráció A-04; távollét-ütközés tiltva |
| R-07 | ✅ | integráció: ütemezetlen munkalap, további kiszállás az előzmény megőrzésével | integráció A-08 „további kiszállás” |
| R-08 | ✅ | E2E: napi/heti naptár, technikus- és területszűrő | E2E 3. lépés: heti nézet, terület-szűrő |
| R-09 | ✅ | integráció: `scheduleVisit` (foglalás és átütemezés), `cancelVisit`, `suggestSlots` | integráció A-06 + E2E szélső eset (ütközés, eredeti marad) |
| R-10 | ✅ | egység + integráció: azonos szabályfüggvény kézi/automatikus/link úton (A-03, A-04) | egység + integráció: ugyanaz a `checkEligibility`/`checkSlot` mindhárom úton |
| R-11 | ✅ | egység: determinisztikus választás, indoklás üres eredménynél | egység (tie-break, indoklás) + E2E „nincs alkalmas technikus” |
| R-12 | ✅ | integráció (A-07) + E2E: ügyféllink foglalás/módosítás/lemondás | integráció A-07 + `audit-fixes` (átütemezés, lemondás); E2E foglalás + módosítás |
| R-13 | ✅ | integráció (A-05, A-06) | integráció A-05/A-06; stabilitás 10/10 |
| R-14 | ✅ | integráció + E2E mobil (A-08) | integráció A-08 + E2E 5. lépés mobil nézetben |
| R-15 | ✅ | integráció: PDF szövegkinyerés (ékezetek, belső megjegyzés hiánya az ügyfélpéldányban) | integráció + E2E: PDF-szöveg ékezetekkel, belső megjegyzés csak belső példányon |
| R-16 | ✅ | integráció: `mail` dokumentumok fajtánként; E2E: levélnézetből link megnyitása | integráció (mail dokumentumok) + E2E levélnézet |
| R-17 | ✅ | integráció: események a fő állapotváltásoknál, végrehajtóval | integráció: események végrehajtóval; `audit-fixes` #1 (ügyféllink-szereplő) |
| R-18 | ✅ | E2E: munkaszervezői pult ütemezésre váró lista + naptár | E2E 1. és 3. lépés |
| R-19 | ✅ | Rules-teszt + E2E mobil: saját feladatok | integráció A-02 + E2E 4–5. lépés |
| R-20 | ✅ | egység: formázás és időzóna (DST); E2E: magyar felület | egység (DST, formázás) + E2E (hu-HU, Europe/Budapest) |
| R-21 | ✅ | ESLint `no-restricted-imports` szabály a Firebase-importokra; dokumentáció | `npm run lint`: ESLint `no-restricted-imports` (próbával ellenőrizve, hogy jelez) |
| R-22 | ✅ | A-01: `scripts/fresh-install-check.sh`; README | `scripts/fresh-install-check.sh` sikeres (tiszta klón) |
| R-23 | ✅ | Rules-tesztek + Functions jogosultsági tesztek (A-02) | integráció A-02 + `audit-fixes` #2, #7, #9; független audit kézi próbái |
| R-24 | ⚠️ | E2E + kézi ellenőrzés képernyőképekkel (asztali + mobil) | E2E képernyőképek (asztali + mobil), audit UX-megjegyzései javítva; valós eszközön nem tesztelt |
| R-25 | ✅ | kódátnézés a végső auditban | független záró audit: 0 blokkoló; 3 jelentős és a kisebbek közül 6 javítva |

## 4. V1 záró állapot (2026-12-16)

- **Utolsó ellenőrzött eredmény (2026-12-16):** MK0–MK6 kész. build ✅, lint ✅, egység 36 + 8 ✅, integráció 33/33 ✅, E2E 10/10 ✅, A-05 stabilitás 10/10 ✅, A-01 tiszta telepítés ✅. Részletek: `docs/FINAL-REPORT.md`.
- **Elfogadási próbák:** A-01…A-08 mind sikeres (automatizáltan).
- **Nyitott hibák / ismert korlátok:** lásd `docs/FINAL-REPORT.md` 5. fejezet (munkaszüneti napok, levéltörzsben tárolt link, valós eszközös mobilteszt).
- **Következő konkrét lépés:** felhasználói átnézés; éles Firebase-projekt csak külön engedéllyel.

## 5. V1.1 követelmények (V11-01…V11-09)

Terv: `docs/V1.1-PLAN.md`. Állapot: ⬜ nincs kész · 🟨 folyamatban · ✅ kész és ellenőrizve · ⚠️ részben ellenőrizve.

| ID | Tartalom | Állapot | Ellenőrzés módja | Legutóbbi eredmény |
|---|---|---|---|---|
| V11-01 | Napi idővonal, sötét téma, vízszintes tengely: rögzített fejlécek, „most” vonal, időarányos kártya, puffer / távollét / munkaidőn kívüli sáv, státusz ikon + felirat, jelmagyarázat | ✅ | egység (`TimeScale`, modell) + E2E geometria (10:30 + 60 perc = 2 egység) + képernyőkép | `timeline.model.spec`, `v11-dispatch` 1. próba ✅; `naptar-nap-dark-h-1440.png` |
| V11-02 | Függőleges napi nézet, nézetváltó, állapotmegőrzés váltáskor, heti nézet napra lépéssel | ✅ | E2E: azonos eseményhalmaz, nap–hét–nap visszatérés | `v11-dispatch` ✅ |
| V11-03 | Világos téma petrol oldalsávval, szemantikus színváltozók, kontraszt | ✅ | E2E 4 téma–irány pár + képernyőképek, axe WCAG AA | `v11-dispatch`, `v11-visual` ✅ (axe: súlyos/kritikus 0, 3 oldal × 2 téma) |
| V11-04 | Felhasználónkénti, verziózott preferenciák, hibatűrés, visszaállítás, szerepkörhöz illő útvonalak | ✅ | egység (validálás, sérült tároló) + E2E (újratöltés, két felhasználó, kijelentkezés) | `preferences.spec` 7 ✅, `v11-dispatch` ✅ |
| V11-05 | Összecsukható oldalsáv és várólista, jogosultságszűrt keresés, szűrők hatóköre, sűrűség, saját görgetés | ✅ | E2E + nagyított nézet + fókuszvisszaadás | `v11-dispatch`, `v11-visual` (125/200 %), `v11-regressions` A-01 ✅ |
| V11-06 | Kiosztás és átütemezés húzással, billentyűzettel, érintéssel; előnézet, megerősítés, hibakezelés | ⚠️ | E2E mindkét tengelyen, hibás esetek (útvonal-hamisítás), A-04/A-05 integráció | `v11-dispatch`, `v11-acceptance`, `v11-regressions` ✅ (A-06 igazolt áthelyezés, betöltési hibaállapot); **valódi iPhone Safari: NOT RUN** – `docs/V1.1-IPHONE-CHECKLIST.md` |
| V11-07 | Munkalap, időpontajánlás csoportosítva, technikusi mobil (két lezárási ág), ügyfélfoglalás, levélnézet jelölése, egységes felületek | ✅ | E2E + mobil képernyőképek | `v11-screens` 7 ✅, `demo-flow` ✅ |
| V11-08 | Közös adat és szabály a két naptárhoz, réteghatárok, Angular-minták | ✅ | lint (Firebase-import szabály), kódátnézés, egységtesztek | lint 0, független audit: réteghatár rendben |
| V11-09 | Terheléses adatkészlet és mérés, 5 képernyőméret, friss telepítés, átadási csomag | ✅ | `seed:load` + `test:perf`, `v11-visual`, `fresh-install-check.sh`, V1.1-REPORT | perf.json (medián: nap 375 ms, hét 315 ms, tengely 47 ms); fresh-install: 6. fejezet |

## 6. Aktuális állapot (V1.1), folytatási pont

- **Ág:** `feat/v1.1-dispatch-ux` (helyi). **Utolsó ellenőrzött kódcommit:** `c9cbd4d`; végső futás 2026-12-17: build 0, lint 0, egység 40 + 28 ✅, integráció 33/33 ✅, E2E 35/35 (0 kihagyott) ✅, A-05 10/10 ✅, terhelés 1/1 ✅. Naplók: `artifacts/v1.1/final/`. Beszámoló: `docs/V1.1-REPORT.md`.
- **Friss telepítés (A-01):** az utolsó commit után futtatva, eredmény a V1.1 átadási üzenetben és `artifacts/v1.1/final/fresh-install.log`.
- **Második kör:** A-06 és a naptár betöltési hibaállapota javítva, regressziós próbával (`docs/V1.1-REPORT.md` 6b). Valódi iPhone Safari próba: NOT RUN.
- **Nyitott hibák / korlátok:** `docs/V1.1-REPORT.md` 7. fejezet (A-08, A-10, A-12, A-14, A-15, valódi iPhone próba).
- **Következő konkrét lépés:** felhasználói átnézés; publikálás (push, PR, merge) csak külön engedéllyel.
