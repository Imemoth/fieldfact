import { formatDateTimeHu } from '../../shared/src/time';
import type { VisitOutcome } from '../../shared/src/model';
import { callable, optString, reqString, requireUser, type Actor } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, systemActor, userActor } from './lib/events';
import { FieldValue, col, db, tsToMs } from './lib/firebase';
import { queueMail } from './lib/mail';
import { buildPdfDefinition, renderPdf, type PdfVariant, type PdfVisit, type PdfWorkOrder } from './lib/pdf';

function unique(xs: string[]) {
  return [...new Set(xs.filter(Boolean))];
}

export const startVisit = callable<{ visitId: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'technician');
  const visitId = reqString(req.data?.visitId, 'kiszállás', 128);
  await db.runTransaction(async (tx) => {
    const vRef = col.visits().doc(visitId);
    const v = (await tx.get(vRef)).data();
    if (!v) fail('NOT_FOUND');
    if (v.technicianId !== actor.uid) fail('PERMISSION_DENIED');
    const woRef = col.workOrders().doc(v.workOrderId);
    const wo = (await tx.get(woRef)).data();
    if (!wo) fail('NOT_FOUND');
    if (v.status !== 'scheduled' || wo.status !== 'scheduled' || wo.activeVisitId !== visitId) fail('INVALID_STATE');
    const links = await tx.get(col.bookingLinks().where('workOrderId', '==', v.workOrderId).where('revokedAt', '==', null));
    links.docs.forEach((d) => tx.update(d.ref, { revokedAt: FieldValue.serverTimestamp() }));
    tx.update(vRef, { status: 'in_progress', startedAt: FieldValue.serverTimestamp() });
    const started = unique([...(wo.startedTechnicianIds ?? []), actor.uid]);
    tx.update(woRef, {
      status: 'in_progress',
      startedTechnicianIds: started,
      accessTechnicianIds: unique([...started, wo.activeTechnicianId]),
      bookingLinkExpiresAt: null,
      updatedAt: FieldValue.serverTimestamp(),
    });
    addEvent(tx, { type: 'VISIT_STARTED', message: `Munka megkezdve (${actor.name})`, actor: userActor(actor), workOrderId: v.workOrderId, siteId: v.siteId, customerId: v.customerId, visitId });
  });
  return { ok: true };
});

export const completeVisit = callable<
  { visitId: string; workDone: string; customerNote?: string; internalNote?: string; outcome: VisitOutcome; followupReason?: string },
  { workOrderStatus: string }
>(async (req) => {
  const actor = await requireUser(req, 'technician');
  const visitId = reqString(req.data?.visitId, 'kiszállás', 128);
  const workDone = reqString(req.data?.workDone, 'elvégzett munka', 4000);
  const customerNote = optString(req.data?.customerNote, 'ügyfélmegjegyzés', 2000) ?? '';
  const internalNote = optString(req.data?.internalNote, 'belső megjegyzés', 2000) ?? '';
  const outcome = req.data?.outcome;
  if (outcome !== 'done' && outcome !== 'followup_required') fail('VALIDATION', 'Válaszd ki az eredményt.');
  const followupReason = outcome === 'followup_required' ? reqString(req.data?.followupReason, 'további kiszállás oka', 1000) : '';

  const result = await db.runTransaction(async (tx) => {
    const vRef = col.visits().doc(visitId);
    const v = (await tx.get(vRef)).data();
    if (!v) fail('NOT_FOUND');
    if (v.technicianId !== actor.uid) fail('PERMISSION_DENIED');
    if (v.status !== 'in_progress') fail('INVALID_STATE');
    const woRef = col.workOrders().doc(v.workOrderId);
    const wo = (await tx.get(woRef)).data();
    if (!wo) fail('NOT_FOUND');
    tx.update(vRef, { status: 'completed', outcome, workDone, customerNote, internalNote, followupReason, finishedAt: FieldValue.serverTimestamp() });
    const nextStatus = outcome === 'done' ? 'completed' : 'unscheduled';
    tx.update(woRef, {
      status: nextStatus,
      activeVisitId: null,
      activeVisitStart: null,
      activeTechnicianId: null,
      activeTechnicianName: null,
      accessTechnicianIds: unique(wo.startedTechnicianIds ?? []),
      completedAt: outcome === 'done' ? FieldValue.serverTimestamp() : null,
      updatedAt: FieldValue.serverTimestamp(),
    });
    addEvent(tx, {
      type: 'VISIT_COMPLETED',
      message: `Kiszállás befejezve (${actor.name}): ${outcome === 'done' ? 'elvégezve' : 'további kiszállás szükséges'}`,
      actor: userActor(actor),
      workOrderId: v.workOrderId,
      siteId: v.siteId,
      customerId: v.customerId,
      visitId,
    });
    addEvent(tx, {
      type: outcome === 'done' ? 'WORK_ORDER_COMPLETED' : 'FOLLOWUP_REQUIRED',
      message: outcome === 'done' ? `Munkalap lezárva: ${wo.number}` : `További kiszállás szükséges: ${followupReason}. A munkalap újra ütemezésre vár.`,
      actor: userActor(actor),
      workOrderId: v.workOrderId,
      siteId: v.siteId,
      customerId: v.customerId,
      visitId,
    });
    return { workOrderId: v.workOrderId as string, nextStatus };
  });

  if (result.nextStatus === 'completed' && (await col.workOrders().doc(result.workOrderId).get()).data()?.snapshot?.contactEmail) {
    // A lezárási értesítő PDF-melléklettel (ügyfélpéldány). A tranzakció után készül.
    const { pdf, wo, filename } = await buildWorkOrderPdf(result.workOrderId, 'customer');
    await queueMail(null, {
      kind: 'work_order_completed',
      to: wo.snapshot.contactEmail,
      workOrderId: result.workOrderId,
      subject: `Munkalap lezárva – ${wo.number}`,
      paragraphs: [
        `Kedves ${wo.snapshot.contactName}!`,
        `Kollégánk elvégezte a(z) ${wo.number} számú munkát (${wo.snapshot.serviceName}, ${wo.snapshot.siteName}).`,
        'A lezárt munkalapot PDF formátumban csatoltuk.',
      ],
      facts: [
        ['Munkalap', wo.number],
        ['Lezárva', wo.completedAt ? formatDateTimeHu(wo.completedAt) : formatDateTimeHu(Date.now())],
      ],
      attachments: [{ filename, contentType: 'application/pdf', contentBase64: pdf.toString('base64') }],
    });
    await addEvent(null, {
      type: 'DOCUMENT_SENT',
      message: `Lezárt munkalap (PDF, ügyfélpéldány) elküldve: ${wo.snapshot.contactName} <${wo.snapshot.contactEmail}>`,
      actor: systemActor,
      workOrderId: result.workOrderId,
      siteId: wo.siteId,
      customerId: wo.customerId,
    });
  }
  return { workOrderStatus: result.nextStatus };
});

