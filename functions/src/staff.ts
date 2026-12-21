import { ROLES, type Role } from '../../shared/src/model';
import { ROLE_LABELS } from '../../shared/src/status';
import { EMAIL_RE } from '../../shared/src/text';
import { callable, reqString, requireUser } from './lib/callable';
import { fail } from './lib/errors';
import { addEvent, userActor } from './lib/events';
import { FieldValue, Timestamp, appBaseUrl, auth, col, mailEnabled } from './lib/firebase';
import { invalidatePairings } from './lib/listIndex';
import { queueMail } from './lib/mail';

const DEFAULT_HOURS = Object.fromEntries(['1', '2', '3', '4', '5'].map((d) => [d, [{ start: '08:00', end: '16:00' }]]));

function parseRoles(v: unknown): Role[] {
  if (!Array.isArray(v) || !v.length || v.some((r) => !ROLES.includes(r))) fail('VALIDATION', 'Legalább egy érvényes szerepkör szükséges.');
  return [...new Set(v as Role[])];
}

/** Jelszóbeállító link a saját oldalunkra (D-09). */
export async function passwordSetupLink(email: string): Promise<string> {
  const raw = await auth.generatePasswordResetLink(email);
  const oob = new URL(raw).searchParams.get('oobCode');
  if (!oob) throw new Error('oobCode hiányzik');
  return `${appBaseUrl()}/jelszo-beallitas?oobCode=${encodeURIComponent(oob)}`;
}

/** Felhasználó + profil létrehozása (meghívás és seed / create-admin közös útja). */
export async function createStaffAccount(input: { email: string; displayName: string; roles: Role[]; password?: string }) {
  const user = await auth.createUser({ email: input.email, displayName: input.displayName, password: input.password, emailVerified: false });
  await auth.setCustomUserClaims(user.uid, { roles: input.roles });
  await col.users().doc(user.uid).set({
    displayName: input.displayName,
    email: input.email,
    roles: input.roles,
    active: true,
    createdAt: FieldValue.serverTimestamp(),
  });
  await syncTechnicianProfile(user.uid, input.displayName, input.roles, true);
  return user.uid;
}

async function syncTechnicianProfile(uid: string, displayName: string, roles: Role[], active: boolean) {
  const ref = col.technicians().doc(uid);
  const snap = await ref.get();
  const isTechnician = roles.includes('technician');
  if (!snap.exists) {
    if (!isTechnician) return;
    await ref.set({ displayName, active, isTechnician, areaIds: [], skillIds: [], workingHours: DEFAULT_HOURS, absences: [], updatedAt: FieldValue.serverTimestamp() });
  } else {
    await ref.update({ displayName, active, isTechnician, updatedAt: FieldValue.serverTimestamp() });
  }
  await invalidatePairings();
}

/** Levélküldés nélkül (éles, MiniCRM-mel) a jelszóbeállító linket az admin kapja meg, ő juttatja el. */
const linkForAdmin = (link: string) => (mailEnabled() ? {} : { setupLink: link });

export const inviteStaff = callable<{ email: string; displayName: string; roles: Role[] }, { uid: string; setupLink?: string }>(async (req) => {
  const actor = await requireUser(req, 'admin');
  const email = reqString(req.data?.email, 'e-mail', 200).toLowerCase();
  if (!EMAIL_RE.test(email)) fail('VALIDATION', 'Érvénytelen e-mail-cím.');
  const displayName = reqString(req.data?.displayName, 'név', 120);
  const roles = parseRoles(req.data?.roles);
  try {
    await auth.getUserByEmail(email);
    fail('ALREADY_EXISTS');
  } catch (e: unknown) {
    if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
  }
  const uid = await createStaffAccount({ email, displayName, roles });
  const link = await passwordSetupLink(email);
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
  const ref = col.users().doc(uid);
  const snap = await ref.get();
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
    if (email !== curEmail) {
      try {
        const other = await auth.getUserByEmail(email);
        if (other.uid !== uid) fail('ALREADY_EXISTS');
      } catch (e: unknown) {
        if ((e as { code?: string }).code !== 'auth/user-not-found') throw e;
      }
    }
  }
  if (uid === actor.uid && (!active || !roles.includes('admin'))) fail('VALIDATION', 'A saját adminisztrátori jogodat nem veheted el, és magadat nem tilthatod le.');

  const losesTech = (cur.roles as Role[]).includes('technician') && (!roles.includes('technician') || !active);
  if (losesTech) {
    const future = await col.visits().where('technicianId', '==', uid).where('start', '>', Timestamp.now()).get();
    if (future.docs.some((d) => d.data().status === 'scheduled')) fail('HAS_FUTURE_VISITS');
  }
  // Az e-mail-cím módosítása levelet nem küld (a Firebase Admin SDK csak átírja).
  await auth.updateUser(uid, { disabled: !active, displayName, ...(email && email !== curEmail ? { email } : {}) });
  await auth.setCustomUserClaims(uid, active ? { roles } : { roles: [] });
  await auth.revokeRefreshTokens(uid);
  await ref.update({ roles, active, displayName, email });
  await syncTechnicianProfile(uid, displayName, roles, active);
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
  const link = await passwordSetupLink(u.email);
  await queueMail(null, {
    kind: 'staff_invite',
    to: u.email,
    subject: 'Jelszó beállítása – FieldFact',
    paragraphs: [`Kedves ${u.displayName}!`, 'Új jelszóbeállító linket kértek a FieldFact fiókodhoz.'],
    action: { label: 'Jelszó beállítása', url: link },
  });
  return { ok: true, ...linkForAdmin(link) };
});
