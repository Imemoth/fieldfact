# FieldFact – Termékleírás (első kiadás)

*Right people. Right place. Right time.*

Jelölések: **[M]** = megrendelői követelmény (a megbízásból), **[T]** = saját tervezési döntés (indoklás: `DECISIONS.md`).
A követelményazonosítók (`R-xx`) a `DELIVERY.md` állapottáblájában követhetők.

## 1. Üzleti cél

[M] Egy országosan működő szervizcsapat munkaszervezője egy helyen lássa, melyik objektumon milyen feladat vár, ki alkalmas rá, mikor tudja vállalni, és mi történt a kiszálláson. Az időpont-egyeztetés egy részét az ügyfél kapcsolattartója önállóan intézze egyedi linken. A technikus telefonról dokumentálja a munkát.

**Központi ígéret [M]:** az ügyfél csak olyan időpontot kap, amelyre a rendszer az ismert feltételek (illetékesség, kompetencia, munkaidő, távollét, meglévő foglalás, munkaidőtartam, utazási puffer) alapján megfelelő technikust tud biztosítani.

A FieldFact **egyetlen vállalat** belső rendszere, több régióval és sok ügyféllel. A demóban a fiktív üzemeltető a *FieldFact Demo Szerviz Kft.*, a fiktív ügyfél a *Példa Üzletlánc Kft.* – minden adat szintetikus.

## 2. Szereplők

| Szereplő | Leírás | Belépés |
|---|---|---|
| Adminisztrátor | Munkatársak meghívása, szerepkörök, aktiválás/tiltás, beállítások (szolgáltatások, kompetenciák, területek) | E-mail + jelszó |
| Munkaszervező (diszpécser) | Ügyfelek, objektumok, kapcsolattartók, munkalapok, kiszállások, technikusi adatok, naptár | E-mail + jelszó |
| Technikus | Saját napi feladatai mobilon, munkavégzés rögzítése, lezárás | E-mail + jelszó |
| Ügyfél-kapcsolattartó | Időpontfoglalás, -módosítás, lemondás egyedi linken, végleges dokumentum e-mailben | Fiók nélkül, tokenes link |

[M] Egy személy több szerepkört is betölthet (pl. munkaszervező + technikus).

## 3. Felhasználói történetek (első kiadás)

| ID | Történet | Követelmény |
|---|---|---|
| US-01 | Adminisztrátorként meghívok egy új munkatársat e-mail-címmel és szerepkörökkel, hogy a saját jelszavát beállítva beléphessen. | R-01, R-02 |
| US-02 | Adminisztrátorként módosítom egy munkatárs szerepköreit, vagy letiltom a hozzáférését. | R-01 |
| US-03 | Munkaszervezőként ügyfelet, objektumot és kapcsolattartót rögzítek, keresek és szerkesztek. | R-03, R-04 |
| US-04 | Munkaszervezőként időpont nélkül rögzítek egy munkalapot (objektum + szolgáltatás + címzett kapcsolattartó). | R-07 |
| US-05 | Munkaszervezőként a naptárban (napi/heti, technikus- és területszűrővel) látom a kiszállásokat, mellette az ütemezésre váró munkákat. | R-08, R-18 |
| US-06 | Munkaszervezőként időpontajánlást kérek; ha nincs, érthető indoklást kapok. | R-09, R-11 |
| US-07 | Munkaszervezőként kézzel kiosztom, átütemezem vagy lemondom a kiszállást; a rendszer ugyanazokat a feltételeket ellenőrzi. | R-09, R-10 |
| US-08 | Munkaszervezőként foglalási linket küldök a kapcsolattartónak, illetve visszavonom. | R-12, R-16 |
| US-09 | Kapcsolattartóként a linken szabad időpontot választok, módosítom vagy lemondom. | R-12, R-13 |
| US-10 | Technikusként telefonon látom a mai és következő feladataimat, megnyitom, rögzítem a kezdést, az elvégzett munkát, a megjegyzéseket és a befejezést. | R-14, R-19 |
| US-11 | Technikusként jelzem, ha további kiszállás szükséges; a munkalap visszakerül az ütemezésre várók közé, az előzmény megmarad. | R-07, R-14 |
| US-12 | Kapcsolattartóként lezáráskor e-mailben megkapom a munkalap PDF-et (belső megjegyzések nélkül). | R-15, R-16 |
| US-13 | Munkaszervezőként az objektum adatlapján visszakeresem a korábbi kiszállásokat és az eseménynaplót. | R-04, R-17 |
| US-14 | Technikusként, ha nincs munkaszervezői jogom, más munkalapját közvetlen URL-lel sem érem el. | R-23 |

