# FieldFact – 5 perces bemutató szerepkörönként

**Előkészítés (bemutató előtt, 1 perc):** `npm run demo`, majd várd meg a `FieldFact fut: http://localhost:5000` sort. Nyiss két böngészőablakot: egy asztalit és egy keskenyet (vagy a fejlesztői eszközök mobilnézetét, pl. iPhone 13). Jelszó mindenkinek: `Demo-1234!`.

A bemutató ugyanazt a történetet követi, amit az `e2e/demo-flow.spec.ts` automatikusan végigjátszik. A képernyőképek az `artifacts/screenshots/` mappában vannak (`npm run test:e2e` után).

| Idő | Szerepkör | Lépés | Mit mutass meg |
|---|---|---|---|
| 0:00 | **Munkaszervező** (`szervezo@…`), asztali | Belépés → **Munkaszervezés** pult | Napi és heti naptár technikusonként, ütemezésre váró munkák listája, technikus- és területszűrő |
| 0:30 | Munkaszervező | **+ Új munkalap**: Példa Üzletlánc Kft. → Pécs, Belváros → Kiss Katalin → Tűzjelző karbantartás → **Munkalap rögzítése** | Az objektumhoz csak a hozzá tartozó kapcsolattartók választhatók. A munkalap időpont nélkül jön létre („Ütemezésre vár”) |
| 1:00 | Munkaszervező | Munkalap → **Kézi kiosztás** fül, Technikus lista | Csak Tóth Tamás választható. A többiek mellett ott az indok: „Nem illetékes: 7621”, „Hiányzó kompetencia: …” |
| 1:20 | Munkaszervező | **Időpontajánlás** → *Időpontok keresése* | Valós kapacitás szerinti ajánlatok (munkaidő, távollét, 30 perc utazási puffer). Itt most nem foglalunk |
| 1:40 | Munkaszervező | **Foglalási link küldése** | Az eseménynaplóban megjelenik a kiküldés. A link 7 napig érvényes, és csak ehhez a munkához ad hozzáférést |
| 2:00 | **Ügyfél** (Kiss Katalin), mobil | `localhost:5000/fejleszto/levelek` → „Időpontfoglalás” levél → link | A helyi levélnézet a valódi postafiókot helyettesíti. Mobilon: munka, helyszín, időtartam; a technikus neve nem látszik |
| 2:20 | Ügyfél | Nap → időpont (holnaputáni nap) → **Időpont megerősítése** | Visszaigazolás az oldalon és e-mailben. A 24 órán túli foglalás módosítható vagy lemondható ugyanazon a linken |
| 2:50 | Munkaszervező, asztali | **Naptár → Hét** | A foglalás Tóth Tamás sorában. A Budapest szűrővel eltűnik, a Pécs szűrővel visszajön |
| 3:10 | **Technikus** (`toth.tamas@…`), mobil | Belépés → **Feladataim** → *Következő feladat* kártya | Cím, belépési információ (szervizbejárat), egy koppintásos hívás, előzmények |
| 3:30 | Technikus | **Munka megkezdése** → elvégzett munka, ügyfélnek szóló és belső megjegyzés → *Elvégezve* → **Befejezés és lezárás** | Mobilbarát űrlap. Újratöltés után is lezárva marad |
| 4:00 | Technikus | **Munkalap PDF letöltése** | Ékezetes PDF a munka adataival. A belső megjegyzés nem kerül bele |
| 4:15 | Ügyfél | Levélnézet → „Munkalap lezárva” levél → **Melléklet letöltése** | A kapcsolattartó megkapja az ügyfélpéldány PDF-et |
| 4:35 | Munkaszervező | **Objektumok → Pécs, Belváros** | Kiszállás-előzmények: a 30 nappal korábbi és a mai munka, eseménynapló végrehajtóval |
| 4:50 | **Admin** (`admin@…`) | **Munkatársak** | Meghívó küldése több szerepkörrel (pl. munkaszervező + technikus). Ilyen Kovács Kristóf is |

## Ha marad idő (szélső esetek)

- **Versenyhelyzet:** két böngészőben ugyanarra az időpontra kattintva csak az egyik foglalás sikerül, a másik ezt kapja: „Ezt az időpontot közben lefoglalták…”. Automatikusan: `npm run test:stability`.
- **Jogosultság:** Tóth Tamásként a `localhost:5000/munkalapok/wo-minta` cím nem nyílik meg („Nincs jogosultságod…”).
- **Lejárt vagy visszavont link:** munkalapon *Link visszavonása*. Utána a régi link ezt írja ki: „Ez a foglalási link már nem érvényes”.
- **Nincs alkalmas technikus:** Győri objektumra klímaszerviz esetén az ajánlás megindokolja, miért nincs időpont (pl. „Szabó Sándor: hiányzik – Klíma és szellőzés”).

## V1.1 munkaszervezői felület – 5 perc

Részletesen, bizonyítékokkal: `docs/V1.1-REPORT.md` 2. fejezet. Indítás: `npm run demo`, belépés `szervezo@fieldfact-demo.example.test` / `Demo-1234!`, asztali ablak (≥ 1366 px).

| Idő | Lépés | Mit mutass meg |
|---|---|---|
| 0:00 | Belépés → **Naptár** (mai nap) | Sötét téma, vízszintes idővonal akkor is, ha az OS világos. „Most” vonal, státuszok ikonnal és szöveggel, puffer, munkaidőn kívüli sáv, terheltség |
| 0:45 | Témamenü → Világos, majd tengelyváltó → Függőleges | Ugyanazok a kártyák, ugyanaz a kijelölés; újratöltés után is megmarad |
| 1:30 | **Hét**, majd egy nap fejléce | Heti rács terheltséggel; visszalépés a napra |
| 2:00 | Terület: Pécs → várólista: „Riasztóhiba elhárítása – Pécs, Uránváros” kijelölése, majd **Kiosztás…** | A fejlécekben „Alkalmas”: Nagy Noémi és Tóth Tamás (terület + riasztó kompetencia), „Alkalmas a naptárban: 2 / 2 technikus”; a párbeszédben a nem alkalmasak mellett az ok. Nagy Noémi, következő munkanap, 14:00 → előnézet → **Kiosztás megerősítése** |
| 3:00 | Egy ütemezett kártya húzása egy másik időpontra | Szellemkép a rácson, előnézet a régi → új időponttal, Mégse → semmi nem változik |
| 3:45 | Második ablakban ugyanarra az időpontra kiosztás | Az egyik sikerül, a másik: „… A korábbi beosztás változatlan maradt.” + friss ajánlat |
| 4:20 | Keskeny ablak (390 px) → „Elhelyezés” → koppintás a sávra | Érintéses út ugyanazzal a megerősítéssel |
| 4:45 | Tab-bal egy kártyára, Enter | Billentyűzettel elérhető részletpanel, látható fókusz |
