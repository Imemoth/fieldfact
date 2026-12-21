# FieldFact – Folyamatok, állapotok, jogosultságok és foglalási szabályok

> **Vercel + Supabase ág:** ez a leírás az eredeti, Firebase-alapú változatról szól. Az üzleti szabályok változatlanok, a technikai felépítést lásd: [VERCEL-SUPABASE.md](VERCEL-SUPABASE.md).

[M] = megrendelői követelmény, [T] = saját tervezési döntés. Minden [T] döntés indoklása a `DECISIONS.md`-ben.

## 1. Fő folyamat – a pécsi bemutató története

| # | Szereplő | Művelet (felület) | Jogosultság | Érintett adat | Ellenőrizhető eredmény |
|---|---|---|---|---|---|
| 1 | Munkaszervező | *Munkalapok → Új munkalap*: ügyfél, objektum (Pécs, 7621), szolgáltatás (Éves karbantartás), címzett kapcsolattartó, leírás | `dispatcher` | `workOrders` (status=`unscheduled`), `events` | A munkalap megjelenik az „Ütemezésre vár” listában, sorszámmal (pl. `FF-2026-0001`) |
| 2 | Munkaszervező | Munkalap adatlap → *Foglalási link küldése* | `dispatcher` | `bookingLinks` (tokenhash, lejárat), `mail`, `events` | A helyi levélnézetben megjelenik a kapcsolattartónak szóló levél a linkkel |
| 3 | Kapcsolattartó | Linken (fiók nélkül) napot és szabad időpontot választ, megerősít | érvényes token | `visits` (status=`scheduled`), `capacityDays`, `workOrders` (status=`scheduled`), `mail` (visszaigazolás), `events` | Visszaigazoló levél; a foglalás a linken látszik |
| 4 | Munkaszervező | *Naptár* (napi/heti, szűrők) | `dispatcher` | olvasás: `visits` | A kiszállás a kijelölt technikus sávjában látszik |
| 4b | Technikus | *Feladataim* (mobil) megnyitása | `technician` | olvasás: `visits` (`technicianId == uid`) | A kiszállás a technikus mai/következő feladatai között látszik |
| 5 | Technikus | *Feladataim* (mobil) → kiszállás → *Munka megkezdése* | `technician`, saját kiszállás | `visits` (status=`in_progress`), `workOrders` (status=`in_progress`), `events` | Kezdés időpontja rögzítve |
| 6 | Technikus | Elvégzett munka, ügyfélnek szóló megjegyzés, belső megjegyzés, eredmény → *Befejezés és lezárás* | `technician`, saját kiszállás | `visits` (status=`completed`), `workOrders` (status=`completed`), `mail` + PDF melléklet, `events` | Munkalap lezárva; a kapcsolattartó PDF-et kap belső megjegyzés nélkül |
| 7 | Kapcsolattartó | Levélnézetben megnyitja a lezárási levelet és a PDF-et | – | `mail` | PDF megnyílik, ékezetek helyesek |
| 8 | Munkaszervező | *Objektumok → Pécs objektum → Előzmények* | `dispatcher` | olvasás: `workOrders`, `visits`, `events` | A kiszállás, az eredmény és az eseménynapló visszakereshető, újratöltés után is |

Alternatív ág a 2–3. lépés helyett: a munkaszervező *Időpontajánlás* vagy *Kézi kiosztás* alapján maga foglal (ugyanazok a szabályok, ugyanaz a szerveroldali művelet); a kapcsolattartó ekkor foglalási értesítést kap.

## 2. Állapotgépek

### 2.1 Munkalap (`WorkOrder.status`)

```mermaid
stateDiagram-v2
  [*] --> unscheduled: létrehozás
  unscheduled --> scheduled: kiszállás foglalása (szervező / link)
  scheduled --> unscheduled: kiszállás lemondása
  scheduled --> scheduled: átütemezés
  scheduled --> in_progress: technikus megkezdi
  in_progress --> completed: befejezés, eredmény = kész
  in_progress --> unscheduled: befejezés, eredmény = további kiszállás szükséges
  unscheduled --> cancelled: szervező visszavonja
  completed --> [*]
  cancelled --> [*]
```

