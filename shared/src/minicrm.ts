/**
 * MiniCRM Munkalap → FieldFact leképezés (tiszta, adatbázistól független logika).
 * Terv: docs/MINICRM-SYNC.md. Irány: csak MiniCRM → FieldFact.
 *
 * Adatvédelmi szabály (felhasználói döntés, 2026-12-19): személyes adat nem kerül át.
 * Ezért NEM vesszük át: a teendő szabad szöveges megjegyzését (Comment), a kapcsolattartót,
 * telefonszámot, e-mail-címet, magánszemély ügyfél nevét és a munkalap nevét (gyakran
 * személynevet tartalmaz). A munkához szükséges technikai adatok és a munkavégzés címe átkerül.
 */
import type { LocalDate, LocalTime } from './model';
import { zonedMs } from './time';

export const MINICRM_CATEGORY_ID = '71';
/** Szinkronizált adatlap-státuszok: 3615 = „Telepítőhöz rendelve”. */
export const MINICRM_SYNC_STATUS_IDS: readonly string[] = ['3615'];
export const MINICRM_STATUS_LABELS: Record<string, string> = { '3615': 'Telepítőhöz rendelve' };

/** Terepi teendőtípusok (ToDo Type id → név). Az adminisztratív típusok kimaradnak. */
export const MINICRM_FIELD_TODO_TYPES: Record<string, string> = {
  '584': 'Szerelés',
  '1049': 'Telepítés',
  '827': 'Javítás',
  '828': 'Garanciális javítás',
  '826': 'Karbantartás',
  '871': 'Ügyeletrekötés, kiegészítés',
  '1104': 'Liftes munkalap',
  '1069': '4G eszközcsere',
};
const DEFAULT_DURATION_MIN = 120;
const MIN_DURATION = 15;
const MAX_DURATION = 600;

export type MiniCrmValue = string | number | null | undefined;
export interface MiniCrmProject {
  Id: MiniCrmValue;
  CategoryId?: MiniCrmValue;
  StatusId?: MiniCrmValue;
  Deleted?: MiniCrmValue;
  ContactId?: MiniCrmValue;
  UserId?: MiniCrmValue;
  Serial_Number?: MiniCrmValue;
  Tema7?: MiniCrmValue;
  IngatlanCime?: MiniCrmValue;
  KozpontTipusa2?: MiniCrmValue;
  FelszereltBerendezes?: MiniCrmValue;
  ElvegzendoMunka?: MiniCrmValue;
  MunkaTipusa?: MiniCrmValue;
  EddigKellMegvalosulnia?: MiniCrmValue;
  [k: string]: unknown;
}
export interface MiniCrmTodo {
  Id: MiniCrmValue;
  Status?: MiniCrmValue;
  Deadline?: MiniCrmValue;
  UserId?: MiniCrmValue;
  Type?: MiniCrmValue;
  Duration?: MiniCrmValue;
  [k: string]: unknown;
}
export interface MiniCrmContact {
  Id?: MiniCrmValue;
  Type?: MiniCrmValue;
  Name?: MiniCrmValue;
}

const s = (v: unknown): string => (v === null || v === undefined ? '' : String(v)).trim();
/** Névvel történő párosításhoz: kisbetű, NFC, egyszeres szóközök. */
export const pairingNameKey = (v: string) => `name:${v.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('hu')}`;

// ---------- azonosítók ----------
export const workOrderDocId = (projectId: string, todoId: string) => `minicrm_${MINICRM_CATEGORY_ID}_${projectId}_${todoId}`;
export const customerDocId = (contactId: string) => `minicrm_c_${contactId || 'ismeretlen'}`;
export const serviceDocId = (typeId: string) => `minicrm_t_${typeId}`;
export function siteDocId(contactId: string, address: string): string {
  return `minicrm_s_${contactId || 'ismeretlen'}_${fnv1a(normalizeAddress(address))}`;
}
export const projectUrl = (baseUrl: string, systemId: string, projectId: string) =>
  `${baseUrl.replace(/\/$/, '')}/${systemId}/#Project-${MINICRM_CATEGORY_ID}/${projectId}`;

/** Rövid, determinisztikus hash (FNV-1a 32 bit, hex). Nem kriptográfiai. */
export function fnv1a(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}
const normalizeAddress = (a: string) => a.toLowerCase().replace(/[\s.,]+/g, ' ').trim();