async function buildWorkOrderPdf(workOrderId: string, variant: PdfVariant) {
  const woSnap = await col.workOrders().doc(workOrderId).get();
  const w = woSnap.data();
  if (!w) fail('NOT_FOUND');
  const visitsSnap = await col.visits().where('workOrderId', '==', workOrderId).get();
  const visits: PdfVisit[] = visitsSnap.docs
    .map((d) => d.data())
    .map((v) => ({
      start: tsToMs(v.start),
      end: tsToMs(v.end),
      technicianName: v.technicianName,
      status: v.status,
      outcome: v.outcome,
      startedAt: v.startedAt ? tsToMs(v.startedAt) : null,
      finishedAt: v.finishedAt ? tsToMs(v.finishedAt) : null,
      workDone: v.workDone,
      customerNote: v.customerNote,
      internalNote: v.internalNote,
      followupReason: v.followupReason,
    }))
    .sort((a, b) => a.start - b.start);
  const wo: PdfWorkOrder & { siteId: string; customerId: string } = {
    number: w.number,
    status: w.status,
    snapshot: w.snapshot,
    completedAt: w.completedAt ? tsToMs(w.completedAt) : null,
    siteId: w.siteId,
    customerId: w.customerId,
  };
  const pdf = await renderPdf(buildPdfDefinition(wo, visits, variant, Date.now()));
  const filename = `munkalap-${w.number}${variant === 'internal' ? '-belso' : ''}.pdf`;
  return { pdf, wo, filename, data: w };
}

function canReadWorkOrder(actor: Actor, wo: Record<string, unknown>): boolean {
  if (actor.roles.includes('dispatcher')) return true;
  return actor.roles.includes('technician') && ((wo.accessTechnicianIds ?? []) as string[]).includes(actor.uid);
}

export const getWorkOrderPdf = callable<{ workOrderId: string; variant: PdfVariant }, { filename: string; contentBase64: string }>(async (req) => {
  const actor = await requireUser(req, 'dispatcher', 'technician');
  const workOrderId = reqString(req.data?.workOrderId, 'munkalap', 128);
  const variant: PdfVariant = req.data?.variant === 'internal' ? 'internal' : 'customer';
  const snap = await col.workOrders().doc(workOrderId).get();
  if (!snap.exists) fail('NOT_FOUND');
  if (!canReadWorkOrder(actor, snap.data()!)) fail('PERMISSION_DENIED');
  const { pdf, filename } = await buildWorkOrderPdf(workOrderId, variant);
  return { filename, contentBase64: pdf.toString('base64') };
});