| Állapot | Magyar felirat | Megengedett műveletek |
|---|---|---|
| `unscheduled` | Ütemezésre vár | foglalás, link küldése/visszavonása, szerkesztés, visszavonás |
| `scheduled` | Ütemezve | átütemezés, lemondás, link küldése/visszavonása, megkezdés (technikus) |
| `in_progress` | Folyamatban | befejezés (technikus) |
| `completed` | Lezárva | PDF letöltés, előzmény |
| `cancelled` | Visszavonva | előzmény |

[T] Egy munkalapnak egyszerre legfeljebb **egy aktív** (`scheduled` vagy `in_progress`) kiszállása lehet (`WorkOrder.activeVisitId`). A korábbi kiszállások megmaradnak (előzmény).

### 2.2 Kiszállás (`Visit.status`)

```mermaid
stateDiagram-v2
  [*] --> scheduled: foglalás
  scheduled --> scheduled: átütemezés (új idő és/vagy technikus, ugyanaz a kiszállás)
  scheduled --> cancelled: lemondás (szervező / link)
  scheduled --> in_progress: megkezdés
  in_progress --> completed: befejezés (outcome: done | followup_required)
```

### 2.3 Foglalási link (`BookingLink`)

| Állapot | Feltétel | Mit enged |
|---|---|---|
| aktív | `revokedAt == null` és `expiresAt > most` és munkalap `unscheduled`/`scheduled` | foglalás, módosítás, lemondás |
| lejárt | `expiresAt ≤ most` | semmit (érthető üzenet) |
| visszavont | `revokedAt != null` (kézi visszavonás vagy új link kiküldése) | semmit |
| lezárt munka | munkalap `in_progress`/`completed`/`cancelled` | csak állapotüzenet, művelet nem |

[T] Lejárat: kiküldéstől **7 nap**; sikeres foglaláskor a link lejárata a foglalt kezdési időpontig **meghosszabbodik** (így a később esedékes foglalás is módosítható/lemondható a linken). Új link kiküldése az előző aktív linket visszavonja. A munkaszervező által foglalt időpontról szóló értesítő is tartalmaz kezelő linket (új link). A munka megkezdésekor (`startVisit`) és a munkalap visszavonásakor a link visszavonódik. A token 32 bájt véletlen érték (base64url); az adatbázisban csak SHA-256 hash-e tárolódik.

**Módosítás linkről [T]:** ha a munkalapnak van aktív kiszállása, a `publicLinkBook` **egyetlen tranzakcióban** átütemezi (a saját foglalását kizárva ellenőriz); hiba esetén az eredeti foglalás változatlan. Ugyanarra az időpontra ismételt kérés idempotens sikert ad (időtúllépés utáni újrapróbálás).

## 3. Kivételek és hibakezelés

| Eset | Viselkedés | Ellenőrzés |
|---|---|---|
| Ütközés mentéskor (közben foglalták) | A szerver tranzakcióban újraellenőriz; `SLOT_TAKEN` hiba, semmi nem változik. Az ügyfél üzenetet kap és frissített szabad listát lát. | integrációs teszt A-05 |
| Sikertelen átütemezés | Az eredeti kiszállás (idő, technikus, kapacitás) változatlan marad. | integrációs teszt A-06 |
| Lemondás | Kiszállás `cancelled`, kapacitás felszabadul, munkalap `unscheduled`, esemény + értesítő levél. | integrációs teszt A-06 |
| Lejárt / visszavont link | Az olvasó végpont `LINK_EXPIRED` / `LINK_REVOKED` állapotot ad, a műveleti végpontok elutasítanak. | integrációs teszt A-07 |
| Ügyfél módosítása túl későn | [T] Ügyfél a kezdés előtt **24 órán** belül nem módosíthat/mondhat le (`TOO_LATE`); a felület telefonos egyeztetést javasol. | egységteszt |
| Nincs alkalmas technikus / időpont | Ajánlás üres + indoklás (okok technikusonként). | egységteszt, E2E |
| Technikus nem illetékes / hiányzó kompetencia kézi kiosztásnál | Elutasítás okkóddal és magyar szöveggel; a technikus a választóban „nem választható” jelöléssel, indokkal jelenik meg. | A-03 |
| Távollét rögzítése meglévő foglalásra | [T] Elutasítva, az ütköző kiszállások felsorolásával (előbb át kell ütemezni). | egységteszt |
| Technikus megkezdené más kiszállását | `PERMISSION_DENIED`. | A-02 |
| Ismételt beküldés (pl. időtúllépés után) | Ugyanarra a munkalapra és kezdésre már létező aktív foglalás esetén a szerver sikert ad, nem hibát. | integrációs teszt |
| Folyamatban lévő munka | `in_progress` állapotból csak befejezéssel lehet kilépni (*Kész* vagy *További kiszállás szükséges*). | egységteszt |
| Hálózati / szerverhiba | Felületen hibaállapot, újrapróbálás gomb; a művelet szerveroldalon atomi. | Angular egységteszt (`errors.spec.ts`: elérhetetlen szerver → érthető üzenet); a felületi hibaállapot E2E-ben nem automatizált |

