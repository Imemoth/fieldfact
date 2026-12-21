# FieldFact – UX: navigáció, képernyők, állapotok

## 1. Arculat [M]

| Token | Érték | Használat |
|---|---|---|
| `--ff-petrol` | `#102B30` | fejléc, oldalsáv, elsődleges sötét felület, szöveg sötét változat |
| `--ff-mint` | `#5EEAD4` | elsődleges kiemelés, aktív menü, fókuszgyűrű |
| `--ff-mint-light` | `#99F6E4` | másodlagos kiemelés, kijelölt naptárelem háttere |
| `--ff-offwhite` | `#F8FAFC` | oldalháttér |

Finom **útvonal-motívum**: a fejlécben és a belépő oldalon halvány, szaggatott görbe SVG-vonal pontokkal (kiszállási útvonalat idéz). Bootstrap 5 SCSS változókon keresztül testreszabva (`$primary` = petrol). Fókusz: 3 px mentazöld körvonal minden interaktív elemen (`:focus-visible`). Kontraszt: szöveg petrolon fehér/menta, világos háttéren petrol.

## 2. Szerepkörönkénti útvonalak

Belépés után a kezdőoldal a szerepkörtől függ: `dispatcher` → `/szervezes`, csak `technician` → `/feladataim`, csak `admin` → `/admin/munkatarsak`. Több szerepkörnél a menü az összes elérhető területet mutatja.

| Útvonal | Képernyő | Szerepkör | Eszköz |
|---|---|---|---|
| `/belepes` | Belépés | – | mind |
| `/jelszo-beallitas/:token` | Jelszó beállítása meghívó linkről | – | mind |
| `/szervezes` | **Munkaszervezői pult**: napi/heti naptár (technikus- és területszűrő, lapozás, „Ma”), jobb oldalon *Ütemezésre vár* lista | dispatcher | asztali |
| `/munkalapok` | Munkalaplista (állapotszűrő, keresés) | dispatcher | asztali |
| `/munkalapok/uj` | Új munkalap (ügyfél → objektum → kapcsolattartó → szolgáltatás → leírás) | dispatcher | asztali |
| `/munkalapok/:id` | Munkalap adatlap: összefoglaló, aktív kiszállás, **Ütemezés** panel (ajánlás / kézi kiosztás technikus-alkalmassággal), átütemezés, lemondás, foglalási link, PDF, kiszállás-előzmények, eseménynapló | dispatcher | asztali |
| `/ugyfelek`, `/ugyfelek/uj`, `/ugyfelek/:id` | Ügyféllista kereséssel; adatlap: szerkesztés, objektumok, kapcsolattartók, munkatörténet | dispatcher (admin: olvas) | asztali |
| `/objektumok`, `/objektumok/:id` | Objektumlista kereséssel; adatlap: szerkesztés, munkalapok, kiszállások, eseménynapló | dispatcher | asztali |
| `/technikusok`, `/technikusok/:id` | Technikusok; profil: területek, kompetenciák, heti munkaidő, távollétek | dispatcher, admin | asztali |
| `/admin/munkatarsak` | Munkatársak, meghívás, szerepkörök, tiltás | admin | asztali |
| `/admin/beallitasok` | Szolgáltatások, kompetenciák, területek (irányítószámok) | admin | asztali |
| `/feladataim` | **Technikus mobil**: kiemelt „Következő feladat” kártya, mai feladatok, következő napok | technician | telefon |
| `/feladataim/:visitId` | Kiszállás: cím (térkép link nélkül), kapcsolattartó (hívható telefonszám), feladat, megjegyzések; *Munka megkezdése*; munkalap űrlap; *Befejezés* | technician | telefon |
| `/foglalas/:token` | **Ügyfél foglalás**: munka összefoglaló, aktuális időpont, napválasztó, szabad időpontok, megerősítés, módosítás, lemondás | – (token) | mind |
| `/fejleszto/levelek` | Helyi levélnézet (csak emulátoros futásnál jelenik meg a menüben és a belépő oldalon) | – | mind |

Nem létező vagy nem engedélyezett útvonal: „Nincs jogosultságod ehhez az oldalhoz” oldal a saját kezdőlapra mutató gombbal. Egy csak technikus felhasználó által megnyitott `/munkalapok/:id` ide vezet; a mögöttes adatot a Security Rules sem adja ki.

