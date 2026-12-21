# FieldFact – Adatmodell (saját tervezés) [T]

> **Vercel + Supabase ág:** ez a leírás az eredeti, Firebase-alapú változatról szól. Az üzleti szabályok változatlanok, a technikai felépítést lásd: [VERCEL-SUPABASE.md](VERCEL-SUPABASE.md).

A megbízás üzleti fogalmakat ad, a modell saját tervezés. Elv: **normalizált törzsadatok**, a gyakori olvasásokhoz **denormalizált pillanatképek** (pl. a kiszállás tartalmazza a cím és a kapcsolattartó adatait, hogy a technikusnak ne kelljen ügyféladatot olvasnia), és **szerveroldali, tranzakciós írás** minden üzleti állapotváltásnál.

Minden időpont UTC `Timestamp`-ként tárolódik; a napi kapacitás kulcsa a Europe/Budapest szerinti helyi dátum (`yyyy-MM-dd`). A munkaidő helyi „HH:mm” értékekkel tárolódik.

## 1. ER-diagram

```mermaid
erDiagram
  USER ||--o| TECHNICIAN_PROFILE : "ha technikus"
  TECHNICIAN_PROFILE }o--o{ AREA : "dolgozik"
  TECHNICIAN_PROFILE }o--o{ SKILL : "rendelkezik"
  SERVICE }o--o{ SKILL : "igényel"
  CUSTOMER ||--o{ SITE : "objektumai"
  CUSTOMER ||--o{ CONTACT : "kapcsolattartói"
  SITE ||--o{ WORK_ORDER : "helyszín"
  SERVICE ||--o{ WORK_ORDER : "feladat"
  CONTACT ||--o{ WORK_ORDER : "címzett"
  WORK_ORDER ||--o{ VISIT : "kiszállások"
  TECHNICIAN_PROFILE ||--o{ VISIT : "végzi"
  WORK_ORDER ||--o{ BOOKING_LINK : "ügyféllinkek"
  WORK_ORDER ||--o{ EVENT : "napló"
  TECHNICIAN_PROFILE ||--o{ CAPACITY_DAY : "napi foglaltság"
  CAPACITY_DAY ||--o{ VISIT : "hivatkozik"
  WORK_ORDER ||--o{ MAIL : "értesítések"
```

## 2. Entitások és Firestore-tárolás

| Entitás | Kollekció / dokumentum-azonosító | Fő mezők | Ki írja |
|---|---|---|---|
| Felhasználó | `users/{uid}` (uid = Auth uid) | `displayName`, `email`, `roles: ('admin'\|'dispatcher'\|'technician')[]`, `active`, `createdAt` | Functions (admin műveletek, seed) |
| Technikusi profil | `technicians/{uid}` | `displayName`, `active`, `areaIds[]`, `skillIds[]`, `workingHours: {1..7: {start,end}[]}` (ISO hét napja), `absences: {id,start,end,reason}[]` | Functions (`saveTechnicianProfile`, `addAbsence`, `removeAbsence`) |
| Terület | `areas/{id}` | `name`, `postalCodes: string[]` (4 jegyű) | kliens (admin) – Rules |
| Kompetencia | `skills/{id}` | `name` | kliens (admin) – Rules |
| Szolgáltatás | `services/{id}` | `name`, `durationMinutes`, `travelBufferMinutes`, `requiredSkillIds[]`, `active` | kliens (admin) – Rules |
| Ügyfél | `customers/{id}` | `name`, `taxNumber?`, `notes?`, `searchText` | kliens (dispatcher) – Rules |
| Objektum | `sites/{id}` | `customerId`, `customerName`, `name`, `postalCode`, `city`, `street`, `accessNotes?`, `searchText` | kliens (dispatcher) – Rules |
| Kapcsolattartó | `contacts/{id}` | `customerId`, `name`, `email`, `phone?`, `role?` | kliens (dispatcher) – Rules |
| Munkalap | `workOrders/{id}` | `number`, `status`, `customerId`, `siteId`, `serviceId`, `contactId`, `description`, `snapshot{customerName, siteName, siteAddress, postalCode, serviceName, durationMinutes, travelBufferMinutes, requiredSkillIds, contactName, contactEmail, contactPhone}`, `activeVisitId?`, `activeVisitStart?`, `activeTechnicianId?`, `accessTechnicianIds[]` (aktív technikus + aki ténylegesen megkezdett rajta kiszállást; átütemezéskor az elvett technikus kikerül), `visitCount`, `createdAt`, `createdBy`, `completedAt?` | Functions |
| Kiszállás | `visits/{id}` | `workOrderId`, `workOrderNumber`, `technicianId`, `technicianName`, `start`, `end`, `travelBufferMinutes`, `localDate`, `status`, `outcome?`, `startedAt?`, `finishedAt?`, `workDone?`, `customerNote?`, `internalNote?`, `siteId`, `customerId`, `snapshot{…a munkalapéból + description, accessNotes}`, `previousVisits{date, technicianName, workDone, customerNote}[]` (korábbi lezárt kiszállások összefoglalója a technikusnak), `postalCode` (területszűrő kliensoldalon, a területek irányítószámai alapján) | Functions |
| Napi kapacitás | `capacityDays/{technicianId}_{yyyy-MM-dd}` | `technicianId`, `localDate`, `bookings: {visitId, start, end, bufferMinutes}[]`, `bookedMinutes`, `version` | Functions (kizárólag tranzakcióban) |
| Foglalási link | `bookingLinks/{sha256(token)}` | `workOrderId`, `contactEmail`, `createdAt`, `expiresAt`, `revokedAt?`, `createdBy` | Functions |
| Esemény | `events/{id}` | `workOrderId?`, `siteId?`, `customerId?`, `visitId?`, `type`, `at`, `actor{type:'user'\|'customer'\|'system', uid?, name}`, `message`, `data?` | Functions |
| Levél | `mail/{id}` | `to`, `subject`, `text`, `html`, `attachments?{filename, contentType, contentBase64}[]`, `workOrderId?`, `createdAt`, `kind` | Functions |
| Számláló | `counters/workOrders` | `year`, `next` | Functions (tranzakció) |

