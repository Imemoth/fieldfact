// A-01 füstpróba futó helyi környezet (npm run serve) mellett: felület, belépés, adatok, levélnézet.
const fail = (m) => { console.error('HIBA:', m); process.exit(1); };
const ok = (m) => console.log('  ✓', m);
const KEY = 'sb_publishable_ACJWlzQHlZjBrEguHvfOxg_3BJgxAaH';

const html = await fetch('http://127.0.0.1:5000/').then((r) => r.text()).catch(() => fail('a felület (5000) nem érhető el'));
if (!html.includes('<title>FieldFact')) fail('a szerver nem a FieldFact felületet szolgálja ki');
ok('felület elérhető: http://localhost:5000');

const login = await fetch('http://127.0.0.1:54321/auth/v1/token?grant_type=password', {
  method: 'POST', headers: { 'content-type': 'application/json', apikey: KEY },
  body: JSON.stringify({ email: 'szervezo@fieldfact-demo.example.test', password: 'Demo-1234!' }),
});
const auth = await login.json();
if (!auth.access_token) fail('a demó munkaszervező nem tud belépni: ' + JSON.stringify(auth));
ok('demó belépés sikeres (szervezo@fieldfact-demo.example.test)');

const wo = await fetch('http://127.0.0.1:54321/rest/v1/work_orders?id=eq.wo-minta&select=id', { headers: { apikey: KEY, authorization: `Bearer ${auth.access_token}` } });
if ((await wo.json()).length !== 1) fail('a demó munkalap nem olvasható (' + wo.status + ')');
ok('demóadatok betöltve (wo-minta olvasható a munkaszervezőnek)');

const mb = await fetch('http://127.0.0.1:5000/api/dev/mailbox');
if (mb.status !== 200) fail('a helyi levélnézet nem válaszol (' + mb.status + ')');
ok('helyi levélnézet működik');
console.log('A-01 füstpróba: SIKERES');