## 3. Kulcsképernyők elvárásai

- **Munkaszervezői pult:** az első képernyőn látható a naptár és a kiosztatlan munkák száma/listája. Napi nézet: technikusonként oszlop, 07–19 óra sáv, kiszállás blokk (sorszám, objektum, szolgáltatás, idő); a pufferidő halvány sávként. Heti nézet: technikus × nap rács, kártyákkal. Kattintás → munkalap adatlap.
- **Ütemezés panel:** „Időpontajánlás” gomb (következő 7 nap, opcionális technikusszűrő) → időrendi lista (dátum, idő, technikus) „Lefoglalom” gombbal; üres eredménynél **indoklás** felsorolás. „Kézi kiosztás”: technikuslista, ahol a nem alkalmasak letiltva és okkal („Nem illetékes: 7621”, „Hiányzó kompetencia: Tűzjelző”), dátum + idő választó, mentéskor szerveroldali ellenőrzés és érthető hiba.
- **Technikus mobil:** egyhasábos, nagy (≥ 44 px) érintési célok, alsó fix akciógomb. Munkalap-űrlap: elvégzett munka (kötelező), ügyfélnek szóló megjegyzés, belső megjegyzés (jelölve: „nem kerül az ügyfél példányára”), eredmény: *Kész* / *További kiszállás szükséges* (indoklás kötelező).
- **Ügyfél foglalás:** egyszerű, mobilbarát; napok gombsorban (21 nap), alatta idősávok; megerősítő lépés; siker után összefoglaló és „Módosítás” / „Lemondás”.

## 4. Állapotok minden listán és műveleten [M: R-24]

| Állapot | Megjelenés |
|---|---|
| Betöltés | spinner + „Betöltés…” szöveg (`aria-live="polite"`) |
| Üres | barátságos szöveg + következő lépés gomb (pl. „Még nincs munkalap. Új munkalap”) |
| Hiba | piros figyelmeztető doboz érthető üzenettel + „Újra” gomb, ahol értelmes |
| Siker | zöld toast / inline visszajelzés (pl. „Időpont lefoglalva: 2026. 12. 18. 10:30”) |
| Művelet folyamatban | a gomb letiltva, spinnerrel; dupla beküldés kizárva |

## 5. Hibaüzenetek (szerver okkód → felület)

| Kód | Üzenet |
|---|---|
| `SLOT_TAKEN` | „Ezt az időpontot közben lefoglalták. Válassz másikat – frissítettük a listát.” |
| `NOT_ELIGIBLE_AREA` | „A technikus nem dolgozik ezen a területen (irányítószám: …).” |
| `NOT_ELIGIBLE_SKILL` | „A technikusnak hiányzik a szükséges kompetencia: …” |
| `OUTSIDE_WORKING_HOURS` | „Az időpont (utazással együtt) kívül esik a technikus munkaidején.” |
| `ABSENCE` | „A technikus ebben az időszakban távol van.” |
| `CONFLICT` | „Ütközik egy másik kiszállással (… – …), az utazási időt is figyelembe véve.” |
| `LINK_EXPIRED` | „A foglalási link lejárt. Kérj új linket a munkaszervezőtől.” |
| `LINK_REVOKED` | „Ez a foglalási link már nem érvényes.” |
| `TOO_LATE` | „A kezdés előtt 24 órán belül már csak telefonon módosítható az időpont.” |
| `INVALID_STATE` | „A művelet a munkalap jelenlegi állapotában nem végezhető el.” |
| `PERMISSION_DENIED` | „Nincs jogosultságod ehhez a művelethez.” |

## 6. Mobilnézet

Töréspont: Bootstrap `md` (768 px). Alatta az oldalsáv helyett felső sáv + lenyíló menü; táblázatok kártyalistává alakulnak. A technikus és az ügyfél nézete telefonra optimalizált (375 × 812 tesztnézet); a munkaszervezői naptár asztali elsődleges, mobilon napi lista nézetre vált.

## 7. V1.1 munkaszervezői felület (V11-01…V11-07)

Terv és döntések: `docs/V1.1-PLAN.md`, `docs/DECISIONS.md` D-29…D-45. Képernyőképek: `artifacts/v1.1/screens/`.

