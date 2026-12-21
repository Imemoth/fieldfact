import { ROLES, type Role } from '../../shared/src/model';
import { ROLE_LABELS } from '../../shared/src/status';
import { EMAIL_RE } from '../../shared/src/text';
import { callable, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { lockTechnicians } from './lib/repo';
import { addEvent, userActor } from './lib/events';
import { createSetupLink, syncLoginAccount } from './lib/auth';
import { mailEnabled } from './lib/config';
import { FieldValue, col, db } from './lib/db';
import { queueMail } from './lib/mail';
import type { Transaction } from './lib/db';

const DEFAULT_HOURS = Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, [{ start: '08:00', end: '16:00' }]]));

function parseRoles(v: unknown): Role[] {
  if (!Array.isArray(v) || !v.length || v.some((r) => !ROLES.includes(r))) fail('VALIDATION', 'Legalább egy érvényes szerepkör szükséges.');
  return [...new Set(v as Role[])];
}

/** Munkatárs + technikusi profil létrehozása (meghívás, seed és create-admin közös útja). Belépési fiók a jelszó beállításakor jön létre. */
export async function createStaffAccount(input: { id?: string; email: string; displayName: string; roles: Role[] }): Promise<string> {
  const ref = input.id ? col.users().doc(input.id) : col.users().doc();
  await db.runTransaction(async (tx) => {
    tx.set(ref, { displayName: input.displayName, email: input.email || null, roles: input.roles, active: true, createdAt: FieldValue.serverTimestamp() });
    await syncTechnicianProfile(tx, ref.id, input.displayName, input.roles, true);
  });
  return ref.id;
}

async function syncTechnicianProfile(tx: Transaction, uid: string, displayName: string, roles: Role[], active: boolean) {
  const ref = col.technicians().doc(uid);
  const snap = await tx.get(ref);
  const isTechnician = roles.includes('technician');
  if (!snap.exists) {
    if (!isTechnician) return;
    tx.set(ref, { displayName, active, isTechnician, areaIds: [], skillIds: [], workingHours: DEFAULT_HOURS, absences: [], updatedAt: FieldValue.serverTimestamp() });
  } else {
    tx.update(ref, { displayName, active, isTechnician, updatedAt: FieldValue.serverTimestamp() });
  }
}

/** Levélküldés nélkül (éles, MiniCRM-mel) a jelszóbeállító linket az admin kapja meg, ő juttatja el. */
const linkForAdmin = (link: string) => (mailEnabled() ? {} : { setupLink: link });

export const inviteStaff = callable<{ email: string; displayName: string; roles: Role[] }, { uid: string; setupLink?: string }>(async (req) => {
  const actor = await requireUser(req, 'admin');
  const email = reqString(req.data?.email, 'e-mail', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) fail('VALIDATION', 'Érvénytelen e-mail-cím.');
  const displayName = reqString(req.data?.displayName, 'név', 120);
  const roles = parseRoles(req.data?.roles);
  if ((await col.users().where('email', '==', email).get()).size) fail('ALREADY_EXISTS');
  const uid = await createStaffAccount({ email, displayName, roles });
  const link = await createSetupLink(uid);
  await queueMail(null, {
    kind: 'staff_invite',
    to: email,
    subject: 'Meghívó a FieldFact rendszerbe',
    paragraphs: [
      `Kedves ${displayName}!`,
      `${actor.name} meghívott a FieldFact munkaszervezési rendszerbe.`,
      `Szerepkör(ök): ${roles.map((r) => ROLE_LABELS[r]).join(', ')}.`,
      'A belépéshez állítsd be a jelszavadat az alábbi linken.',
    ],
    action: { label: 'Jelszó beállítása', url: link },
  });
  await addEvent(null, { type: 'STAFF_INVITED', message: `Munkatárs meghívva: ${displayName} (${email}), szerepkör: ${roles.map((r) => ROLE_LABELS[r]).join(', ')}`, actor: userActor(actor), data: { uid } });
  return { uid, ...linkForAdmin(link) };
});

