# FieldFact Vercelen és Supabase-en

Ez az ág (`feat/vercel-supabase`) a FieldFact önálló, Firebase nélküli változata. A Netlify + Firebase változat a `feat/netlify-hosting` ágon él tovább, a kettőnek nincs közös futó eleme.

## 1. Felépítés

```mermaid
flowchart LR
  B[Böngésző<br/>Angular] -->|belépés, olvasás, törzsadat-írás| S[(Supabase<br/>Auth + Postgres + Realtime)]
  B -->|POST /api/művelet| V[Vercel-függvény<br/>server/]
  V -->|fieldfact_app szerepkör| S
  V -->|egyszeri igazolás| E[Edge Function: account]
  E -->|belépési fiókok| S
  M[Make / MiniCRM webhook] --> V
  V -->|csak olvasás| C[MiniCRM API]
  V --> O[openrouteservice]
```

| Rész | Hol van a kódban | Szerepe |
|---|---|---|
| Felület | `web/` | statikus Angular-alkalmazás; a Supabase-kliens csak a `web/src/app/data/supabase` adapterben |
| Műveletek | `server/` | minden üzleti írás, foglalás, PDF, MiniCRM-szinkron; egyetlen Vercel-függvény Dublinban, az adatbázis mellett |
| Adatbázis | `supabase/migrations` | táblák, megszorítások, jogosultságok (RLS), élő frissítés |
| Fiókkezelő | `supabase/functions/account` | belépési fiók létrehozása, jelszó, tiltás |
| Közös logika | `shared/` | ütemezési szabályok, állapotok, leképezések |

## 2. Hozzáférés

- **Belépés nélkül** egyetlen tábla sem olvasható.
- **A böngésző** a belépett munkatárs nevében olvas; hogy mely sorokat látja, azt az adatbázis dönti el (RLS). A szerepkör a `users` tábla sorából jön, nem a belépési tokenből, ezért a szerepkör elvétele és a letiltás azonnal hat.
- **A Vercel-függvény** saját, korlátozott szerepkörrel (`fieldfact_app`) csatlakozik: a FieldFact tábláin kívül mást nem ér el. A Supabase mindenható kulcsát nem ismeri.
- **Regisztrálni nem lehet.** Fiók csak az admintól kapott jelszóbeállító linkkel jön létre. A link 7 napig él, egyszer használható, új link kérésekor a régi érvénytelen.
- **Levelet a rendszer nem küld**; a jelszóbeállító linket az admin a Munkatársak oldalon kapja meg, és ő juttatja el.

## 3. Foglalási ütközések

Minden foglalás egy adatbázis-tranzakció, amely előbb zárolja az érintett technikusok sorát, majd a friss kiszállások alapján újra ellenőrzi az időpontot. Két egyidejű foglalás így egymás után fut le, és a második már látja az elsőt. Külön kapacitástábla nincs: a foglaltság mindig a kiszállásokból számolódik.

## 4. Helyi futtatás

Kell hozzá Node.js 22 és Docker.

```bash
npm run install:all
npm run db:start      # helyi Supabase (első indításkor letölti a képeket)
npm run demo          # build + demóadat + http://localhost:5000
```

| Parancs | Mit futtat |
|---|---|
| `npm run lint` | ESLint és TypeScript-ellenőrzés |
| `npm run test:unit` | közös logika és felület egységtesztjei |
| `npm run test:integration` | jogosultságok, foglalás, meghívás, MiniCRM-szinkron a helyi adatbázison |
| `npm run test:e2e` | böngészős próbák |
| `npm run db:reset` | a helyi adatbázis újraépítése a migrációkból |

Az integrációs és böngészős próbák törlik a helyi adatokat. A MiniCRM-et és az openrouteservice-t helyben a `scripts/fake-minicrm.ts` helyettesíti.

## 5. Éles beállítások (Vercel → Settings → Environment Variables)

