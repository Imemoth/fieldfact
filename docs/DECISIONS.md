# FieldFact – Döntések és feltételezések

> **Vercel + Supabase ág:** ez a leírás az eredeti, Firebase-alapú változatról szól. Az üzleti szabályok változatlanok, a technikai felépítést lásd: [VERCEL-SUPABASE.md](VERCEL-SUPABASE.md).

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
| D-29 | Téma: Bootstrap 5.3 `data-bs-theme` + szemantikus `--ff-*` változók; az `index.html` előre sötét (nincs világos felvillanás) | V1.1 S1: egy helyen hangolható, Bootstrap-kompatibilis | Külön SCSS build témánként |
| D-30 | Megjelenési preferenciák böngészőn belül: `PreferencesStore` port + `LocalStoragePreferencesStore`, kulcs `fieldfact.prefs.v1.<uid>`, mezőnkénti validálás, sérült/tiltott tároló esetén alapérték | V1.1 S2, V11-04 | Firestore `users/{uid}.prefs` (V1.2) |
| D-31 | Egy idővonal-modell (`TimeScale`) és egy `ff-day-timeline` komponens `axis` bemenettel; 30 perc = 48 px vízszintesen, 36 px függőlegesen | V1.1 S3: azonos adat és művelet mindkét tengelyen, tesztelhető geometria | Két külön komponens |
| D-32 | Időablak: 07–19, bővítve a munkaidőkre és a kiszállásokra (pufferrel), egész órára. A távollét **nem** bővít, a sávja az ablakra vágva jelenik meg | V1.1 S4; a terhelésmérés mutatta, hogy egy egész napos távollét 00–24-re nyújtotta a naptárt | Teljes 0–24 |
| D-33 | Pontosan időarányos kártya, nincs minimális méret; keskeny kártyán a záró időpont új sorba törik | V1.1 S5, audit A-04 | Minimum méret (torzít) |
| D-34 | Húzás saját Pointer Events alapon, a sáv téglalapjához mérve, 30 perces rácsra, megfogási eltolással; széleknél automatikus görgetés csak a rács belsejébe lépés után | V1.1 S6; nincs új függőség, érintésen is működik | Angular CDK drag-drop |
| D-35 | Húzás nélküli út: „Kiosztás…” / „Áthelyezés…” párbeszéd és érintéses „Elhelyezés” mód, ugyanazzal az előnézettel és megerősítéssel; a párbeszéd fókuszcsapdás | V1.1 S7, V11-06, audit A-03 | – |
| D-36 | Előnézet kliensoldali `checkAssignment`-tel a technikus adott napi összes foglalásából; a párbeszéd dátuma lépteti a naptárt (így minden foglalás betöltődik), Mégse visszaállítja; betöltés alatt nincs megerősítés | V1.1 S8, audit A-02/A-05; a döntés a szerveré | Külön lekérdezés a párbeszédben |
| D-37 | Bizonytalan hálózati hiba után a kliens újraolvassa a munkalapot (legfeljebb 6 s), és csak akkor jelez sikert, ha a szerver a kért, a kiindulótól eltérő beosztást mutatja; változatlan beosztás nem menthető | V1.1 S9, audit A-06 | Vak újrapróbálás |
| D-38 | Terheltség: „x / y óra” + sáv; x a nem lemondott kiszállások ideje puffer nélkül, y a munkaidő mínusz távollét (`dayLoad`); százalék nincs | V1.1 S10; a megbízás csak tesztelt számítást enged | – |
| D-39 | Nincs „Sürgős” jelvény és értesítési harang | V1.1 S11: nincs adatforrás | Prioritás mező (V1.2) |
| D-40 | `bootstrap-icons` (MIT) és `@fontsource-variable/inter` (OFL-1.1) helyben csomagolva | V1.1 S12: offline demó | CDN |
| D-41 | Vállalatnév: `environment.organizationName` = „Multi Alarm Zrt.”; a demóadatok fiktívek | V1.1 S13, megbízás | – |
| D-42 | Fejléc-kereső csak munkaszervezőnek, a jogosult adatokból, kliensoldalon, ≥ 2 karakter | V1.1 S14 | Szerveroldali kereső (V1.2) |
| D-43 | Terheléses adatkészlet (`seed:load`, determinisztikus) és mérés (`test:perf`); a normál seed mai V1.1 kiszállásai a valós órához igazodnak (befejezett már véget ért, folyamatban lévő már elkezdődött; 10:00 előtt visszalépnek ütemezettre), a 10:30-as geometriai próbaelem rögzített | V1.1 S15; a terhelési önellenőrzés jelezte a jövőbeli „folyamatban” állapotot | Rögzített órák |
| D-44 | A naptár kiszállás-lekérdezése az első eredményt csak a szervertől fogadja el (`watchQueryServerFirst`); 8 s szerverválasz nélkül hibaállapot Újra gombbal (nem gyorsítótár-tartalom); tartományváltáskor betöltésjelzés | A terhelésmérés mutatta: napiról hetire váltáskor a Firestore gyorsítótár csak a mai nap kiszállásait adta | Gyorsítótár azonnali megjelenítése |
| D-45 | Akadálymentességi próba: `@axe-core/playwright` (MPL-2.0, csak fejlesztői függőség, nem kerül a buildbe) | WCAG AA mérés automatikusan | Kézi kontrasztmérés |

## Feltételezések

- F-01: A munkaidő hetente ismétlődő, naponta több intervallum is lehet (pl. ebédszünet).
- F-02: A területek irányítószám-listák; egy irányítószám több területhez is tartozhat.
- F-03: Az ügyfél a linken technikust nem választ és nem lát.
- F-04: A technikus mobilon online dolgozik (offline mód későbbi ütem).
- F-05: A PDF-et a kapcsolattartó e-mail-mellékletként kapja; ügyfélportál nincs.
- F-06: Munkaszüneti napokat az első kiadás nem kezel külön; ezeket a technikus munkaidejéből vagy távollétként kell kizárni.