export const updateStaff = callable<{ uid: string; roles?: Role[]; active?: boolean; displayName?: string; email?: string }, { ok: true }>(async (req) => {
  const actor = await requireUser(req, 'admin');
  const uid = reqString(req.data?.uid, 'uid', 128);
  if (req.data.roles !== undefined) parseRoles(req.data.roles);
  const { cur, roles, active, displayName, email, curEmail } = await db.runTransaction(async (tx) => {
    const ref = col.users().doc(uid);
    const snap = await tx.get(ref);
    if (!snap.exists) fail('NOT_FOUND');
    const cur = snap.data()!;
    const roles = req.data.roles !== undefined ? parseRoles(req.data.roles) : (cur.roles as Role[]);
    const active = req.data.active !== undefined ? req.data.active === true : cur.active === true;
    const displayName = req.data.displayName !== undefined ? reqString(req.data.displayName, 'név', 120) : String(cur.displayName);
    const curEmail = String(cur.email ?? '');
    let email = curEmail;
    if (req.data.email !== undefined) {
      email = reqString(req.data.email, 'e-mail', 200).trim().toLowerCase();
      if (!EMAIL_RE.test(email)) fail('VALIDATION', 'Érvénytelen e-mail-cím.');
      if (email !== curEmail && (await tx.get(col.users().where('email', '==', email))).size) fail('ALREADY_EXISTS');
    }
    if (uid === actor.uid && (!active || !roles.includes('admin'))) fail('VALIDATION', 'A saját adminisztrátori jogodat nem veheted el, és magadat nem tilthatod le.');
    const losesTech = (cur.roles as Role[]).includes('technician') && (!roles.includes('technician') || !active);
    if (losesTech) {
      await lockTechnicians(tx, [uid]);
      const future = await tx.get(col.visits().where('technicianId', '==', uid).where('start', '>', new Date()));
      if (future.docs.some((d) => d.data().status === 'scheduled')) fail('HAS_FUTURE_VISITS');
    }
    tx.update(ref, { roles, active, displayName, email: email || null });
    await syncTechnicianProfile(tx, uid, displayName, roles, active);
    return { cur, roles, active, displayName, email, curEmail };
  });
  // A jogosultság a users sorból azonnal hat; a belépési fiók (tiltás, e-mail) ezután követi. Levél nem megy ki.
  if (cur.authUserId && (active !== cur.active || email !== curEmail)) await syncLoginAccount(cur.authUserId, { banned: !active, ...(email !== curEmail ? { email } : {}) });
  const changes: string[] = [];
  if (JSON.stringify(roles) !== JSON.stringify(cur.roles)) changes.push(`szerepkör: ${roles.map((r) => ROLE_LABELS[r]).join(', ')}`);
  if (active !== cur.active) changes.push(active ? 'hozzáférés engedélyezve' : 'hozzáférés letiltva');
  if (displayName !== cur.displayName) changes.push(`név: ${displayName}`);
  if (email !== curEmail) changes.push(`e-mail: ${email}`);
  await addEvent(null, { type: 'STAFF_UPDATED', message: `Munkatárs módosítva: ${displayName} – ${changes.join('; ') || 'nincs változás'}`, actor: userActor(actor), data: { uid } });
  return { ok: true };
});

export const resendInvite = callable<{ uid: string }, { ok: true; setupLink?: string }>(async (req) => {
  await requireUser(req, 'admin');
  const uid = reqString(req.data?.uid, 'uid', 128);
  const u = (await col.users().doc(uid).get()).data();
  if (!u) fail('NOT_FOUND');
  if (!u.email) fail('VALIDATION', 'Ehhez a munkatárshoz nincs e-mail-cím. Előbb add meg a szerkesztésnél: azzal tud majd belépni.');
  if (u.active !== true) fail('VALIDATION', 'Letiltott munkatársnak nem adható jelszóbeállító link.');
  const link = await createSetupLink(uid);
  await queueMail(null, {
    kind: 'staff_invite',
    to: u.email,
    subject: 'Jelszó beállítása – FieldFact',
    paragraphs: [`Kedves ${u.displayName}!`, 'Új jelszóbeállító linket kértek a FieldFact fiókodhoz.'],
    action: { label: 'Jelszó beállítása', url: link },
  });
  return { ok: true, ...linkForAdmin(link) };
});
