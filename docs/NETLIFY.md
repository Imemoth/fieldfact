# FieldFact éles üzem kártya nélkül: Firebase Spark + Netlify

Állapot: 2026-12-20, `feat/netlify-hosting` ág. **Nincs telepítve, nincs publikálva.**

## 1. Felépítés

| Rész | Hol fut | Csomag |
|---|---|---|
| Felület (Angular) | Firebase Hosting | Spark (ingyenes, kártya nélkül) |
| Belépés | Firebase Authentication | Spark |
| Adatok, szabályok | Cloud Firestore | Spark |
| Háttérműveletek | Netlify Functions | Free (300 kredit/hó, kártya nélkül) |
| MiniCRM-események | Make.com „MiniCRM munkalap” forgatókönyv → Netlify webhook | meglévő Make-csomag |

A Firebase Cloud Functions a Spark csomagon nem telepíthető, ezért a `functions/src` üzleti kódja **változatlanul**
Netlify-függvényként fut. A Firebase Functions belépési pontok megmaradtak: a helyi emulátoros fejlesztés és a tesztek
ugyanúgy működnek, mint eddig.

### Netlify-függvények (`netlify/functions/`)

| Függvény | Cím | Mit csinál |
|---|---|---|
| `api` | `POST /api/<művelet>` | A böngésző hívható műveletei a Firebase „callable” protokollal (Firebase ID token). |
| `minicrm-webhook` | `POST /minicrm/webhook` | A Make-forgatókönyv továbbított adatlap-eseménye → egy adatlap szinkronja. |
| `minicrm-sync-background` | belső | Teljes MiniCRM-egyeztetés háttérfüggvényként (legfeljebb 15 perc). Csak belső tokennel. |
| `minicrm-sync-schedule` | ütemezett | Naponta 01:30 UTC-kor elindítja a háttér-egyeztetést (ha `MINICRM_SYNC_ENABLED=true`). |

Az `api` alatt elérhető műveletek: `functions/src/netlify/registry.ts`. **Kimarad**: az ügyféllinkes foglalás
(`publicLink*`, `sendBookingLink`, `revokeBookingLinks`) – az ügyfélkommunikáció a MiniCRM-ből megy –, és a csak
emulátoros `devMailbox`.

### Levélküldés

Élesben a FieldFact **nem küld levelet** (a levelezés a MiniCRM-ből megy). A levélsor csak az emulátorban aktív,
`MAIL_ENABLED=true` kapcsolná be. Munkatárs meghívásakor és „Új jelszólink” kérésekor az admin a felületen megkapja
a jelszóbeállító linket (másolás gombbal), vagy egy kattintással elküldetheti a Firebase saját jelszó-visszaállító
levelét (Spark csomagon is ingyenes).

### MiniCRM-szinkron élesben

- **Azonnal (webhook):** minden adatlap-státuszváltás a Make-forgatókönyvön át érkezik (munka kiadása, befejezés).
- **Napi egyeztetés:** a státuszváltás nélküli változásokat (új időpont, másik telepítő) és az esetleg elveszett
  eseményeket pótolja. Egy teljes futás kb. 5000 Firestore-olvasás; a Spark napi kerete 50 000, ezért **legfeljebb
  napi 3–4 futás** javasolt (`netlify/functions/minicrm-sync-schedule.mts`, `schedule`).
- **„Szinkron most”** (MiniCRM szinkron oldal): a teljes futást a háttérfüggvény végzi, az eredmény a futások között
  jelenik meg (egy adatlap szinkronja azonnal fut).
- **Kezdeti betöltés:** saját gépről, időkorlát nélkül (6. lépés).

## 2. Ingyenes keretek és korlátok (ellenőrizve 2026-12-20, hivatalos oldalak)

- Netlify Free: 300 kredit/hó; **éles telepítés 15 kredit** (≈ 20 telepítés/hó elviszi a keretet), függvényfutás
  10 kredit/GB-óra, 10 000 kérés 2 kredit. A keret elfogytával a hónap végéig **minden** Netlify-oldal leáll.
  → Csak szándékosan telepíts (a Deploy Preview és az ágtelepítés ingyenes).