## 4. Jogosultsági mátrix

Szerepkörök: `admin`, `dispatcher`, `technician` (egy felhasználónak több is lehet; a jogok uniója érvényes). Ügyfél: tokenes link, fiók nélkül.
Érvényesítés: Firestore Security Rules (olvasás, törzsadat-írás) **és** Cloud Functions (minden üzleti állapotváltás). [M]

| Művelet | admin | dispatcher | technician | ügyfél-link |
|---|---|---|---|---|
| Munkatárs meghívása, szerepkör, tiltás | ✓ | – | – | – |
| Szolgáltatás, kompetencia, terület kezelése | ✓ | olvas | olvas | – |
| Technikusi profil (területek, kompetencia, munkaidő) | ✓ | ✓ | saját: olvas | – |
| Távollét rögzítése | ✓ | ✓ | – | – |
| Ügyfél, objektum, kapcsolattartó CRUD | – (admin+dispatcher szerepkörrel ✓) | ✓ | – | – |
| Munkalap létrehozása, szerkesztése, visszavonása | – | ✓ | – | – |
| Időpontajánlás, kézi kiosztás, átütemezés, lemondás | – | ✓ | – | – |
| Foglalási link küldése / visszavonása | – | ✓ | – | – |
| Naptár, ütemezésre váró lista | – | ✓ | – | – |
| Saját kiszállások listája, adatlap | – | – | ✓ (csak `technicianId == uid`) | – |
| Kiszállás megkezdése, befejezése | – | – | ✓ (csak saját) | – |
| Munkalap PDF (belső példány) | – | ✓ | ✓ (csak ha ő az aktív technikus, vagy ténylegesen megkezdett rajta kiszállást) | – |
| Munkalap PDF (ügyfélpéldány) | – | ✓ | ✓ (u.a.) | e-mail mellékletként |
| Szabad időpontok, foglalás, módosítás, lemondás | – | – | – | ✓ csak a linkhez tartozó munkalapra |
| Eseménynapló olvasása | – | ✓ | – | – |
| Helyi levélnézet | csak emulátorban, bárki (fejlesztői eszköz) | | | |

Ügyfél a linken csak ezt látja: szolgáltatás neve és várható időtartama, objektum neve és címe, kapcsolattartó neve, aktuális foglalás ideje, szabad időpontok (technikus neve **nélkül**). [T]

## 5. Foglalási szabályok [M] + pontosítások [T]

Jelölés: munkalap `W` → objektum irányítószáma `P`; szolgáltatás `S` → időtartam `d` perc, utazási puffer `b` perc, szükséges kompetenciák `K`.

**Alkalmas technikus `T` (illetékesség + kompetencia):**
1. `T` aktív felhasználó és van `technician` szerepköre;
2. `P` szerepel `T` legalább egy területének irányítószámai között;
3. `K ⊆ T.skills` (az **összes** szükséges kompetencia megvan).

