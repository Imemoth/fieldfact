# FieldFact – Architektúra

> **Vercel + Supabase ág:** ez a leírás az eredeti, Firebase-alapú változatról szól. Az üzleti szabályok változatlanok, a technikai felépítést lásd: [VERCEL-SUPABASE.md](VERCEL-SUPABASE.md).

## 1. Áttekintés

```mermaid
flowchart LR
  subgraph Browser["Böngésző (Angular 21 SPA)"]
    UI[Feature komponensek<br/>signals, Reactive Forms] --> FAC[Feature szolgáltatások]
    FAC --> PORT[Portok: repository + API interfészek<br/>core/ports]
    PORT -.DI.-> ADP[Firebase adapterek<br/>data/firebase]
  end
  ADP -->|olvasás, törzsadat-írás| FS[(Cloud Firestore<br/>Security Rules)]
  ADP -->|callable| FN[Cloud Functions<br/>üzleti műveletek]
  ADP -->|e-mail+jelszó| AUTH[Firebase Auth]
  FN --> FS
  FN --> AUTH
  FN --> SH[shared/: foglalási szabályok,<br/>állapotgépek, validáció]
  FAC --> SH
  FN -->|mail kollekció| MAIL[(Levél-kimenet)]
  MAIL --> DEV[Helyi levélnézet<br/>/fejleszto/levelek]
```

Három kódegység, egy repóban:

| Mappa | Tartalom | Függ Firebase-től? |
|---|---|---|
| `shared/` | Tiszta TypeScript üzleti logika: típusok, állapotgépek, jogosultsági segédfüggvények, foglalási/kapacitás-algoritmus, időzóna-kezelés (Luxon), magyar formázás | **nem** |
| `functions/` | Firebase Cloud Functions (Node 22, v2 callable + egy HTTP fejlesztői végpont), Admin SDK, PDF (pdfmake), levél-kimenet | igen (adapter réteg) |
| `web/` | Angular 21 SPA: standalone komponensek, signals, Reactive Forms, SCSS + Bootstrap 5 | csak a `data/firebase` mappa |

Kiegészítők: `firestore.rules`, `firestore.indexes.json`, `firebase.json` (emulátorok), `scripts/` (seed, első admin), `tests/` (szabály- és integrációs tesztek az emulátoron), `e2e/` (Playwright böngészős próbák).

## 2. Rétegek a webalkalmazásban [M: R-21]

- **Komponensek** csak feature szolgáltatásokat és `shared/` típusokat látnak (`Date`, saját interfészek). Firebase-típus (Timestamp, DocumentSnapshot, Query) nem jut ki az adapterekből – ezt ESLint `no-restricted-imports` szabály kényszeríti a `data/firebase` mappán kívül.
- **Portok** (`core/ports`): `AuthPort`, `CatalogRepository` (szolgáltatás, kompetencia, terület), `CustomerRepository`, `WorkOrderRepository`, `VisitRepository`, `StaffRepository`, `OperationsApi` (szerveroldali műveletek), `PublicBookingApi`, `DevMailboxApi`. InjectionToken-ekkel kötve, az `app.config.ts` egy helyen választja a Firebase-implementációt.
- **Adapterek** (`data/firebase`): Firestore-lekérdezések → `Observable`/signal, Timestamp → `Date` konverzió, callable hívások, hibakód → magyar üzenet leképezés.
- **Állapot:** signals (`signal`, `computed`, `toSignal`); aszinkron adatfolyam RxJS-sel.

## 3. Hozzáférés-érvényesítés [M: R-23]

Két rétegben:

1. **Firestore Security Rules** – a szerepkörök az Auth custom claimben (`roles`) vannak, a `users/{uid}` dokumentum ennek tükre. Szabályok röviden:
   - Minden belső szabály feltétele az aktív státusz is (`users/{uid}.active == true`, `get()`-tel), így a letiltás azonnal hat a Rules-olvasásokra is.
   - `areas`, `skills`, `services`: olvasás bármely aktív belső felhasználó; írás `admin`.
   - `customers`, `sites`, `contacts`: olvasás és írás `dispatcher`, mezőszintű validációval.
   - `technicians/{uid}`: olvasás `admin`/`dispatcher` vagy saját; írás csak Functions.
   - `workOrders`: olvasás `dispatcher`, vagy technikus, ha `uid in accessTechnicianIds`; írás csak Functions.
   - `visits`: olvasás `dispatcher`, vagy `technicianId == uid`; írás csak Functions.
   - `users`: olvasás saját vagy `admin`/`dispatcher` (név-feloldáshoz); írás csak Functions.
   - `capacityDays`, `bookingLinks`, `mail`, `counters`: kliensről sem nem olvasható, sem nem írható.
   - `events`: olvasás `dispatcher`; írás csak Functions.
2. **Cloud Functions** – minden callable elején `requireRole(...)`, majd erőforrás-szintű ellenőrzés (pl. technikus csak a saját kiszállását indíthatja). Az ügyféllink-végpontok tokent kapnak, a hash alapján töltik be a linket, és **csak** a hozzá tartozó munkalapot érik el.

Letiltott felhasználó: az Auth fiók `disabled`, a refresh tokenek visszavonva, a claim törlődik; a Rules és a Functions minden híváskor ellenőrzi a `users.active` mezőt is.

## 4. Szerveroldali felelősségek (Cloud Functions)

| Callable | Szerepkör | Feladat |
|---|---|---|
| `inviteStaff`, `updateStaff`, `resendInvite` | admin | Auth fiók létrehozása / szerepkör-claim / tiltás, meghívó levél jelszóbeállító linkkel |
| `saveTechnicianProfile`, `addAbsence`, `removeAbsence` | admin, dispatcher | technikusi profil; távollét csak ütközés nélkül |
| `createWorkOrder`, `updateWorkOrder`, `cancelWorkOrder` | dispatcher | integritás-ellenőrzés, sorszám, pillanatkép, napló |
| `suggestSlots` | dispatcher | ajánlás + indoklás. A kézi kiosztás technikusonkénti alkalmassági indoklását a kliens a közös `shared/` `checkEligibility` függvénnyel számolja (ugyanaz a kód fut a szerveren is); a döntő ellenőrzés mentéskor a szerveren történik |
| `scheduleVisit`, `cancelVisit` | dispatcher | tranzakciós foglalás; ha a munkalapnak már van aktív kiszállása, ugyanez a hívás atomi átütemezés (a régi foglalás csak sikeres új foglalással együtt szabadul fel); lemondás; értesítő levél |
| `sendBookingLink`, `revokeBookingLinks` | dispatcher | token generálás, levél, visszavonás |
| `startVisit`, `completeVisit` | technician (saját) | munkavégzés, lezárás, PDF + levél |
| `getWorkOrderPdf` | dispatcher, érintett technikus | belső vagy ügyfélpéldány PDF (base64) |
| `publicLinkContext`, `publicLinkSlots`, `publicLinkBook` (foglalás vagy atomi átütemezés), `publicLinkCancel` | token | ügyféloldali foglalás |
| `devMailbox` (HTTP) | – | **csak emulátorban** (`FUNCTIONS_EMULATOR=true`) listázza a `mail` kollekciót |

## 5. Párhuzamos foglalások kezelése [M: R-13]

- Minden foglalás, átütemezés, lemondás **egy Firestore-tranzakcióban** fut a Functionsben.
- A tranzakció beolvassa az érintett technikus(ok) `technicians/{uid}` profilját (munkaidő, távollét) és az érintett nap `capacityDays/{uid}_{dátum}` dokumentumát, a `shared/` algoritmussal **újraellenőrzi** az időpontot, majd egyszerre írja a kiszállást, a kapacitás-dokumentumot, a munkalapot, a naplót és a levelet.
- Két egyidejű kérés ugyanarra a technikusra és napra ugyanazt a `capacityDays` dokumentumot olvassa és írja, ezért a Firestore tranzakciós ütközésfeloldása (zárolás / újrapróbálás) sorosítja őket. A második próbálkozás már látja az első foglalást, és `SLOT_TAKEN` hibával áll le – nincs dupla foglalás.
- Átütemezésnél a régi és az új nap kapacitás-dokumentuma ugyanabban a tranzakcióban változik; ha az új időpont érvénytelen, a tranzakció nem ír semmit, így az eredeti foglalás megmarad.
- Ügyféllinkes foglalásnál a tranzakció az összes alkalmas technikus aznapi kapacitását olvassa, és a determinisztikus választási szabállyal dönt.