// ---------- mezők ----------
export function inSyncScope(project: Pick<MiniCrmProject, 'CategoryId' | 'StatusId'>): boolean {
  const cat = s(project.CategoryId);
  return (cat === '' || cat === MINICRM_CATEGORY_ID) && MINICRM_SYNC_STATUS_IDS.includes(s(project.StatusId));
}

/** Teendőtípus id vagy név alapján (az API egyes végpontjai nevet adnak vissza). */
export function resolveTodoType(type: MiniCrmValue): { id: string; name: string } | null {
  const t = s(type);
  if (!t) return null;
  if (MINICRM_FIELD_TODO_TYPES[t]) return { id: t, name: MINICRM_FIELD_TODO_TYPES[t] };
  const hit = Object.entries(MINICRM_FIELD_TODO_TYPES).find(([, n]) => n.toLowerCase() === t.toLowerCase());
  return hit ? { id: hit[0], name: hit[1] } : null;
}

/** Típus nélküli nyitott teendő is terepi munkának számít (a telepítő és az időpont megmarad); ismeretlen/adminisztratív típus nem. */
export const UNTYPED_TODO = { id: 'tipus-nelkul', name: 'Teendő (típus nélkül)' } as const;
export function fieldTodoType(type: MiniCrmValue): { id: string; name: string } | null {
  return s(type) ? resolveTodoType(type) : { ...UNTYPED_TODO };
}

export function isOpenTodo(todo: MiniCrmTodo): boolean {
  const st = s(todo.Status).toLowerCase();
  return st === '' || st === 'open' || st === 'nyitott';
}

export interface ParsedAddress {
  postalCode: string;
  city: string;
  street: string;
}
/** "7621 Pécs, Papnövelde utca 1-3" → irsz., település, utca. Hiányos címnél üres részek. */
export function parseAddress(raw: MiniCrmValue): ParsedAddress {
  const a = s(raw).replace(/\s+/g, ' ');
  const m = a.match(/^([1-9]\d{3})\s*,?\s*([^,]+?)\s*,\s*(.+)$/) ?? a.match(/^([1-9]\d{3})\s+(\S+)\s+(.+)$/);
  if (m) return { postalCode: m[1], city: m[2].trim(), street: m[3].trim() };
  const pc = a.match(/\b([1-9]\d{3})\b/);
  return { postalCode: pc ? pc[1] : '', city: '', street: a };
}

export interface ParsedDeadline {
  date: LocalDate;
  time: LocalTime;
  /** 23:59-es (vagy idő nélküli) határidő: csak határnap, nincs konkrét időpont. */
  dateOnly: boolean;
}
export function parseDeadline(raw: MiniCrmValue): ParsedDeadline | null {
  const m = s(raw).match(/^(\d{4}-\d{2}-\d{2})(?:[ T](\d{2}):(\d{2}))?/);
  if (!m || m[1].startsWith('0000')) return null;
  const time = m[2] ? `${m[2]}:${m[3]}` : '23:59';
  return { date: m[1], time, dateOnly: time === '23:59' || !m[2] };
}

export function todoDuration(todo: MiniCrmTodo): number {
  const d = Number(s(todo.Duration));
  if (!Number.isFinite(d) || d <= 0) return DEFAULT_DURATION_MIN;
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(d)));
}

/** Ügyfél megjelenített neve: cégnév és – a felhasználó 2026-12-21-i döntése szerint – magánszemély neve is átkerül.
 *  Elérhetőség (telefon, e-mail) és a teendő megjegyzése továbbra sem. */
export function customerDisplayName(contact: MiniCrmContact | null, contactId: string): string {
  const name = s(contact?.Name).replace(/\s+/g, ' ').trim();
  if (name) return name.slice(0, 160);
  return `Ismeretlen ügyfél (MiniCRM #${contactId || '?'})`;
}

