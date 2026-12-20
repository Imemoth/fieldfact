import type { Transaction } from 'firebase-admin/firestore';
import { FieldValue, col, mailEnabled } from './firebase';

export interface MailInput {
  kind: string;
  to: string;
  subject: string;
  /** Bekezdések (egyszerű szöveg). */
  paragraphs: string[];
  /** Opcionális kiemelt gomb. */
  action?: { label: string; url: string };
  /** Kulcs–érték összefoglaló táblázat. */
  facts?: [string, string][];
  workOrderId?: string;
  attachments?: { filename: string; contentType: string; contentBase64: string }[];
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

export function renderMail(m: MailInput): { text: string; html: string } {
  const facts = m.facts ?? [];
  const text = [
    ...m.paragraphs,
    ...(facts.length ? ['', ...facts.map(([k, v]) => `${k}: ${v}`)] : []),
    ...(m.action ? ['', `${m.action.label}: ${m.action.url}`] : []),
    '',
    'FieldFact Demo Szerviz Kft. – ez egy automatikus értesítés (helyi tesztkörnyezet).',
  ].join('\n');
  const html = `<!doctype html><html lang="hu"><body style="margin:0;background:#F8FAFC;font-family:Arial,Helvetica,sans-serif;color:#102B30">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:24px">
<table role="presentation" width="560" cellpadding="0" cellspacing="0" style="background:#fff;border-radius:12px;overflow:hidden;border:1px solid #d5e3e5">
<tr><td style="background:#102B30;padding:18px 24px;color:#5EEAD4;font-size:20px;font-weight:bold">FieldFact</td></tr>
<tr><td style="padding:24px;font-size:15px;line-height:1.5">
${m.paragraphs.map((p) => `<p style="margin:0 0 12px">${esc(p)}</p>`).join('')}
${facts.length ? `<table cellpadding="6" style="border-collapse:collapse;margin:8px 0 16px">${facts.map(([k, v]) => `<tr><td style="color:#4b6468">${esc(k)}</td><td style="font-weight:bold">${esc(v)}</td></tr>`).join('')}</table>` : ''}
${m.action ? `<p style="margin:20px 0"><a href="${esc(m.action.url)}" style="background:#5EEAD4;color:#102B30;padding:12px 20px;border-radius:8px;text-decoration:none;font-weight:bold">${esc(m.action.label)}</a></p><p style="font-size:12px;color:#4b6468;word-break:break-all">${esc(m.action.url)}</p>` : ''}
</td></tr>
<tr><td style="padding:16px 24px;font-size:12px;color:#4b6468;border-top:1px solid #e2ecee">FieldFact Demo Szerviz Kft. – automatikus értesítés (helyi tesztkörnyezet)</td></tr>
</table></td></tr></table></body></html>`;
  return { text, html };
}

/** Levél sorba állítása a `mail` kollekcióba (D-11). */
export function queueMail(tx: Transaction | null, m: MailInput): void | Promise<unknown> {
  // Címzett nélkül nincs levél (pl. MiniCRM-ből szinkronizált munka: személyes adat nem kerül át).
  if (!m.to) return;
  // Éles (Netlify) üzemben a levelezés a MiniCRM-ből megy: nincs levélsor (MAIL_ENABLED).
  if (!mailEnabled()) return;
  const { text, html } = renderMail(m);
  const doc: Record<string, unknown> = {
    kind: m.kind,
    to: m.to,
    subject: m.subject,
    text,
    html,
    // A "Trigger Email" bővítmény által várt szerkezet is (élesítéshez):
    message: { subject: m.subject, text, html },
    createdAt: FieldValue.serverTimestamp(),
  };
  if (m.workOrderId) doc.workOrderId = m.workOrderId;
  if (m.attachments) doc.attachments = m.attachments;
  const ref = col.mail().doc();
  if (tx) {
    tx.set(ref, doc);
    return;
  }
  return ref.set(doc);
}