## 3. Relációk és integritási feltételek

1. `sites.customerId`, `contacts.customerId` → létező ügyfél. Munkalap létrehozásakor a szerver ellenőrzi: az objektum és a kapcsolattartó **ugyanahhoz az ügyfélhez** tartozik, a szolgáltatás aktív.
2. Munkalapnak legfeljebb egy aktív kiszállása lehet (`activeVisitId`); új foglalás csak `unscheduled` állapotban.
3. Kiszállás `start < end`, `end − start = durationMinutes`; a teljes ablak (pufferekkel) egy helyi napon belül, munkaidőben van.
4. **Kapacitás-invariáns:** egy technikus minden nem lemondott (`scheduled`/`in_progress`/`completed`) kiszállása pontosan egyszer szerepel a hozzá tartozó `capacityDays` dokumentumban, és bármely két bejegyzés között legalább `max(b1, b2)` perc szabad idő van. Ezt csak a Functions tranzakciói írják; a kliens számára a kollekció írhatatlan.
5. Távollét csak akkor rögzíthető, ha nem fed le aktív kiszállást. Az `addAbsence` tranzakció beolvassa a technikusi profilt **és** a távollét által érintett minden nap `capacityDays` dokumentumát (legfeljebb 62 nap), ezeken ellenőriz, és a profilt írja. A foglalási tranzakció ugyanezt a profilt olvassa, így a két művelet ütközik és sorosodik.
6. Állapotátmenetek csak a `WORKFLOWS.md` 2. fejezete szerint (szerveroldali ellenőrzés + egységteszt a `shared/` modulban).
7. A foglalási link tokenje a `bookingLinks` kollekcióban nem tárolódik, csak a hash-e; a link mindig egyetlen munkalapra szól. Megjegyzés: a kiküldött levél törzse szükségszerűen tartalmazza a linket; a `mail` kollekció kliensről nem olvasható, a `devMailbox` végpont csak emulátorban működik, élesben a levelek kiküldés után törlendők (bővítmény TTL / ütemezett törlés).
8. Az események (napló) és a levelek csak hozzáfűzhetők; kliensről nem írhatók.
9. Munkalap-sorszám: `FF-{év}-{4 jegy}`, a `counters/workOrders` dokumentumon tranzakcióval, hézagmentesen.

## 4. Szükséges összetett indexek (`firestore.indexes.json`)

| Kollekció | Mezők | Használat |
|---|---|---|
| `visits` | `technicianId ASC, start ASC` | technikus saját feladatai, naptár technikusszűrővel |
| `visits` | `status ASC, start ASC` | naptár (aktív kiszállások időszakra) |
| `visits` | `workOrderId ASC, start ASC` | munkalap kiszállásai |
| `visits` | `siteId ASC, start DESC` | objektum kiszállás-előzményei |
| `workOrders` | `status ASC, createdAt DESC` | ütemezésre váró lista |
| `workOrders` | `siteId ASC, createdAt DESC` | objektum előzmények |
| `workOrders` | `customerId ASC, createdAt DESC` | ügyfél munkatörténet |
| `events` | `workOrderId ASC, at ASC` | munkalap napló |
| `events` | `siteId ASC, at DESC` | objektum napló |
| `sites` | `customerId ASC, name ASC` | ügyfél objektumai |
| `contacts` | `customerId ASC, name ASC` | ügyfél kapcsolattartói |

[T] Naptár területszűrő: kliensoldalon, a kiszállás `postalCode` mezője és a terület irányítószám-listája alapján (kis adatmennyiség, napi/heti ablak).

[T] Keresés: a kis adatmennyiség miatt az ügyfél- és objektumlista a teljes (rendezett) kollekciót tölti be, és a kliensen szűr ékezetfüggetlen `searchText` alapján. Nagyobb adatmennyiségnél külön keresőindex (pl. PostgreSQL `tsvector`) – lásd migrációs terv.

## 5. Firestore → PostgreSQL leképezés (migrációs előkészítés)

| Firestore | PostgreSQL tábla | Megjegyzés |
|---|---|---|
| `users` + custom claims | `users`, `user_roles` | szerepkör tábla |
| `technicians.areaIds/skillIds` | `technician_areas`, `technician_skills` | kapcsolótáblák |
| `technicians.workingHours` | `working_hours(technician_id, weekday, start, end)` | |
| `technicians.absences` | `absences` | |
| `areas.postalCodes` | `area_postal_codes` | |
| `services.requiredSkillIds` | `service_skills` | |
| `capacityDays` | nem kell | helyette `visits` tábla; sorosítás `SELECT … FOR UPDATE` a technikus soron, a pufferes szabályt a `shared/` függvény ellenőrzi; biztonsági háló: `EXCLUDE USING gist (technician_id WITH =, tstzrange(start, end) WITH &&)` a puffer **nélküli** munkaintervallumokra |
| `bookingLinks`, `events`, `mail` | azonos nevű táblák | `mail` helyett valós SMTP/üzenetsor |