// ---------- leképezés ----------
export interface TechnicianRef {
  id: string;
  name: string;
}
export interface SyncedJob {
  workOrderId: string;
  projectId: string;
  todoId: string;
  todoType: { id: string; name: string };
  customer: { id: string; name: string };
  site: { id: string; name: string; postalCode: string; city: string; street: string; accessNotes: string };
  service: { id: string; name: string; durationMinutes: number };
  title: string;
  description: string;
  minicrmUserId: string;
  technician: TechnicianRef | null;
  /** Konkrét időpont; null, ha csak határnap van vagy nincs párosított telepítő. */
  schedule: { start: number; end: number } | null;
  deadlineDate: LocalDate | null;
  hash: string;
}

export interface MapContext {
  contact: MiniCrmContact | null;
  /** Teendő UserId → FieldFact technikus (párosítás). */
  technicianFor: (minicrmUserId: string) => TechnicianRef | null;
  minicrmUrl: string;
}

/** A munkalap „Munka típusa” többválasztós mezője (bitmaszk) – MiniCRM 71-es kategória. */
export const MINICRM_WORK_TYPES: [number, string][] = [
  [1, 'Új telepítés'], [2, 'Kiegészítés'], [4, 'Garanciális javítás (jótállás)'], [8, 'Karbantartás Budapest'],
  [16, 'Javítás'], [32, 'Programozás'], [64, 'Akkucsere'], [128, 'Ügyeletre kötés'], [256, 'Központ Csere'],
  [512, 'Ügyeleti telefon'], [1024, 'Karbantartás Pécs'], [2048, '4G GSM csere'],
];
/** Munkatípus(ok) olvasható neve: bitmaszk számként vagy szövegként (egyes végpontok nevet adnak). */
export function workTypeLabel(raw: MiniCrmValue): string {
  const v = s(raw);
  if (!v || v === '0') return '';
  if (/^\d+$/.test(v)) {
    const n = Number(v);
    return MINICRM_WORK_TYPES.filter(([bit]) => (n & bit) !== 0).map(([, name]) => name).join(', ');
  }
  return v.slice(0, 120);
}

/** Nyitott terepi teendő nélküli munkalap: kiosztatlan munkarendelés (technikus és időpont nélkül). */
export const NO_TODO_ID = '0';
export const NO_TODO_TYPE = { id: 'nincs-teendo', name: 'Kiosztatlan munkalap' } as const;

export function mapTodo(project: MiniCrmProject, todo: MiniCrmTodo, ctx: MapContext): SyncedJob | null {
  const projectId = s(project.Id);
  const todoId = s(todo.Id);
  const type = fieldTodoType(todo.Type);
  if (!projectId || !todoId || !type || !isOpenTodo(todo)) return null;
  return buildJob(project, todo, { ...type }, ctx);
}

/** A munkalap a FieldFactben akkor is megjelenik, ha nincs nyitott terepi teendője (a felhasználó kérése). */
export function mapProjectWithoutTodo(project: MiniCrmProject, ctx: MapContext): SyncedJob | null {
  if (!s(project.Id)) return null;
  return buildJob(project, { Id: NO_TODO_ID, Status: 'Open' }, { ...NO_TODO_TYPE }, ctx);
}

