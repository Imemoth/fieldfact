/** Helyi levélnézet adatforrása – CSAK a helyi fejlesztői szerveren működik (D-11). */
import { isLocal } from './lib/config';
import { col, tsToMs } from './lib/db';

export async function devMailbox(id: string | null): Promise<{ status: number; body: unknown }> {
  if (!isLocal()) return { status: 404, body: { error: 'not found' } };
  const summary = (docId: string, m: Record<string, unknown>) => ({ id: docId, kind: m.kind, to: m.to, subject: m.subject, createdAt: m.createdAt ? tsToMs(m.createdAt) : null, workOrderId: m.workOrderId ?? null });
  if (id) {
    const d = await col.mail().doc(id).get();
    const m = d.data();
    if (!m) return { status: 404, body: { error: 'not found' } };
    return { status: 200, body: { ...summary(d.id, m), text: m.text, html: m.html, attachments: m.attachments ?? [] } };
  }
  const snap = await col.mail().orderBy('createdAt', 'desc').limit(200).get();
  return {
    status: 200,
    body: snap.docs.map((d) => ({ ...summary(d.id, d.data()), attachments: ((d.data().attachments ?? []) as { filename: string }[]).map((a) => ({ filename: a.filename })) })),
  };
}