## 4. Az első kiadás határai

**Benne van [M]:** a fenti történetek; napi és heti naptár; automatikus időpontajánlás; ütközésvédelem; ügyféllink; mobil munkavégzés; PDF; e-mail értesítések helyi levélnézettel; eseménynapló; magyar felület, 24 órás idő, Europe/Budapest.

**Nincs benne (későbbi ütem) [M]:** havi naptár, drag & drop, fotófeltöltés, ügyfélaláírás, vezetői kimutatások (1. bővítési kör); ügyfélfiókos dokumentumtár, útvonaloptimalizálás, MiniCRM-integráció, offline működés, összetett SLA-kezelés (későbbi ütemterv); több előfizető (multi-tenant), csomagkezelés, számlázás, általános CRM.

**Felületi elv [M]:** nincs működés nélküli gomb vagy látszatfunkció; a fenti kimaradt funkciók nem jelennek meg a felületen.

**Környezet [M]:** az első kiadás helyben, Firebase Emulator Suite-tal fut. Éles Firebase-projekt, valós e-mail-küldés és fizetős szolgáltatás nincs bekötve (lásd `ARCHITECTURE.md` 8. fejezet).

## 5. Követelménylista

| ID | Követelmény | Forrás |
|---|---|---|
| R-01 | Adminisztrátor kezeli a hozzáférést és szerepköröket; egy személynek több szerepköre lehet | [M] |
| R-02 | Belső munkatárs felvételét admin kezdeményezi; az első admin reprodukálhatóan létrehozható | [M] (folyamat: [T]) |
| R-03 | Ügyfélhez több objektum és kapcsolattartó; munkánként egyértelmű címzett | [M] |
| R-04 | Kereshető ügyfél- és objektumlista, szerkeszthető adatlap, munkatörténet | [M] |
| R-05 | Munkaterület irányítószámokkal; technikus több területen | [M] |
| R-06 | Technikus szaktudása, munkaideje, távolléte; szolgáltatás időigénye, kompetenciái, utazási puffere | [M] |
| R-07 | Munkalap időpont nélkül; több kiszállás előzményekkel | [M] |
| R-08 | Napi és heti naptár technikus- és területszűrővel | [M] |
| R-09 | Kézi kiosztás, átütemezés, lemondás, automatikus ajánlás | [M] |
| R-10 | Foglalási feltételek (illetékesség, összes kompetencia, munkaidő, távollét, foglalások, hossz, utazási puffer); kézi = automatikus szabály | [M] |
| R-11 | Determinisztikus választás több alkalmas technikusnál; indoklás, ha nincs időpont | [M] (szabály: [T]) |
| R-12 | Fiók nélküli, lejáró, visszavonható ügyféllink foglalásra/módosításra/lemondásra, minimális adatlátással | [M] |
| R-13 | Mentéskori újraellenőrzés; párhuzamos kéréseknél nincs dupla foglalás; sikertelen átütemezésnél az eredeti megmarad | [M] |
| R-14 | Mobil munkavégzés: kezdés, elvégzett munka, megjegyzés, befejezés, további kiszállás | [M] |
| R-15 | Letölthető PDF magyar ékezetekkel; ügyfélpéldányban nincs belső megjegyzés | [M] |
| R-16 | Foglalási értesítés, visszaigazolás, lezárási értesítő; helyi levélnézet | [M] |
| R-17 | Fontos állapotváltozások naplója: mikor, mi, ki | [M] |
| R-18 | Munkaszervező egy helyen látja az ütemezésre váró és kiosztott munkákat | [M] |
| R-19 | Technikus mobilon látja saját napi feladatait és a kitöltendő munkalapot | [M] |
| R-20 | Magyar felület, angol azonosítók, 24 órás idő, magyar dátum, Europe/Budapest | [M] |
| R-21 | Komponensek nem függnek Firebase-típusoktól; üzleti szabály elkülönítve; NestJS/PostgreSQL migrációs út dokumentálva | [M] |
| R-22 | Helyi futás emulátorral, szintetikus adatok, README, bemutató-forgatókönyv | [M] |
| R-23 | Hozzáférés-érvényesítés az adatrétegben (Security Rules) és szerveroldalon (Functions) | [M] |
| R-24 | Betöltési, üres, hibás, sikeres állapotok; látható fókusz; érthető hibaüzenetek; arculati színek | [M] |
| R-25 | Nincs működés nélküli gomb vagy látszatfunkció; a későbbi bővítések nem jelennek meg | [M] |