function buildJob(project: MiniCrmProject, todo: MiniCrmTodo, type: { id: string; name: string }, ctx: MapContext): SyncedJob {
  const projectId = s(project.Id);
  const todoId = s(todo.Id);
  const contactId = s(project.ContactId);
  const address = s(project.IngatlanCime);
  const addr = parseAddress(address);
  const serial = s(project.Serial_Number);
  const belaz = s(project.Tema7);
  const userId = s(todo.UserId);
  // Az éles MiniCRM-API a teendő UserId mezőjében a felhasználó NEVÉT adja, nem a számát: mindkettővel párosítunk.
  const technician = userId ? ctx.technicianFor(userId) : null;
  const deadline = parseDeadline(todo.Deadline);
  const duration = todoDuration(todo);
  let schedule: SyncedJob['schedule'] = null;
  if (technician && deadline && !deadline.dateOnly) {
    const start = zonedMs(deadline.date, deadline.time);
    schedule = { start, end: start + duration * 60_000 };
  }
  const siteName = [belaz ? `Belaz ${belaz}` : '', address || 'Cím nélkül (MiniCRM)'].filter(Boolean).join(' – ').slice(0, 160);
  const work = workTypeLabel(project.MunkaTipusa);
  const facts: [string, string][] = [
    ['MiniCRM munkalap', `#${projectId}${serial ? ` (${serial})` : ''}`],
    ['Munkatípus', work],
    ['Teendő', todoId === NO_TODO_ID ? 'nincs nyitott terepi teendő' : `${type.name} (#${todoId})`],
    ['Témaszám / Belaz', belaz],
    ['Központ típusa', s(project.KozpontTipusa2)],
    ['Felszerelt berendezés', s(project.FelszereltBerendezes)],
    ['Határnap', deadline ? deadline.date : ''],
    ['Részletek', ctx.minicrmUrl],
  ];
  const description = facts
    .filter(([, v]) => v)
    .map(([k, v]) => `${k}: ${v}`)
    .join('\n')
    .slice(0, 4000);
  const job: Omit<SyncedJob, 'hash'> = {
    workOrderId: workOrderDocId(projectId, todoId),
    projectId,
    todoId,
    todoType: type,
    customer: { id: customerDocId(contactId), name: customerDisplayName(ctx.contact, contactId) },
    site: {
      id: siteDocId(contactId, address),
      name: siteName,
      postalCode: addr.postalCode,
      city: addr.city,
      street: addr.street,
      accessNotes: belaz ? `Belaz: ${belaz}` : '',
    },
    service: work
      ? { id: serviceDocId(`mt_${fnv1a(work)}`), name: work, durationMinutes: duration }
      : { id: serviceDocId(type.id), name: `MiniCRM: ${type.name}`, durationMinutes: duration },
    title: `${work || type.name} – ${serial || `MiniCRM #${projectId}`}`,
    description,
    minicrmUserId: userId,
    technician,
    schedule,
    deadlineDate: deadline?.date ?? null,
  };
  return { ...job, hash: fnv1a(JSON.stringify(job)) };
}

// ---------- döntés ----------
export type ExistingStatus = 'unscheduled' | 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export interface ExistingSynced {
  status: ExistingStatus;
  hash: string;
}
export type UpsertAction = 'create' | 'update' | 'unchanged' | 'locked';
/** Elkezdett / lezárt munkát a szinkron nem ír felül (a terepen történtek az irányadók). */
export function planUpsert(existing: ExistingSynced | null, job: SyncedJob): UpsertAction {
  if (!existing) return 'create';
  if (existing.status === 'in_progress' || existing.status === 'completed') return 'locked';
  if (existing.status === 'cancelled') return 'update'; // újra nyitott teendő → visszaállítjuk
  return existing.hash === job.hash ? 'unchanged' : 'update';
}
export type CloseAction = 'cancel' | 'locked' | 'noop';
/** A teendő már nem nyitott vagy az adatlap kikerült a hatókörből. */
export function planClose(existing: Pick<ExistingSynced, 'status'>): CloseAction {
  if (existing.status === 'unscheduled' || existing.status === 'scheduled') return 'cancel';
  if (existing.status === 'in_progress') return 'locked';
  return 'noop';
}

export interface PairingRow {
  minicrmUserId: string;
  name: string;
  email: string;
}
export interface PairingTechnician {
  id: string;
  displayName: string;
  email?: string;
}
/** Párosítási javaslat: e-mail-egyezés, különben ékezet- és kisbetű-független névegyezés. */
export function suggestPairing(rows: PairingRow[], techs: PairingTechnician[]): { row: PairingRow; technicianId: string | null; by: 'email' | 'name' | null }[] {
  const norm = (x: string) => x.normalize('NFD').replace(/\p{Diacritic}/gu, '').toLowerCase().replace(/\s+/g, ' ').trim();
  return rows.map((row) => {
    const byEmail = row.email ? techs.find((t) => t.email && t.email.toLowerCase() === row.email.toLowerCase()) : undefined;
    if (byEmail) return { row, technicianId: byEmail.id, by: 'email' as const };
    const byName = techs.filter((t) => norm(t.displayName) === norm(row.name));
    if (byName.length === 1) return { row, technicianId: byName[0].id, by: 'name' as const };
    return { row, technicianId: null, by: null };
  });
}

/** Törölt MiniCRM adatlap (az R3 API a törölteket is listázza, Deleted = 1). */
export function isDeletedProject(p: { Deleted?: MiniCrmValue } | null | undefined): boolean {
  return String(p?.Deleted ?? '0').trim() === '1';
}
