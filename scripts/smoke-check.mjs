// A-01 füstpróba futó emulátorok mellett: felület, belépés, adatok, levélnézet.
const fail = (m) => { console.error('HIBA:', m); process.exit(1); };
const ok = (m) => console.log('  ✓', m);

const html = await (await fetch('http://127.0.0.1:5000/')).text().catch(() => fail('a felület (5000) nem érhető el'));
if (!html.includes('<title>FieldFact')) fail('a hosting nem a FieldFact felületet szolgálja ki');
ok('felület elérhető: http://localhost:5000');

const login = await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=demo-key', {
  method: 'POST', headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ email: 'szervezo@fieldfact-demo.example.test', password: 'Demo1234!', returnSecureToken: true }),
});
const auth = await login.json();
if (!auth.idToken) fail('a demó munkaszervező nem tud belépni: ' + JSON.stringify(auth.error ?? auth));
ok('demó belépés sikeres (szervezo@fieldfact-demo.example.test)');

const wo = await fetch('http://127.0.0.1:8080/v1/projects/demo-fieldfact/databases/(default)/documents/workOrders/wo-minta', {
  headers: { authorization: `Bearer ${auth.idToken}` },
});
if (wo.status !== 200) fail('a demó munkalap nem olvasható (' + wo.status + ')');
ok('demóadatok betöltve (wo-minta olvasható a munkaszervezőnek)');

const mb = await fetch('http://127.0.0.1:5001/demo-fieldfact/europe-central2/devMailbox');
if (mb.status !== 200) fail('a helyi levélnézet API nem válaszol (' + mb.status + ')');
ok('helyi levélnézet API működik');
console.log('A-01 füstpróba: SIKERES');