- Netlify Free: a függvények az USA-ban (Ohio) futnak, régióválasztás csak Pro csomagon. A Firestore
  (europe-central2) felé minden hívás átmegy az óceánon: a foglalás és a javaslat lassabb lehet (becslés: +0,5–1,5 mp).
- Netlify: szinkron függvény 60 mp, ütemezett 30 mp, háttérfüggvény 15 perc.
- Firebase Spark Firestore: 50 000 olvasás / 20 000 írás naponta; túllépéskor a Firestore a keret visszaállásáig leáll.
  Éles adatmennyiséggel a felület forgalmát is mérni kell.

## 3. Éles felület (Firebase Hosting)

1. Firebase-projekt (Spark), Firestore `europe-central2`, Authentication: E-mail/jelszó bekapcsolva.
2. `web/src/environments/environment.live.ts`: a „CSERÉLD” értékek (Firebase webes konfiguráció; Netlify-cím).
3. `npm run build:web:live` (megáll, ha maradt helyőrző).
4. `firebase deploy --project <projekt> --only hosting,firestore:rules,firestore:indexes`
   (a `functions` részt **ne** telepítsd: Spark csomagon nem megy).
5. Első admin: `FIELDFACT_USE_PRODUCTION=true GCLOUD_PROJECT=<projekt> GOOGLE_APPLICATION_CREDENTIALS=<json> npm run create-admin`.

## 4. Netlify-projekt

1. Új projekt a GitHub-repóból (vagy CLI). A gyökér `netlify.toml` beállít mindent: alapkönyvtár `netlify/`,
   függvények `netlify/functions`, Node 24 (`NODE_VERSION`). A build csak a `netlify/package.json` függőségeit telepíti.
2. Környezeti változók (Netlify felület → Project configuration → Environment variables, hatókör: Functions):

| Változó | Érték |
|---|---|
| `FIREBASE_SERVICE_ACCOUNT` | A Firebase service account JSON-ja (nyersen vagy base64-ben). Firebase konzol → Projektbeállítások → Szolgáltatásfiókok → Új privát kulcs. |
| `ALLOWED_ORIGINS` | A felület címe(i), vesszővel: pl. `https://<projekt>.web.app,https://<projekt>.firebaseapp.com` |
| `APP_BASE_URL` | A felület címe (a jelszóbeállító linkhez), pl. `https://<projekt>.web.app` |
| `MINICRM_SYSTEM_ID`, `MINICRM_API_KEY` | MiniCRM API-hozzáférés (csak olvasás) |
| `MINICRM_WEBHOOK_TOKEN` | Hosszú véletlen szöveg; a Make ezt küldi `X-FieldFact-Token` fejlécben |
| `MINICRM_INTERNAL_TOKEN` | Másik hosszú véletlen szöveg (a háttérfüggvény indításához) |
| `MINICRM_BACKGROUND_URL` | `https://<netlify-projekt>.netlify.app/.netlify/functions/minicrm-sync-background` |
| `MINICRM_SYNC_ENABLED` | `true`, ha mehet a napi egyeztetés (a kezdeti betöltés és ellenőrzés után) |
| `MINICRM_CONCURRENCY` | (opcionális) párhuzamos adatlapok a háttérfutásban, alap: 4 |
| `MINICRM_MIN_INTERVAL_MS` | (opcionális) legkisebb szünet két MiniCRM-hívás között, alap: 1100 |
| `ORS_API_KEY` | openrouteservice-kulcs (titkos): címkeresés a helyszínekhez és a technikus lakhelyéhez, menetidő-mátrix. Nélküle a menetidő légvonalbeli becslés, a térképen csak a kézzel megadott helyszínek látszanak. |

Véletlen token előállítása: `node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`.

## 5. Make.com („MiniCRM munkalap”, id 6341585) – éles változás, külön jóváhagyással