## 6. Adatáramlás – foglalás linkről

1. Kapcsolattartó megnyitja `/foglalas/:token` → `publicLinkContext` (munka összefoglaló, aktuális foglalás, link állapota).
2. Napválasztás → `publicLinkSlots(token, dátumtartomány)` → szabad időpontok (technikusnév nélkül).
3. Megerősítés → `publicLinkBook(token, start)` → tranzakció; siker esetén visszaigazoló levél, ütközésnél `SLOT_TAKEN` → a felület új listát kér.

## 7. Időzóna és formázás [M: R-20]

Minden számítás Luxonnal, `Europe/Budapest` zónában; tárolás UTC-ben. A felület `hu-HU` lokalizációval, 24 órás formában jelenít meg (`yyyy. MM. dd.`, `HH:mm`). A napi kapacitás kulcsa helyi dátum, így a nyári időszámítás váltása nem csúsztat.

## 8. Csak helyi (tesztkörnyezeti) részek

| Rész | Helyben | Éles megfelelő (később, külön engedéllyel) |
|---|---|---|
| Firebase projekt | `demo-fieldfact` (demo- előtag: nincs felhőkapcsolat) | valós Firebase projekt (Blaze csomag a Functions miatt – fizetős) |
| E-mail | `mail` kollekció + `/fejleszto/levelek` nézet + `devMailbox` végpont (a nézet csak `environment.useEmulators` mellett kerül az útvonalak közé; a végpont emulátoron kívül 404) | „Trigger Email from Firestore” bővítmény vagy SMTP szolgáltató; a `mail` dokumentumszerkezet ehhez igazodik |
| Meghívó jelszólink | Auth emulator oobCode → saját `/jelszo-beallitas` oldal | ugyanaz, valós Auth-tal |
| Demóadatok | `npm run seed` (Admin SDK → emulátor) | – |
| Első admin | `npm run create-admin -- --email … --name …` (emulátoron seed nélkül is működik; kiírja a jelszóbeállító linket) | ugyanez a szkript éles hitelesítéssel |

## 9. Migrációs terv: NestJS REST API + PostgreSQL [M: R-21]

1. **Változatlan marad:** `shared/` (szabályok, típusok), a komponensek és feature szolgáltatások, a portinterfészek.
2. **Új backend:** NestJS modulok a callable-ök 1:1 megfelelőiként (`POST /work-orders`, `POST /visits/{id}/reschedule`, `GET /public/links/{token}/slots` …), ugyanazzal a `shared/` algoritmussal. Hitelesítés: JWT (pl. a Firebase Auth megtartható átmenetileg, ID token ellenőrzéssel).
3. **Adatbázis:** `DOMAIN.md` 5. fejezete szerinti táblák. A `capacityDays` helyett `visits` tábla, foglaláskor `SELECT … FROM technicians WHERE id = ANY($1) FOR UPDATE` sorzárral sorosítva, majd alkalmazásszintű ellenőrzés a `shared/` függvénnyel; kiegészítő biztonsági háló: `EXCLUDE` kényszer a tiszta munkaidő-intervallumokra (puffer nélkül).
4. **Kliens:** új `data/http` adapterek ugyanazokra a portokra; csere az `app.config.ts` providerjeiben. Valós idejű frissítés helyett polling vagy SSE.
5. **Adatátvitel:** Firestore export → átalakító szkript → PostgreSQL import; a hash-elt linkek és a napló átvihetők.
6. **Átállás:** párhuzamos futtatás olvasási összevetéssel, majd írási átkapcsolás; a Firestore Rules-t ezután csak olvasásra szűkítjük.
