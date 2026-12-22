# MiniCRM Munkalap → FieldFact szinkron

> **Vercel + Supabase ág:** ez a leírás az eredeti, Firebase-alapú változatról szól. Az üzleti szabályok változatlanok, a technikai felépítést lásd: [VERCEL-SUPABASE.md](VERCEL-SUPABASE.md).

Állapot: első kör, csak helyi emulátoron kipróbálva. Irány: **csak MiniCRM → FieldFact**. A visszaírás későbbi kör.

## 1. Hatókör (jóváhagyva)

- Modul: MiniCRM **Munkalap** (kategória `71`).
- Adatlap-státusz: `3615 Telepítőhöz rendelve`, a lejárt határidejűek is. A GPS-ág (`3616` és a `GPS:` státuszok) kimarad.
- Teendők: csak nyitott, terepi típusú teendő: Szerelés, Telepítés, Javítás, Garanciális javítás, Karbantartás,
  Ügyeletrekötés/kiegészítés, Liftes munkalap, 4G eszközcsere. Az adminisztratív típusok kimaradnak.
- Konstansok: `shared/src/minicrm.ts` (`MINICRM_SYNC_STATUS_IDS`, `MINICRM_FIELD_TODO_TYPES`).

## 2. Leképezés

| FieldFact | MiniCRM |
|---|---|
| Munkalap (`workOrders/minicrm_71_{adatlap}_{teendő}`) | adatlap + nyitott terepi teendő |
| Kiszállás (`visits`) | teendő `Deadline` + `Duration`, felelős `UserId` → párosított technikus |
| Ügyfél (`customers/minicrm_c_{ContactId}`) | cégnév; magánszemélynél „Magánszemély (MiniCRM ügyfél #…)” |
| Objektum (`sites/minicrm_s_…`) | Felszerelési cím (`IngatlanCime`), Belaz (`Tema7`) |
| Szolgáltatás (`services/minicrm_t_{kulcs}`, 14 rögzített típus) | „Munka típusa” (`MunkaTipusa`), ha üres: teendőtípus |
| Leírás | sorszám, teendőtípus, Belaz, központ típusa, berendezés, határnap, MiniCRM link |
| `external` mező | forrás, adatlap/teendő azonosító, felelős, határnap, link, tartalomhash |

Állapot: konkrét időpont + párosított telepítő → **Ütemezve**; 23:59-es határidő (csak határnap) vagy párosítatlan
felelős → **Ütemezésre vár**. Ha a teendő lezárul vagy az adatlap kikerül a státuszból, a még el nem kezdett munkalap
**Visszavonva** lesz (a kiszállás és a kapacitás felszabadul). Kivétel: ha „A munka állapota” **Befejezett** vagy **Árazás az irodában** és nincs nyitott terepi
teendő, a munka **Befejezve** lesz, a kiszállása megmarad az „Érkezés” / „Távozás” idejével, és nem kerül vissza a várólistára. Elkezdett vagy lezárt munkát a szinkron nem ír felül.

Munkatípusok: mindenből egy van (`MINICRM_SERVICES`), összevont típus nem jön létre. Ha a munkalapon több típus szerepel,
az idők összeadódnak, a pufferből a legnagyobb, a kompetenciákból mindegyik érvényes. Az időt, puffert és kompetenciát a
Rendszerbeállítások → Szolgáltatások oldalon kell megadni; a szinkron a hiányzó típust létrehozza, a meglévőt nem írja
felül, a módosítást a következő futás viszi át a munkákra. A MiniCRM-teendő `Duration` értéke csak konkrét időpontra
kitűzött teendőnél marad érvényben.

## 3. Adatvédelem (felhasználói döntés: személyes adat nem kerül át)

Nem kerül át: a teendő szabad szöveges megjegyzése (értesítendők, telefonszámok), a kapcsolattartó, e-mail, telefon,
magánszemély ügyfél neve, a MiniCRM adatlap neve. Átkerül: a munkavégzés címe, cégnév, technikai adatok, a technikus
(belső munkatárs). Szinkronizált munkalaphoz **ügyfélnek levél nem megy** (foglalási link, visszaigazolás, lezárási PDF).
A részletek a „Megnyitás a MiniCRM-ben” gombbal érhetők el.

## 4. Telepítő-párosítás

- A technikus profiljában `minicrmUserId` (MiniCRM felhasználó-azonosító). Beállítás: **MiniCRM szinkron** oldal
  (admin), vagy tömegesen: `npm run minicrm:pairing -- <lista.csv> [--apply]` (e-mail, majd ékezetfüggetlen név alapján).
- A javaslatlista (MiniCRM „Karbantartás, Telepítésszervezés” csoport aktív felhasználói) a projektfájlok közt van,
  személyes adatot tartalmaz, ezért **nem kerül a repóba**.
- Egy MiniCRM felhasználó csak egy technikushoz párosítható.

## 5. Duplikációszűrés

Determinisztikus azonosító (`minicrm_71_{adatlap}_{teendő}`): ugyanaz a teendő mindig ugyanazt a munkalapot frissíti.
Tartalomhash: ha semmi nem változott, nincs írás. A szabad szöveges megjegyzés változása nem okoz frissítést.

## 6. Szinkron módjai

- **Ütemezett:** `POST /api/cron/minicrm-sync`, 10 percenként (Supabase `pg_cron`), csak `MINICRM_SYNC_ENABLED=true` esetén. Egyszerre egy teljes
  futás (`syncState/minicrm` bérlet).
  Sorrend: a listából kikerültek és az új adatlapok, az előző futás óta módosultak (`UpdatedSince`), majd a legrégebben
  ellenőrzöttek. Egy futás 4 perces keretébe kb. 40–60 adatlap fér, a többi a következő futásokra marad.
- **Kézi:** `runMinicrmSync` (admin, munkaszervező) – teljes, vagy egy adatlap (`projectId`).
- **Webhook:** `minicrmWebhook` (POST). Formátum a MiniCRM / a meglévő Make.com „MiniCRM munkalap” forgatókönyv
  szerint: `{ "Id": "…", "Type": "Project", "Data": { "Id", "CategoryId", "StatusId", … } }`. Hitelesítés:
  `?token=` vagy `X-FieldFact-Token` fejléc. Más modul eseménye figyelmen kívül marad.
- Futásnapló: `syncRuns` (új / frissült / visszavonva / változatlan / zárolt, figyelmeztetések, hibák).
- A MiniCRM-be a kliens semmit nem ír (csak GET kérések, `functions/src/lib/minicrmClient.ts`).

## 7. Konfiguráció

| Változó | Jelentés |
|---|---|
| `MINICRM_BASE_URL` | pl. `https://r3.minicrm.hu` |
| `MINICRM_SYSTEM_ID` | MiniCRM rendszerazonosító |
| `MINICRM_API_KEY` | API-kulcs (élesben Secret Managerben) |
| `MINICRM_WEBHOOK_TOKEN` | webhook titok |
| `MINICRM_SYNC_ENABLED` | `true` = ütemezett futás be |

Helyben a `functions/.env.demo-fieldfact` a hamis MiniCRM szerverre mutat (`npm run minicrm:fake`, port 9988).

## 8. Tesztek

- Egység: `shared/test/minicrm.test.ts` (leképezés, személyesadat-szűrés, hash, döntések, párosítás).
- Integráció: `tests/minicrm-sync.test.ts` (hamis MiniCRM szerverrel: párosítás, első futás, ismételt futás duplikáció
  nélkül, időpontváltozás, lezárás, újranyitás, státuszváltás, webhook tokennel, levél nem megy ki).
- E2E: `e2e/minicrm.spec.ts` (felület: párosítás, „Szinkron most”, MiniCRM-jelölésű munkalap).

## 9. Élesítés előtt (külön engedéllyel)

1. `MINICRM_SYSTEM_ID` és `MINICRM_API_KEY` a Vercel környezeti változói közé ([VERCEL-SUPABASE.md](VERCEL-SUPABASE.md) 5. fejezet).
2. Párosítás betöltése a javaslatlistából, ellenőrzés.
3. Egy kézi teljes futás, a napló átnézése; utána `MINICRM_SYNC_ENABLED=true`.
4. Opcionális: a meglévő Make.com forgatókönyvbe egy HTTP modul, amely a webhookot hívja (a forgatókönyv módosítása
   az éles MiniCRM-folyamatot érinti, ezért külön döntés).

Ismert korlátok: a FieldFact-ben kézzel átütemezett szinkronizált munkát a következő MiniCRM-változás felülírja
(a MiniCRM az irányadó). Az egyedi adatlap-lekérés a státuszt szövegként adja vissza, ezért a státuszt a listából
vagy a webhookból vesszük.