**Érvényes időpont `s` (kezdés) a `T` technikusra:**
4. `s` jövőbeli; ügyfél-linknél legkorábban a **következő naptári nap** (Europe/Budapest), legfeljebb **21 nap** előre [T];
5. a teljes ablak `[s − b, s + d + b]` egyetlen munkaidő-intervallumon belül van az adott napon (az utazás munkaidő) [T];
6. az ablak nem metsz távollétet;
7. minden meglévő aktív foglalás `E` esetén (átütemezésnél a saját kiszállás kivételével) a két munka között legalább `max(b, E.b)` perc szabad idő van:
   `s + d + max(b, E.b) ≤ E.start` **vagy** `E.end + max(b, E.b) ≤ s`;
8. a kezdési időpontok rácsa **30 perc** (helyi idő szerint egész és fél óra) [T].

**Ellenőrző példa (A-04):** munkaidő 08:00–16:00, foglalás 09:00–10:00 és 12:00–13:00, mindkettő 30 perc pufferrel. Új munka `b = 30`:
- `d = 60`: `s = 10:30` → `10:30+60+30 = 12:00 ≤ 12:00` ✓ és `10:00+30 ≤ 10:30` ✓ → **belefér**.
- `d = 90`: `s ≥ 10:30` és `s ≤ 10:00` → **nem fér bele** a 10–12 közötti résbe.

**Több alkalmas technikus – determinisztikus választás [T]:**
1. az adott napon a legkevesebb lefoglalt munkaperc (terheléskiegyenlítés);
2. egyezés esetén a megjelenítési név magyar ábécérend szerint;
3. végül a felhasználói azonosító szerint.

**Ajánlás:** időrendi lista; minden időpontnál a fenti szabály szerint választott technikus. Az ügyfél nem választ technikust, csak időpontot; a technikus a mentéskor a tranzakcióban, ugyanezzel a szabállyal dől el.

**Indoklás, ha nincs időpont:** okok összesítve – nincs illetékes technikus az irányítószámra; hiányzó kompetenciák technikusonként; alkalmas technikus van, de a vizsgált időszakban nincs elég hosszú (`d + 2b` perces) szabad ablak (munkaidő hiánya / távollét / foglaltság napokra bontva).

**Ugyanaz a szabály mindenhol [M]:** a kézi kiosztás, az ajánlás és az ügyféllink ugyanazt a `shared/` modulbeli függvényt hívja, és a mentést mindig a szerveroldali tranzakció végzi újraellenőrzéssel.

## 6. Értesítések (R-16)

| Esemény | `mail.kind` | Címzett | Tartalom |
|---|---|---|---|
| Foglalási link kiküldése | `booking_link` | munkalap kapcsolattartója | munka összefoglaló, link, lejárat |
| Foglalás (linkről vagy szervezőtől) | `booking_confirmation` | kapcsolattartó | időpont, cím, kezelő link |
| Átütemezés | `booking_rescheduled` | kapcsolattartó | régi és új időpont, kezelő link |
| Lemondás | `booking_cancelled` | kapcsolattartó | lemondott időpont |
| Lezárás (kész) | `work_order_completed` | kapcsolattartó | összefoglaló + PDF melléklet (ügyfélpéldány) |
| Munkatárs meghívása | `staff_invite` | meghívott munkatárs | jelszóbeállító link |

A PDF base64-ként a levél dokumentumában van; a Firestore 1 MiB-os dokumentumkorlátja miatt a PDF fotók nélkül, szöveges (néhány tíz kB). Fotós változatnál Cloud Storage kell.

## 7. Naplózott események (R-17)

`WORK_ORDER_CREATED`, `WORK_ORDER_UPDATED`, `WORK_ORDER_CANCELLED`, `BOOKING_LINK_SENT`, `BOOKING_LINKS_REVOKED`, `VISIT_SCHEDULED`, `VISIT_RESCHEDULED`, `VISIT_CANCELLED`, `VISIT_STARTED`, `VISIT_COMPLETED`, `FOLLOWUP_REQUIRED`, `WORK_ORDER_COMPLETED`, `DOCUMENT_SENT`, `STAFF_INVITED`, `STAFF_UPDATED` (szerepkör / tiltás), `ABSENCE_ADDED`, `ABSENCE_REMOVED`. Minden esemény: időpont, típus, végrehajtó (felhasználó neve és uid, „Ügyfél (link)” vagy „Rendszer”), magyar leírás.