A webhook modul (4) után a routerre egy **új, szűrő nélküli útvonal**, rajta egy HTTP „Make a request” modul:
`POST https://<netlify-projekt>.netlify.app/minicrm/webhook`, fejléc `X-FieldFact-Token: <MINICRM_WEBHOOK_TOKEN>`,
`Content-Type: application/json`, törzs: a webhook teljes beérkező adata (`{Id, Type, Data}`) változatlanul.
Szűrő azért nem kell, mert a FieldFact maga dönti el, mi tartozik hozzá (és így észreveszi, ha egy munkalap kikerül
a „Telepítőhöz rendelve” státuszból). Eseményenként +1 Make-művelet.

## 6. Kezdeti betöltés és élesítés sorrendje

1. Technikusfiókok létrehozása, párosítás: `FIELDFACT_USE_PRODUCTION=true ... npm run minicrm:pairing -- telepito-parositas.csv --apply`.
2. Kezdeti betöltés a saját gépről:
   `FIELDFACT_USE_PRODUCTION=true GOOGLE_APPLICATION_CREDENTIALS=<json> MINICRM_SYSTEM_ID=... MINICRM_API_KEY=... npm run minicrm:initial-sync`
   (Windows PowerShellben: `$env:FIELDFACT_USE_PRODUCTION="true"` stb.)
3. Az eredmény átnézése a „MiniCRM szinkron” oldalon; utána Make-útvonal bekötése, majd `MINICRM_SYNC_ENABLED=true`.

## 7. Ellenőrzés helyben

- `npm run test:integration` – benne `tests/netlify-adapter.test.ts`: a callable protokoll a Firebase webes SDK
  `httpsCallableFromURL` hívásával, CORS, kikapcsolt műveletek, levél helyetti jelszólink, webhook, háttérszinkron, ütemező.
- A Netlify-csomagolás próbája: `@netlify/zip-it-and-ship-it` a `netlify/functions` mappára; a kicsomagolt `api`
  függvény az emulátor ellen hívva (javaslat, PDF, jogosultsághiba) – lásd a beszámolót.

## ESM-csomagok a Netlify Lambdán

A Netlify Lambda Node 22-es futtatókörnyezete nem tud `require()`-rel ESM-csomagot betölteni, és a `NODE_OPTIONS` változó itt nem hat. Ezért:

- `netlify.toml`: `NODE_VERSION = "24"` (a függvények is ezen futnak; a Node 24 betölti a pdfkit → fontkit ESM-láncot);
- `netlify/package.json` `overrides`: `jwks-rsa` ^3.2.0 (a 4.x a csak ESM `jose` 6-ot húzza be a firebase-admin hitelesítésébe);
- `functions/src/lib/pdf.ts` a pdfmake-et csak PDF-készítéskor tölti be (dinamikus `import()`), így egy PDF-hiba sem akadályozza a függvények indulását.

Ellenőrzés helyben: a zip-it-and-ship-it csomagot `node --no-experimental-require-module`-lal kell betölteni.

## Menetidő, koordináták, térkép

- Címkeresés és menetidő: openrouteservice (`ORS_API_KEY`), ingyenes keret kb. 1000 címkeresés/nap. Cím: `https://api.heigit.org` (címkeresés `/pelias/v1/search`, mátrix `/openrouteservice/v2/matrix/driving-car`); a régi `api.openrouteservice.org` 2026 novemberében megszűnt, a kulcs ugyanaz. A helyszínek
  koordinátáit a teljes szinkron a maradék idejében, illetve a MiniCRM szinkron oldal „Hiányzók feldolgozása” gombja
  (háttérfüggvény, `task: geocode`) tölti ki. Kézi javítás: objektum adatlap → Helymeghatározás.
- A menetidők 30 napig a Firestore `travelCache` gyűjteményében maradnak; a Térkép adatait a `mapCache/active`
  dokumentum 10 percig tárolja (Spark olvasási keret).
- Térképcsempék: OpenStreetMap (`tile.openstreetmap.org`), kötelező forrásmegjelöléssel. Belső, kis forgalmú
  használatra szól; nagyobb forgalomnál saját vagy fizetős csempeszolgáltató kell.