**Keret.** Bal oldalon petrol oldalsáv (logó, vállalatnév felirat, Naptár / Munkalapok / Ügyfelek / Objektumok / Technikusok, alul összecsukás, felhasználó, kilépés), felül fejléc (munkaszervezőnek globális kereső: munkalapszám, objektum, ügyfél; témamenü; monogram). 992 px alatt az oldalsáv lenyíló panel háttérréteggel. „Ugrás a tartalomra” link az első Tab-ra.

**Téma és tengely.** Két független kapcsoló. Téma: Sötét (alap) / Világos / Rendszer (élőben követi az operációs rendszert). Tengely: Vízszintes (alap) / Függőleges. Sűrűség: Kompakt / Normál / Részletes (csak a keresztirányú méret változik, az idő arányos marad). Minden választás felhasználónként, verziózva a böngészőben marad; a témamenüben „Megjelenés visszaállítása”. Ha a böngésző nem engedi a tárolást, a választás az adott munkamenetre érvényes, és a menü ezt kiírja.

**Napi idővonal.** Technikusonként sor (vízszintes) vagy oszlop (függőleges), rögzített idő- és névfejléccel. A fejlécben monogram, terheltség („x / y óra” + sáv) és kiválasztott munkánál alkalmasság („Alkalmas” vagy az ok). Ablak: 07–19, a munkaidőkre és kiszállásokra bővítve. 30 perc = 48 px vízszintesen, 36 px függőlegesen; a kártya pontosan időarányos. Halvány sávok: utazási puffer, munkaidőn kívül (sraffozott), távollét (felirattal). „Most” vonal piros címkével csak a mai napon. Kártyán: státusz ikon + időtartam, objektum, státusz szöveg + szolgáltatás, munkalapszám; a státusz szín nélkül is érthető (ikon és szöveg). Szűrésen kívüli helyszín halványítva és sraffozva, nem rejtve.

**Heti nézet.** Technikus × nap rács, napi terheltséggel, „nincs munkaidő” jelöléssel; a napfejléc és a cella gombja a napi nézetre lép, a kártya a munkalapra.

**Várólista.** Jobb oldalon „Ütemezésre vár” darabszámmal, összecsukható; elemenként szolgáltatás, időtartam, objektum, munkalapszám, cím, „Kiosztás…”, „Elhelyezés” és „Munkalap”. 1200 px alatt alapból összecsukva.

**Kiosztás és áthelyezés.** Három egyenértékű út: (1) húzás a várólistáról vagy egy ütemezett kártyáról a sávra (30 perces rácsra illesztett szellemkép, széleken automatikus görgetés); (2) „Kiosztás…” / „Áthelyezés…” párbeszéd billentyűzettel; (3) érintésnél „Elhelyezés” mód, majd koppintás a sávra. Mindhárom ugyanabba a párbeszédbe fut: technikus (nem alkalmasak az okkal), dátum, kezdés, jelenlegi → új beosztás, pufferek, előzetes ellenőrzés. Mentés csak kifejezett megerősítéssel; a döntést a szerver hozza. Megkezdett és lezárt kiszállás nem helyezhető át. A párbeszéd fókuszcsapdás, Escape / Mégse után az eredeti nap és a fókusz visszaáll.

**Hibák a párbeszédben.** Ütközés vagy közben foglalt időpont: „… A korábbi beosztás változatlan maradt.” + friss időpontajánlat. Megváltozott munkalap-állapot (`INVALID_STATE`): a párbeszéd bezárul, értesítő. Bizonytalan hálózati hiba: a kliens újraolvassa a munkalapot, és csak a tényleges állapot alapján jelez sikert vagy hibát.

**Naptár betöltési hiba.** Ha 8 másodpercen belül nem érkezik szerverválasz, vagy a lekérdezés hibát ad, a naptár helyén külön hibaállapot jelenik meg („A naptár nem tölthető be”, magyarázat, „Újra” gomb), nem üres naptár. Az „Újra” ugyanazt a napot vagy hetet kéri le újra; a nézet és a szűrők nem változnak.

**Változatlan áthelyezés.** Ha az áthelyező párbeszédben a technikus és a kezdés megegyezik a jelenlegivel, a megerősítés tiltott („Az új beosztás megegyezik a jelenlegivel”).
