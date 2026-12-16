# FieldFact – Döntések és feltételezések

Formátum: döntés · indoklás · következmény. Minden döntés módosítható; az érintett konstansok helye zárójelben.

| ID | Döntés | Indoklás | Következmény |
|---|---|---|---|
| D-01 | Monorepó: `shared/` (tiszta TS), `functions/`, `web/` (Angular a megbízás szerint alkönyvtárban) | Az üzleti szabály egy helyen, a kliens és a szerver ugyanazt futtatja | `functions` esbuild-del csomagol, hogy a `shared` kód bekerüljön |
| D-02 | Minden üzleti állapotváltás Cloud Functions callable-ön, tranzakcióban; a kliens csak törzsadatot ír közvetlenül | Megbízható újraellenőrzés és ütközésvédelem csak szerveroldalon garantálható | A Functions emulátor a helyi futás része |
| D-03 | Napi kapacitás-dokumentum (`capacityDays/{tech}_{nap}`) mint tranzakciós zárolási pont | A Firestore lekérdezéses tranzakció fantomsorokat nem véd meg egyértelműen; egy ismert dokumentum írás-olvasása igen | Minden foglalás ezt a dokumentumot is írja; integritási invariáns a `DOMAIN.md`-ben |
| D-04 | Utazási puffer: két szomszédos munka között `max(b1, b2)` perc; az első munka előtt és az utolsó után is `b` perc a munkaidőn belül | Egyszerű, a megbízás 10–12 órás példáját pontosan teljesíti; az utazás munkaidő | Konstans: szolgáltatásonként `travelBufferMinutes` |
| D-05 | Időpontrács 30 perc (`SLOT_STEP_MINUTES`) | Ügyfél számára áttekinthető; a példa (10:30) rajta van | `shared/src/scheduling/constants.ts` |
| D-06 | Több alkalmas technikus: legkisebb aznapi terhelés → név (hu) → uid | Egyszerű, megismételhető, kiegyenlíti a terhelést | Tesztelve egységteszttel |
| D-07 | Ügyféllink: 7 nap lejárat, új link visszavonja a régit; a `bookingLinks` kollekcióban a token csak SHA-256 hash-ként szerepel (a kiküldött levél törzse – a `mail` dokumentum – természetéből adódóan tartalmazza a linket) | Biztonság és egyszerű visszavonás | `LINK_TTL_DAYS` |
| D-08 | Ügyfél foglalási ablaka: holnaptól 21 napig; módosítás/lemondás a kezdés előtt 24 órán belül nem | Elég idő a szervezésre; telefonos egyeztetés a rövid távra | `CUSTOMER_*` konstansok |
| D-09 | Munkatárs felvétele: admin meghív (név, e-mail, szerepkörök) → Auth fiók jelszó nélkül → meghívó levél jelszóbeállító linkkel (oobCode) → saját `/jelszo-beallitas` oldal | Nincs megosztott ideiglenes jelszó; emulátorral is végigjátszható | Első admin: `npm run create-admin` (Admin SDK), demóban a `npm run seed` is létrehozza |
| D-10 | Szerepkörök Auth custom claimben + `users` tükör | A Security Rules olcsón, lekérdezés nélkül ellenőriz | Szerepkör-változás után a kliens frissíti az ID tokent |
| D-11 | Levelek a `mail` kollekcióba (Trigger Email bővítmény-kompatibilis szerkezet), helyben `/fejleszto/levelek` nézet | Valós címzettnek nem megy ki levél; élesben bővítménnyel kiküldhető | A levélnézet csak emulátorban él (`FUNCTIONS_EMULATOR`) |
| D-12 | PDF szerveroldalon pdfmake + beágyazott Roboto betűkészlet | Biztos magyar ékezet (ő, ű), ugyanaz a dokumentum letöltéshez és melléklethez | Ügyfélpéldány: belső megjegyzés nélkül; belső példány: azzal |
| D-13 | Egy munkalap – egy aktív kiszállás; „további kiszállás szükséges” eredménynél a munkalap visszakerül `unscheduled` állapotba | Egyértelmű állapot, megőrzött előzmények | Új kiszállás ugyanazzal a folyamattal foglalható |
| D-14 | Technikus bármikor megkezdheti a saját ütemezett kiszállását (nem csak a kezdés napján) | Korai érkezés / demó; a kezdés tényleges ideje naplózott | `startedAt` külön mező |
| D-15 | Távollét nem rögzíthető aktív kiszállásra | Különben a garantált időpont sérülne | Előbb át kell ütemezni |
| D-16 | Átütemezés ugyanazon kiszállás módosítása (nem új kiszállás) | Az előzmény a naplóban megmarad; egyszerűbb kapacitáskezelés | `VISIT_RESCHEDULED` esemény a régi és új idővel |
| D-17 | Keresés kliensoldalon, ékezetfüggetlen `searchText` alapján | Projektméret; nincs külső keresőszolgáltatás | Nagy adatnál keresőindex kell |
| D-18 | Angular 21 LTS (21.2.x), Bootstrap 5.3, Firebase JS SDK 12 (AngularFire nélkül) | Az AngularFire közvetlen függés nélkül is elég, kevesebb verzióütközés | Adapterek saját kézzel |
| D-19 | Tesztek: Vitest (shared egység, Angular egység, szabály- és integrációs tesztek emulátoron), Playwright (E2E, asztali + mobil nézet) | Gyors, egységes eszközlánc | `npm test`, `npm run test:integration`, `npm run test:e2e` |
| D-20 | `npm install` `legacy-peer-deps` beállítással (`.npmrc`) | Az npm 10.9 hibásan oldja fel a Vitest 4 / jsdom opcionális peer-függőségeit | Csak telepítési beállítás |
| D-22 | Foglaláskor a link lejárata a kezdésig meghosszabbodik; a linkes módosítás atomi átütemezés; ismételt azonos kérés idempotens | Tervellenőrzés (MAJOR 2–3): különben a 7 napnál későbbi foglalás nem kezelhető, és a sikertelen módosítás elveszítené a régi időpontot | `publicLinkBook` két ága egy tranzakcióban |
| D-23 | Technikus munkalap-hozzáférése: aktív technikus + aki ténylegesen megkezdett kiszállást (`accessTechnicianIds`) | Tervellenőrzés (MAJOR 4): az átütemezéssel elvett technikus ne lásson tovább | Rules + `getWorkOrderPdf` ugyanazt vizsgálja |
| D-24 | Lezárt kiszállás is a kapacitásban marad (csak lemondás szabadít fel) | A terhelésszámítás és a lezárt munka utáni puffer helyes marad | Kapacitás-invariáns a `DOMAIN.md` 3.4 pontban |
| D-25 | Címzettváltáskor (`updateWorkOrder`) a munkalap aktív linkjei visszavonódnak; a link a kiküldéskori címzettet tárolja, eltérés esetén nem használható | Záró audit #1: a korábbi címzett ne kezelhesse tovább a foglalást, a napló a valódi kezdeményezőt mutassa | Új linket a munkaszervező küld |
| D-26 | A Security Rules a szerepkört a `users/{uid}` dokumentumból olvassa, nem a token claimből | Záró audit #2: a szerepkör elvétele azonnal hasson | A claim továbbra is beállítódik (felületi navigációhoz) |
| D-27 | Az ügyfélnek legkorábban a „holnap” és a „most + 24 óra” közül a későbbi időpont ajánlható | Záró audit #5: a saját foglalását az ügyfél mindig módosíthassa | `customerBookingWindow` |
| D-28 | Kompetencia és terület nem törölhető (csak átnevezhető); technikusi profil nem szűkíthető úgy, hogy meglévő jövőbeli foglalás szabálytalanná váljon | Záró audit #7–8: hivatkozási integritás | Törlés/archiválás későbbi ütemben, hivatkozás-ellenőrzéssel |
| D-21 | Demó cégnév: *FieldFact Demo Szerviz Kft.*, ügyfél: *Példa Üzletlánc Kft.*, címek `example.test` domainnel | Valós céges/személyes adat nélkül [M] | – |

## Feltételezések

- F-01: A munkaidő hetente ismétlődő, naponta több intervallum is lehet (pl. ebédszünet).
- F-02: A területek irányítószám-listák; egy irányítószám több területhez is tartozhat.
- F-03: Az ügyfél a linken technikust nem választ és nem lát.
- F-04: A technikus mobilon online dolgozik (offline mód későbbi ütem).
- F-05: A PDF-et a kapcsolattartó e-mail-mellékletként kapja; ügyfélportál nincs.
- F-06: Munkaszüneti napokat az első kiadás nem kezel külön; ezeket a technikus munkaidejéből vagy távollétként kell kizárni.
