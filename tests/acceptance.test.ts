/**
 * Elfogadási próbák A-02…A-08 szerveroldali része (docs/DELIVERY.md 2. fejezet),
 * a futó emulátorok (Auth, Firestore, Functions) ellen, valódi kliens SDK-val.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { collection, doc, getDoc, getDocs, query, where } from 'firebase/firestore';
// eslint-disable-next-line @typescript-eslint/no-require-imports
import pdfParse from 'pdf-parse/lib/pdf-parse.js';
import { EMAIL, adminDb, at, capacityOf, cleanupClients, client, errorCode, latestTokenFor, newPecsWorkOrder, reseed, sendLinkAndGetToken, workday, type Client } from './helpers';

let dispatcher: Client;
let toth: Client;
let pub: Client;
const D = workday(3);

beforeAll(async () => {
  await reseed();
  dispatcher = await client(EMAIL.dispatcher);
  toth = await client(EMAIL.toth);
  pub = await client();
});
afterAll(cleanupClients);

describe('A-02 Több szerepkör és idegen munkalap', () => {
  it('Kovács Kristóf munkaszervező ÉS technikus: létrehoz munkalapot és látja a saját kiszállását', async () => {
    const kovacs = await client(EMAIL.kovacs);
    const wo = await kovacs.call<{ id: string }>('createWorkOrder', { siteId: 's-minta', serviceId: 'hvac-service', contactId: 'k-varga' });
    expect(wo.id).toBeTruthy();
    const own = await getDocs(query(collection(kovacs.db, 'visits'), where('technicianId', '==', kovacs.uid)));
    expect(own.docs.map((d) => d.id)).toContain('v-minta');
  });

  it('csak technikus fiók idegen munkalapot / kiszállást / PDF-et közvetlen eléréssel sem ér el', async () => {
    expect(await errorCode(getDoc(doc(toth.db, 'workOrders', 'wo-minta')))).toBe('permission-denied');
    expect(await errorCode(getDoc(doc(toth.db, 'visits', 'v-minta')))).toBe('permission-denied');
    expect(await errorCode(getDocs(collection(toth.db, 'workOrders')))).toBe('permission-denied');
    expect(await errorCode(getDocs(collection(toth.db, 'customers')))).toBe('permission-denied');
    expect(await errorCode(getDoc(doc(toth.db, 'sites', 's-minta')))).toBe('permission-denied');
    expect(await errorCode(toth.call('getWorkOrderPdf', { workOrderId: 'wo-minta', variant: 'internal' }))).toBe('PERMISSION_DENIED');
    expect(await errorCode(toth.call('startVisit', { visitId: 'v-minta' }))).toBe('PERMISSION_DENIED');
    expect(await errorCode(toth.call('createWorkOrder', { siteId: 's-pecs', serviceId: 'fire-maintenance', contactId: 'k-kiss' }))).toBe('PERMISSION_DENIED');
    expect(await errorCode(toth.call('suggestSlots', { workOrderId: 'wo-minta' }))).toBe('PERMISSION_DENIED');
  });

  it('a saját (korábban elvégzett) munkalapját olvashatja', async () => {
    const own = await getDoc(doc(toth.db, 'workOrders', 'wo-history'));
    expect(own.data()?.number).toMatch(/^FF-/);
  });

  it('szerveroldali kollekciók kliensről nem olvashatók', async () => {
    for (const c of ['mail', 'capacityDays', 'bookingLinks', 'counters']) {
      expect(await errorCode(getDocs(collection(dispatcher.db, c)))).toBe('permission-denied');
    }
  });
});

describe('A-03 Terület és szaktudás', () => {
  it('pécsi munkára a területen kívüli vagy kompetencia nélküli kolléga nem választható', async () => {
    const wo = await newPecsWorkOrder(dispatcher);
    const start = at(D, '13:00');
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: wo.id, technicianId: 'u-szabo', start }))).toBe('NOT_ELIGIBLE_AREA');
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: wo.id, technicianId: 'u-nagy', start }))).toBe('NOT_ELIGIBLE_SKILL');
    const s = await dispatcher.call<{ slots: { technicianId: string }[] }>('suggestSlots', { workOrderId: wo.id, fromDate: D, days: 3 });
    expect(s.slots.length).toBeGreaterThan(0);
    expect(new Set(s.slots.map((x) => x.technicianId))).toEqual(new Set(['u-toth']));
    await dispatcher.call('cancelWorkOrder', { id: wo.id });
  });

  it('ha nincs alkalmas technikus, érthető indoklást ad', async () => {
    const wo = await dispatcher.call<{ id: string }>('createWorkOrder', { siteId: 's-gyor', serviceId: 'hvac-service', contactId: 'k-fekete' });
    const s = await dispatcher.call<{ slots: unknown[]; explanation: string[] }>('suggestSlots', { workOrderId: wo.id });
    expect(s.slots).toEqual([]);
    expect(s.explanation.join(' ')).toContain('Szabó Sándor: hiányzik – Klíma és szellőzés');
    await dispatcher.call('cancelWorkOrder', { id: wo.id });
  });
});

describe('A-04 Valós kapacitás (szerveroldali mentés)', () => {
  it('10–12 rés, 30–30 perc utazás: 60 perc belefér, 90 nem; távollét kizár', async () => {
    const d = workday(4);
    const w1 = await newPecsWorkOrder(dispatcher);
    const w2 = await newPecsWorkOrder(dispatcher);
    await dispatcher.call('scheduleVisit', { workOrderId: w1.id, technicianId: 'u-toth', start: at(d, '09:00') });
    await dispatcher.call('scheduleVisit', { workOrderId: w2.id, technicianId: 'u-toth', start: at(d, '12:00') });

    const w90 = await newPecsWorkOrder(dispatcher, 'hvac-service');
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: w90.id, technicianId: 'u-toth', start: at(d, '10:30') }))).toBe('CONFLICT');
    const sug = await dispatcher.call<{ slots: { start: number }[] }>('suggestSlots', { workOrderId: w90.id, fromDate: d, days: 1 });
    expect(sug.slots.some((s) => s.start >= at(d, '10:00') && s.start < at(d, '12:00'))).toBe(false);

    const w60 = await newPecsWorkOrder(dispatcher);
    const sug60 = await dispatcher.call<{ slots: { start: number }[] }>('suggestSlots', { workOrderId: w60.id, fromDate: d, days: 1 });
    expect(sug60.slots.filter((s) => s.start >= at(d, '10:00') && s.start < at(d, '12:00')).map((s) => s.start)).toEqual([at(d, '10:30')]);
    await dispatcher.call('scheduleVisit', { workOrderId: w60.id, technicianId: 'u-toth', start: at(d, '10:30') });

    // Távollét: ütköző foglalásra nem rögzíthető, szabad időre igen, és utána kizárja az időszakot.
    expect(await errorCode(dispatcher.call('addAbsence', { uid: 'u-toth', start: at(d, '10:00'), end: at(d, '11:00'), reason: 'Orvos' }))).toBe('ABSENCE_CONFLICT');
    await dispatcher.call('addAbsence', { uid: 'u-toth', start: at(d, '14:00'), end: at(d, '16:00'), reason: 'Orvos' });
    const w3 = await newPecsWorkOrder(dispatcher);
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: w3.id, technicianId: 'u-toth', start: at(d, '14:00') }))).toBe('ABSENCE');
  });
});

describe('A-05 Versenyhelyzet', () => {
  it('két egyidejű ügyfélkérésből ugyanarra az időre legfeljebb egy sikerül, a másik új időpontot választhat', async () => {
    const d = workday(5);
    const a = await newPecsWorkOrder(dispatcher);
    const b = await newPecsWorkOrder(dispatcher, 'fire-maintenance', 'k-fekete');
    const ta = await sendLinkAndGetToken(dispatcher, a.id);
    const tb = await sendLinkAndGetToken(dispatcher, b.id);
    const start = at(d, '09:00');
    const results = await Promise.allSettled([
      pub.call('publicLinkBook', { token: ta, start }),
      pub.call('publicLinkBook', { token: tb, start }),
    ]);
    const ok = results.filter((r) => r.status === 'fulfilled');
    const failed = results.filter((r) => r.status === 'rejected') as PromiseRejectedResult[];
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(1);
    expect(failed[0].reason.details.code).toBe('SLOT_TAKEN');
    const cap = await capacityOf('u-toth', d);
    expect(cap).toHaveLength(1);

    // A vesztes ügyfél friss listát kap (a foglalt idő és a pufferes szomszédja már nincs benne) és foglal.
    const loserToken = results[0].status === 'rejected' ? ta : tb;
    const slots = await pub.call<{ slots: { start: number }[] }>('publicLinkSlots', { token: loserToken });
    expect(slots.slots.some((s) => s.start === start)).toBe(false);
    const alt = slots.slots.find((s) => s.start > start)!;
    await pub.call('publicLinkBook', { token: loserToken, start: alt.start });
    expect(await capacityOf('u-toth', d)).toHaveLength(2);
  });

  it('részben átfedő párhuzamos munkaszervezői foglalások közül is csak egy sikerül', async () => {
    const d = workday(6);
    const a = await newPecsWorkOrder(dispatcher);
    const b = await newPecsWorkOrder(dispatcher);
    const results = await Promise.allSettled([
      dispatcher.call('scheduleVisit', { workOrderId: a.id, technicianId: 'u-toth', start: at(d, '10:00') }),
      dispatcher.call('scheduleVisit', { workOrderId: b.id, technicianId: 'u-toth', start: at(d, '10:30') }),
    ]);
    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await capacityOf('u-toth', d)).toHaveLength(1);
  });
});

describe('A-06 Átütemezés és lemondás', () => {
  it('ütközéskor a korábbi időpont megmarad; sikeres módosítás és lemondás felszabadítja a kapacitást', async () => {
    const d = workday(7);
    const a = await newPecsWorkOrder(dispatcher);
    const b = await newPecsWorkOrder(dispatcher);
    const ra = await dispatcher.call<{ visitId: string }>('scheduleVisit', { workOrderId: a.id, technicianId: 'u-toth', start: at(d, '09:00') });
    await dispatcher.call('scheduleVisit', { workOrderId: b.id, technicianId: 'u-toth', start: at(d, '12:00') });

    // Hibás átütemezés (ütközik b-vel) → a eredeti időpontja változatlan
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: a.id, technicianId: 'u-toth', start: at(d, '12:30') }))).toBe('CONFLICT');
    const va = (await adminDb.collection('visits').doc(ra.visitId).get()).data()!;
    expect(va.start.toMillis()).toBe(at(d, '09:00'));
    expect(va.status).toBe('scheduled');
    expect((await capacityOf('u-toth', d)).map((x) => x.start).sort()).toEqual([at(d, '09:00'), at(d, '12:00')].sort());

    // Ügyféllinkes hibás átütemezés → szintén megmarad
    const tokenA = await latestTokenFor(a.id);
    expect(await errorCode(pub.call('publicLinkBook', { token: tokenA, start: at(d, '12:00') }))).toBe('SLOT_TAKEN');
    expect((await adminDb.collection('visits').doc(ra.visitId).get()).data()!.start.toMillis()).toBe(at(d, '09:00'));

    // Sikeres átütemezés → a 09:00 felszabadul, egy új munka lefoglalhatja
    await dispatcher.call('scheduleVisit', { workOrderId: a.id, technicianId: 'u-toth', start: at(d, '14:00') });
    const c = await newPecsWorkOrder(dispatcher);
    await dispatcher.call('scheduleVisit', { workOrderId: c.id, technicianId: 'u-toth', start: at(d, '09:00') });

    // Lemondás → a 14:00 felszabadul
    await dispatcher.call('cancelVisit', { workOrderId: a.id });
    const woA = (await adminDb.collection('workOrders').doc(a.id).get()).data()!;
    expect(woA.status).toBe('unscheduled');
    const cap = await capacityOf('u-toth', d);
    expect(cap.map((x) => x.start).includes(at(d, '14:00'))).toBe(false);
    const e = await newPecsWorkOrder(dispatcher);
    await dispatcher.call('scheduleVisit', { workOrderId: e.id, technicianId: 'u-toth', start: at(d, '14:00') });
  });

  it('átütemezés másik technikusra: a korábbi technikus elveszíti a hozzáférést', async () => {
    const kovacs = await client(EMAIL.kovacs);
    await adminDb.collection('technicians').doc('u-kovacs').update({ areaIds: ['budapest', 'pecs'] });
    const d = workday(8);
    const w = await newPecsWorkOrder(dispatcher);
    await dispatcher.call('scheduleVisit', { workOrderId: w.id, technicianId: 'u-toth', start: at(d, '09:00') });
    expect((await getDoc(doc(toth.db, 'workOrders', w.id))).exists()).toBe(true);
    await dispatcher.call('scheduleVisit', { workOrderId: w.id, technicianId: 'u-kovacs', start: at(d, '10:00') });
    expect(await errorCode(getDoc(doc(toth.db, 'workOrders', w.id)))).toBe('permission-denied');
    expect((await getDoc(doc(kovacs.db, 'workOrders', w.id))).exists()).toBe(true);
    await adminDb.collection('technicians').doc('u-kovacs').update({ areaIds: ['budapest'] });
  });
});

describe('A-07 Ügyféllink', () => {
  it('érvényes linken csak az érintett munka érhető el, ismételt kérés idempotens', async () => {
    const d = workday(9);
    const w = await newPecsWorkOrder(dispatcher);
    const token = await sendLinkAndGetToken(dispatcher, w.id);
    const ctx = await pub.call<{ state: string; workOrder: { number: string; siteName: string } }>('publicLinkContext', { token });
    expect(ctx.state).toBe('active');
    expect(ctx.workOrder.number).toBe(w.number);
    expect(JSON.stringify(ctx)).not.toMatch(/Tóth|u-toth|internal/);
    const slots = await pub.call<{ slots: Record<string, unknown>[] }>('publicLinkSlots', { token });
    expect(Object.keys(slots.slots[0]).sort()).toEqual(['end', 'start']);
    const s = at(d, '13:00');
    await pub.call('publicLinkBook', { token, start: s });
    const again = await pub.call<{ start: number }>('publicLinkBook', { token, start: s });
    expect(again.start).toBe(s);
    expect((await adminDb.collection('workOrders').doc(w.id).get()).data()!.activeVisitStart.toMillis()).toBe(s);
    // A link lejárata a foglalás kezdéséig meghosszabbodott
    expect((await adminDb.collection('workOrders').doc(w.id).get()).data()!.bookingLinkExpiresAt.toMillis()).toBeGreaterThanOrEqual(s);
    // Hamis token
    expect(await errorCode(pub.call('publicLinkContext', { token: 'nincs-ilyen-token-aaaaaaaaaaaaaaaaaaaaaaaaa' }))).toBe('LINK_NOT_FOUND');
  });

  it('lejárt linkkel nem végezhető művelet', async () => {
    const w = await newPecsWorkOrder(dispatcher);
    const token = await sendLinkAndGetToken(dispatcher, w.id);
    const links = await adminDb.collection('bookingLinks').where('workOrderId', '==', w.id).get();
    await links.docs[0].ref.update({ expiresAt: new Date(Date.now() - 1000) });
    expect((await pub.call<{ state: string; workOrder?: unknown }>('publicLinkContext', { token }))).toEqual({ state: 'expired' });
    expect(await errorCode(pub.call('publicLinkSlots', { token }))).toBe('LINK_EXPIRED');
    expect(await errorCode(pub.call('publicLinkBook', { token, start: at(workday(9), '15:00') }))).toBe('LINK_EXPIRED');
    expect(await errorCode(pub.call('publicLinkCancel', { token }))).toBe('LINK_EXPIRED');
  });

  it('visszavont és lecserélt linkkel nem végezhető művelet', async () => {
    const w = await newPecsWorkOrder(dispatcher);
    const t1 = await sendLinkAndGetToken(dispatcher, w.id);
    const t2 = await sendLinkAndGetToken(dispatcher, w.id);
    expect(t1).not.toBe(t2);
    expect(await errorCode(pub.call('publicLinkSlots', { token: t1 }))).toBe('LINK_REVOKED');
    await dispatcher.call('revokeBookingLinks', { workOrderId: w.id });
    expect(await errorCode(pub.call('publicLinkBook', { token: t2, start: at(workday(9), '15:00') }))).toBe('LINK_REVOKED');
    expect((await pub.call<{ state: string }>('publicLinkContext', { token: t2 })).state).toBe('revoked');
  });

  it('a kezdés előtt 24 órán belül az ügyfél nem módosíthat', async () => {
    const w = await newPecsWorkOrder(dispatcher);
    const token = await sendLinkAndGetToken(dispatcher, w.id);
    const slots = await pub.call<{ slots: { start: number }[] }>('publicLinkSlots', { token });
    await pub.call('publicLinkBook', { token, start: slots.slots[0].start });
    const wo = (await adminDb.collection('workOrders').doc(w.id).get()).data()!;
    const soon = Date.now() + 3 * 3600_000;
    await adminDb.collection('visits').doc(wo.activeVisitId).update({ start: new Date(soon) });
    expect(await errorCode(pub.call('publicLinkCancel', { token }))).toBe('TOO_LATE');
  });
});

describe('A-08 Lezárás, PDF, értesítés, előzmények', () => {
  it('a technikus végigviszi a munkát; PDF ékezetekkel, belső megjegyzés csak a belső példányon; levél a kapcsolattartónak', async () => {
    const d = workday(10);
    const w = await newPecsWorkOrder(dispatcher);
    const token = await sendLinkAndGetToken(dispatcher, w.id);
    const slots = await pub.call<{ slots: { start: number }[] }>('publicLinkSlots', { token });
    const pick = slots.slots.find((s) => s.start >= at(d, '00:00'))!;
    await pub.call('publicLinkBook', { token, start: pick.start });
    const wo = (await adminDb.collection('workOrders').doc(w.id).get()).data()!;
    expect(wo.activeTechnicianId).toBe('u-toth');

    // Technikus: saját feladatai között látja
    const mine = await getDocs(query(collection(toth.db, 'visits'), where('technicianId', '==', toth.uid)));
    expect(mine.docs.map((x) => x.id)).toContain(wo.activeVisitId);

    expect(await errorCode(toth.call('completeVisit', { visitId: wo.activeVisitId, workDone: 'x', outcome: 'done' }))).toBe('INVALID_STATE');
    await toth.call('startVisit', { visitId: wo.activeVisitId });
    // Munka megkezdése után a link már nem használható
    expect(await errorCode(pub.call('publicLinkSlots', { token }))).toBe('LINK_REVOKED');
    await toth.call('completeVisit', {
      visitId: wo.activeVisitId,
      workDone: 'Tűzjelző központ ellenőrzése, 12 érzékelő tesztelése – működőképes.',
      customerNote: 'Következő szemle fél év múlva esedékes.',
      internalNote: 'BELSŐ: a raktárban hiányzik egy tűzoltó készülék tartója.',
      outcome: 'done',
    });
    const closed = (await adminDb.collection('workOrders').doc(w.id).get()).data()!;
    expect(closed.status).toBe('completed');

    const mails = (await adminDb.collection('mail').where('workOrderId', '==', w.id).get()).docs.map((m) => m.data());
    const done = mails.find((m) => m.kind === 'work_order_completed')!;
    expect(done.to).toBe('kiss.katalin@pelda-uzletlanc.example.test');
    expect(done.attachments[0].contentType).toBe('application/pdf');
    expect(mails.map((m) => m.kind).sort()).toEqual(['booking_confirmation', 'booking_link', 'work_order_completed']);

    const customerPdf = await pdfParse(Buffer.from(done.attachments[0].contentBase64, 'base64'));
    expect(customerPdf.text).toContain('Tűzjelző központ ellenőrzése');
    expect(customerPdf.text).toContain('Példa Üzletlánc – Pécs, Belváros');
    expect(customerPdf.text).toContain('Következő szemle fél év múlva esedékes.');
    expect(customerPdf.text).not.toContain('BELSŐ');
    expect(customerPdf.text).not.toContain('Belső megjegyzés');

    const internal = await dispatcher.call<{ contentBase64: string }>('getWorkOrderPdf', { workOrderId: w.id, variant: 'internal' });
    const internalPdf = await pdfParse(Buffer.from(internal.contentBase64, 'base64'));
    expect(internalPdf.text).toContain('BELSŐ: a raktárban hiányzik');
    // Technikus is letöltheti a saját munkalapját
    const techPdf = await toth.call<{ filename: string }>('getWorkOrderPdf', { workOrderId: w.id, variant: 'customer' });
    expect(techPdf.filename).toBe(`munkalap-${w.number}.pdf`);

    // Előzmények (objektum szerint) és napló
    const siteHistory = await getDocs(query(collection(dispatcher.db, 'visits'), where('siteId', '==', 's-pecs')));
    expect(siteHistory.docs.some((v) => v.data().workOrderId === w.id && v.data().status === 'completed')).toBe(true);
    const events = (await getDocs(query(collection(dispatcher.db, 'events'), where('workOrderId', '==', w.id)))).docs.map((e) => e.data());
    const types = events.map((e) => e.type);
    for (const t of ['WORK_ORDER_CREATED', 'BOOKING_LINK_SENT', 'VISIT_SCHEDULED', 'VISIT_STARTED', 'VISIT_COMPLETED', 'WORK_ORDER_COMPLETED', 'DOCUMENT_SENT']) {
      expect(types).toContain(t);
    }
    expect(events.find((e) => e.type === 'VISIT_SCHEDULED')!.actor.type).toBe('customer');
    expect(events.find((e) => e.type === 'VISIT_STARTED')!.actor.name).toBe('Tóth Tamás');
  });

  it('további kiszállás szükséges: a munkalap újra ütemezésre vár, az előzmény megmarad', async () => {
    const d = workday(11);
    const w = await newPecsWorkOrder(dispatcher);
    const r = await dispatcher.call<{ visitId: string }>('scheduleVisit', { workOrderId: w.id, technicianId: 'u-toth', start: at(d, '14:00') });
    await toth.call('startVisit', { visitId: r.visitId });
    expect(await errorCode(toth.call('completeVisit', { visitId: r.visitId, workDone: 'Részben kész', outcome: 'followup_required' }))).toBe('VALIDATION');
    await toth.call('completeVisit', { visitId: r.visitId, workDone: 'Részben kész', outcome: 'followup_required', followupReason: 'Alkatrész szükséges' });
    const wo = (await adminDb.collection('workOrders').doc(w.id).get()).data()!;
    expect(wo.status).toBe('unscheduled');
    const r2 = await dispatcher.call<{ visitId: string }>('scheduleVisit', { workOrderId: w.id, technicianId: 'u-toth', start: at(workday(12), '14:30') });
    const v2 = (await adminDb.collection('visits').doc(r2.visitId).get()).data()!;
    expect(v2.previousVisits).toHaveLength(1);
    expect(v2.previousVisits[0].workDone).toBe('Részben kész');
    expect((await adminDb.collection('workOrders').doc(w.id).get()).data()!.visitCount).toBe(2);
  });
});

describe('Kézi kiosztás foglalt időpontra (megerősítés után)', () => {
  it('allowConflict nélkül CONFLICT, vele a munkaszervező ütközéssel is kioszthatja; távollétet nem ír felül', async () => {
    const d = workday(17);
    const w1 = await newPecsWorkOrder(dispatcher);
    const w2 = await newPecsWorkOrder(dispatcher);
    await dispatcher.call('scheduleVisit', { workOrderId: w1.id, technicianId: 'u-toth', start: at(d, '09:00') });
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: w2.id, technicianId: 'u-toth', start: at(d, '09:30') }))).toBe('CONFLICT');
    const r = await dispatcher.call<{ start: number; technicianName: string }>('scheduleVisit', { workOrderId: w2.id, technicianId: 'u-toth', start: at(d, '09:30'), allowConflict: true });
    expect(r.start).toBe(at(d, '09:30'));
    await dispatcher.call('addAbsence', { uid: 'u-toth', start: at(d, '14:00'), end: at(d, '16:00'), reason: 'Orvos' });
    const w3 = await newPecsWorkOrder(dispatcher);
    expect(await errorCode(dispatcher.call('scheduleVisit', { workOrderId: w3.id, technicianId: 'u-toth', start: at(d, '14:00'), allowConflict: true }))).toBe('ABSENCE');
  });
});

describe('Munkalap végleges törlése (admin)', () => {
  it('munkaszervező nem törölhet; admin törli a munkalapot, a kiszállást és a foglalást is', async () => {
    const d = workday(18);
    const admin = await client(EMAIL.admin);
    const w = await newPecsWorkOrder(dispatcher);
    const r = await dispatcher.call<{ visitId: string }>('scheduleVisit', { workOrderId: w.id, technicianId: 'u-toth', start: at(d, '09:00') });
    expect((await capacityOf('u-toth', d)).some((b) => b.visitId === r.visitId)).toBe(true);
    expect(await errorCode(dispatcher.call('deleteWorkOrder', { id: w.id }))).toBe('PERMISSION_DENIED');
    await admin.call('deleteWorkOrder', { id: w.id });
    expect((await adminDb.collection('workOrders').doc(w.id).get()).exists).toBe(false);
    expect((await adminDb.collection('visits').doc(r.visitId).get()).exists).toBe(false);
    expect((await capacityOf('u-toth', d)).some((b) => b.visitId === r.visitId)).toBe(false);
    expect(await errorCode(admin.call('deleteWorkOrder', { id: w.id }))).toBe('NOT_FOUND');
  });
});