| Változó | Mire való |
|---|---|
| `DATABASE_URL` | a `fieldfact_app` szerepkör kapcsolata a Supabase tranzakciós poolerén (6543-as port); titok |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | a Supabase-projekt nyilvános adatai |
| `APP_BASE_URL` | a jelszóbeállító linkek címe |
| `MINICRM_WEBHOOK_TOKEN` | a `POST /minicrm/webhook` hívójának titka (`X-FieldFact-Token` fejléc) |
| `CRON_TOKEN` | a `POST /api/cron/minicrm-sync` kézi hívójának titka (`X-FieldFact-Token` fejléc) |
| `MINICRM_SYSTEM_ID`, `MINICRM_API_KEY` | MiniCRM-hozzáférés; nélkülük a szinkron nem fut |
| `MINICRM_SYNC_ENABLED` | `true` esetén fut az ütemezett szinkron |
| `ORS_API_KEY` | openrouteservice-kulcs a menetidőkhöz és a térképhez |

Új érték a következő telepítéstől él.

## 6. Telepítés

- **Vercel:** a `vercel.json` szerint csak ennek az ágnak a feltöltése indít telepítést. Az összeállítást a `scripts/build-vercel.mjs` végzi.
- **Adatbázis:** új migráció a `supabase/migrations` mappába kerül, élesítése `supabase db push`.
- **Fiókkezelő:** `supabase functions deploy account` (a JWT-ellenőrzés kikapcsolva, mert a függvény saját igazolást kér).
- **Az alkalmazás-szerepkör jelszava:** `alter role fieldfact_app with login password '…'`, majd ugyanez a `DATABASE_URL`-be.

- **Bemutatóadatok üres adatbázisba:** `supabase/demo.sql` (fiktív ügyfelek és munkatársak, belépési fiók nélkül).

### Ütemezett szinkron

A Vercel ingyenes csomagja napi egy ütemezett futást enged. Ezért a Supabase `pg_cron` és `pg_net` bővítménye hívja a végpontot. Minden hívás egyszer használható jegyet visz (`cron_tickets`); a belépővédelmen a Vercel „Protection Bypass for Automation” titka (Supabase Vault) engedi át a hívást (UTC szerinti ütemezés):

```sql
select cron.schedule('fieldfact-minicrm', '*/10 4-19 * * *', $$
  with t as (insert into public.cron_tickets default values returning id)
  select net.http_post(
    url := 'https://<cím>/api/cron/minicrm-sync',
    headers := jsonb_build_object(
      'X-FieldFact-Token', t.id::text,
      'x-vercel-protection-bypass', (select decrypted_secret from vault.decrypted_secrets where name = 'fieldfact_vercel_bypass'))) from t
$$);
```

Egy teljes futás legfeljebb négy percig dolgozik; ami nem fér bele, a következő futásban kerül sorra.

## 7. Ismert korlátok

- A Vercel belépővédelme (Deployment Protection) mellett csak a Vercel-csapat tagjai nyitják meg a címet, és a külső hívások (Make) sem jutnak be, kivéve a fenti titokkal érkezőt. Éles használat előtt ki kell kapcsolni, vagy saját domaint kell bekötni.
- A Vercel ingyenes (Hobby) csomagja üzleti használatra nem engedélyezett.
- A Supabase ingyenes projektje egy hét tétlenség után leáll, és nincs benne automatikus mentés.

## Védelem

- Az éles cím nyilvános (Vercel-fiók nélkül megnyitható), adatot viszont csak jelszóval belépett, aktív munkatárs kap. A névtelen
  (`anon`) szerepkörnek egyetlen táblára sincs joga; a munkamenet `amr` adatában kötelező a `password` (`private.password_session`
  az RLS-ben, `requirePasswordSession` a szerveren), ezért e-mailes belépő- vagy visszaállító link nem ad hozzáférést.
- Nyilvános regisztráció nincs (`private.block_public_signup`), jelszó csak az admintól kapott, egyszer használható linkkel állítható be.
- Az oldal biztonsági fejlécei (CSP, `noindex` stb.): `scripts/security-headers.mjs`, a helyi szerver is ezeket adja.
- Az előnézeti és az egyedi telepítési címek továbbra is Vercel-belépés mögött vannak.
