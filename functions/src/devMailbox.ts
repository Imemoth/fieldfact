/** Helyi levélnézet adatforrása – CSAK emulátorban működik (D-11). */
import { onRequest } from 'firebase-functions/v2/https';
import { REGION, col, isEmulator, tsToMs } from './lib/firebase';

export const devMailbox = onRequest({ region: REGION, cors: true }, async (req, res) => {
  if (!isEmulator()) {
    res.status(404).send('Not found');
    return;
  }
  const id = typeof req.query.id === 'string' ? req.query.id : null;
  if (id) {
    const d = await col.mail().doc(id).get();
    if (!d.exists) {
      res.status(404).json({ error: 'not found' });
      return;
    }
    const m = d.data()!;
    res.json({ id: d.id, ...m, message: undefined, createdAt: m.createdAt ? tsToMs(m.createdAt) : null });
    return;
  }
  const snap = await col.mail().orderBy('createdAt', 'desc').limit(200).get();
  res.json(
    snap.docs.map((d) => {
      const m = d.data();
      return {
        id: d.id,
        kind: m.kind,
        to: m.to,
        subject: m.subject,
        createdAt: m.createdAt ? tsToMs(m.createdAt) : null,
        workOrderId: m.workOrderId ?? null,
        attachments: (m.attachments ?? []).map((a: { filename: string }) => ({ filename: a.filename })),
      };
    }),
  );
});
