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
  MainContactId?: MiniCrmValue;
  UserId?: MiniCrmValue;
  Serial_Number?: MiniCrmValue;
  Tema7?: MiniCrmValue;
  IngatlanCime?: MiniCrmValue;
  KozpontTipusa2?: MiniCrmValue;
  FelszereltBerendezes?: MiniCrmValue;
  ElvegzendoMunka?: MiniCrmValue;
  MunkaTipusa?: MiniCrmValue;
  EddigKellMegvalosulnia?: MiniCrmValue;
  /** „A munka állapota”: 7802 = Befejezett, 8889 / 8894 = Árazás az irodában. */
  AMunkaAllapota?: MiniCrmValue;
  /** Érkezés / Távozás (a telepítő tölti ki). */
  KarbantartasKezdete?: MiniCrmValue;
  KarbantartasBefejezese?: MiniCrmValue;
  /** „Munkát végző neve” (a MiniCRM mezőneve elírt). */
  MunjkatVegzoNeve?: MiniCrmValue;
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
  LastName?: MiniCrmValue;
  FirstName?: MiniCrmValue;
  /** Magánszemély (kapcsolattartó) cége. */
  BusinessId?: MiniCrmValue;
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
/** Irányítószám nélkül rögzített címekhez: a település általános irányítószáma (a területek szerinti kiosztáshoz elég). */
const CITY_POSTAL_CODES: Record<string, string> = {
  baja: '6500', beremend: '7827', debrecen: '4000', győr: '9000', göd: '2131', igal: '7275', kaposszekcső: '7361', kaposvár: '7400', kecskemét: '6000', miskolc: '3500',
  nagykanizsa: '8800', nyíregyháza: '4400', páty: '2071', pécs: '7600', sellye: '7960', siófok: '8600', szeged: '6700', székesfehérvár: '8000', szigetszentmiklós: '2310',
  szigetvár: '7900', szombathely: '9700', veszprém: '8200', villány: '7773', zalaegerszeg: '8900',
};
const CITY = String.raw`\p{Lu}[\p{L}-]+`;
const tidyStreet = (v: string) => v.replace(/\s*,(?:\s*,)+/g, ',').replace(/\s+,/g, ',').replace(/^[\s,.]+|[\s,]+$/g, '');

/** A MiniCRM szabadon írt címmezője: „7621 Pécs, X utca 1”, „Magyarország, 1028 Budapest, X utca 5”, „X utca 1. 8060 Mór”, „Pécs, X u. 3”. */
export function parseAddress(raw: MiniCrmValue): ParsedAddress {
  const a = s(raw).replace(/\s+/g, ' ').replace(/^Magyarország[\s,]+/i, '');
  const simple = a.match(/^([1-9]\d{3})\s*,?\s*([^,\d]+?)\s*,\s*(.+)$/) ?? a.match(/^([1-9]\d{3})\s+(\S+)\s+(.+)$/);
  // „1034, Budapest, Budapest, San Marco utca, , 23.,”: a település kétszer is szerepelhet.
  if (simple && /^\p{L}/u.test(simple[2])) return { postalCode: simple[1], city: simple[2].trim(), street: tidyStreet(stripCity(simple[3], simple[2].trim())) };

  const at = a.match(/(?<![\d/-])([1-9]\d{3})(?![\d/-])/);
  if (at) {
    const code = at[1];
    const before = a.slice(0, at.index).replace(/[\s,]+$/, '');
    const after = a.slice(at.index! + 4).replace(/^[\s,.]+/, '');
    if (code.startsWith('1')) {
      return { postalCode: code, city: 'Budapest', street: withPrefix(stripCity(before, 'Budapest'), stripCity(after, 'Budapest')) };
    }
    const m = after.match(new RegExp(`^(${CITY})(?=$|[\\s,])[\\s,]*(.*)$`, 'u'));
    if (m) return { postalCode: code, city: m[1], street: withPrefix(before, m[2]) };
    return { postalCode: code, city: '', street: a };
  }
  // „204, Budapest, Lázár utca 87”: az irányítószám kezdő 1-ese hiányzik.
  const cut = a.match(/^([0-2]\d{2})[\s,]+Budapest(?!\p{L})(.*)$/u);
  if (cut) return { postalCode: `1${cut[1]}`, city: 'Budapest', street: tidyStreet(stripCity(cut[2], 'Budapest')) };
  // Irányítószám nélkül: csak akkor bontjuk, ha a cím ismert településsel kezdődik (és nem utcanév, pl. „Pécsi út”).
  const first = a.match(/^(?:\d{3}[\s,]+)?([\p{L}-]+)(?=$|[\s,])[\s,]*(.*)$/u);
  const known = first && CITY_POSTAL_CODES[first[1].toLocaleLowerCase('hu')];
  if (known) {
    const lower = first[1].toLocaleLowerCase('hu');
    return { postalCode: known, city: lower[0].toLocaleUpperCase('hu') + lower.slice(1), street: tidyStreet(first[2]) };
  }
  return { postalCode: '', city: '', street: a };
}
/** Az irányítószám elé írt rész: „X utca 17 1106 Budapest” esetén maga az utca, „Áruház 46 1117 Budapest Y út 17” esetén megnevezés. */
function withPrefix(before: string, street: string): string {
  const [b, st] = [tidyStreet(before), tidyStreet(street)];
  return st && b ? `${st} (${b})` : st || b;
}
function stripCity(street: string, city: string): string {
  let out = street.replace(/^[\s,.]+/, '');
  while (new RegExp(`^${city}(?![\\p{L}-])`, 'iu').test(out)) out = out.slice(city.length).replace(/^[\s,.]+/, '');
  return out;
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

export function todoDuration(todo: MiniCrmTodo, fallback = DEFAULT_DURATION_MIN): number {
  const given = Number(s(todo.Duration));
  const d = Number.isFinite(given) && given > 0 ? given : fallback;
  return Math.min(MAX_DURATION, Math.max(MIN_DURATION, Math.round(d)));
}

/** Kinek a neve az ügyfélnév: a munkalap fő ügyfele (cég), ha nincs, a munkalaphoz rendelt kapcsolat. */
export const customerContactId = (project: MiniCrmProject): string => {
  const main = s(project.MainContactId);
  return main && main !== '0' ? main : s(project.ContactId);
};
/** Ügyfél megjelenített neve: cégnév és – a felhasználó 2026-12-21-i döntése szerint – magánszemély neve is átkerül.
 *  Elérhetőség (telefon, e-mail) és a teendő megjegyzése továbbra sem. */
export function customerDisplayName(contact: MiniCrmContact | null, contactId: string): string {
  // Cégnél a Name, magánszemélynél a LastName + FirstName mező van kitöltve.
  const name = (s(contact?.Name) || `${s(contact?.LastName)} ${s(contact?.FirstName)}`).replace(/\s+/g, ' ').trim();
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
  /** A munka típusai külön-külön (egy munkán több is lehet). */
  services: WorkService[];
  /** A munka egésze: az első típus azonosítója, az összes típus neve, összesített idő, pufferből a legnagyobb, minden kompetencia. */
  service: { id: string; name: string; durationMinutes: number; travelBufferMinutes: number; requiredSkillIds: string[] };
  title: string;
  description: string;
  minicrmUserId: string;
  technician: TechnicianRef | null;
  /** Konkrét időpont; null, ha csak határnap van vagy nincs párosított telepítő. */
  schedule: { start: number; end: number } | null;
  deadlineDate: LocalDate | null;
  hash: string;
}

export interface WorkService {
  id: string;
  name: string;
}
/** Egy munkatípus szabályai a FieldFact beállításaiból (Rendszerbeállítások → Szolgáltatások). */
export interface ServiceRules {
  durationMinutes: number;
  travelBufferMinutes: number;
  requiredSkillIds: string[];
}

export interface MapContext {
  /** Munkatípus → szabályok; hiányzó típusnál az alapértékek. */
  rulesFor?: (serviceId: string) => ServiceRules | undefined;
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
  return v.slice(0, 400);
}

/**
 * A FieldFact munkatípusai: mindenből egy (a felhasználó kérése, 2026-12-22). Összevont típus („Akkucsere, Javítás”) nem jön
 * létre, az ilyen munka több külön típust kap. `work`: a „Munka típusa” mező értékei, `todo`: teendőtípus, ha a mező üres.
 */
const SERVICE_DEFS: { key: string; name: string; work: string[]; todo: string[] }[] = [
  { key: 'uj_telepites', name: 'Új telepítés', work: ['Új telepítés'], todo: ['1049'] },
  { key: 'kiegeszites', name: 'Kiegészítés', work: ['Kiegészítés'], todo: ['871'] },
  { key: 'javitas', name: 'Javítás', work: ['Javítás'], todo: ['827'] },
  { key: 'garancialis_javitas', name: 'Garanciális javítás', work: ['Garanciális javítás (jótállás)'], todo: ['828'] },
  { key: 'karbantartas', name: 'Karbantartás', work: ['Karbantartás Budapest', 'Karbantartás Pécs'], todo: ['826'] },
  { key: 'akkucsere', name: 'Akkucsere', work: ['Akkucsere'], todo: [] },
  { key: 'kozpontcsere', name: 'Központcsere', work: ['Központ Csere'], todo: [] },
  { key: 'gsm_csere', name: '4G GSM csere', work: ['4G GSM csere'], todo: ['1069'] },
  { key: 'programozas', name: 'Programozás', work: ['Programozás'], todo: [] },
  { key: 'ugyeletre_kotes', name: 'Ügyeletre kötés', work: ['Ügyeletre kötés'], todo: ['871'] },
  { key: 'ugyeleti_telefon', name: 'Ügyeleti telefon', work: ['Ügyeleti telefon'], todo: [] },
  { key: 'liftes_munka', name: 'Liftes munka', work: [], todo: ['1104'] },
  { key: 'szereles', name: 'Szerelés', work: [], todo: ['584'] },
  { key: 'nincs_megadva', name: 'Nincs megadva', work: [], todo: [] },
];
const serviceOf = (d: (typeof SERVICE_DEFS)[number]): WorkService => ({ id: serviceDocId(d.key), name: d.name });
export const MINICRM_SERVICES: readonly WorkService[] = SERVICE_DEFS.map(serviceOf);
export const DEFAULT_SERVICE_RULES: ServiceRules = { durationMinutes: DEFAULT_DURATION_MIN, travelBufferMinutes: 0, requiredSkillIds: [] };

/** A munkalap típusai: a „Munka típusa” mező szerint, ha az üres, a teendő típusa szerint. Mindig van legalább egy. */
export function workServices(work: MiniCrmValue, todoTypeId: string): WorkService[] {
  const names = new Set(workTypeLabel(work).split(',').map((x) => x.trim().toLocaleLowerCase('hu')).filter(Boolean));
  let hits = SERVICE_DEFS.filter((d) => d.work.some((w) => names.has(w.toLocaleLowerCase('hu'))));
  if (!hits.length) hits = SERVICE_DEFS.filter((d) => d.todo.includes(todoTypeId));
  return (hits.length ? hits : SERVICE_DEFS.slice(-1)).map(serviceOf);
}

export interface FinishedWork {
  /** Tényleges érkezés és távozás (epoch ms); null, ha hiányzik vagy hibás. */
  start: number | null;
  end: number | null;
  /** A munkát végző neve vagy MiniCRM-azonosítója. */
  worker: string;
}
/** Befejezett; Árazás az irodában Bp.; Árazás az irodában Pécs (a terepi munka kész, az iroda dolgozik vele). */
const FINISHED_STATE_IDS = new Set(['7802', '8889', '8894']);
/** A telepítő a MiniCRM-ben „Befejezett”-re vagy „Árazás az irodában”-ra állította a munkát (egyes végpontok számot, mások nevet adnak); különben null. */
export function finishedWork(project: MiniCrmProject): FinishedWork | null {
  const state = s(project.AMunkaAllapota).toLocaleLowerCase('hu');
  if (!FINISHED_STATE_IDS.has(state) && state !== 'befejezett' && !state.startsWith('árazás az irodában')) return null;
  const at = (v: MiniCrmValue) => {
    const d = parseDeadline(v);
    return d && !d.dateOnly ? zonedMs(d.date, d.time) : null;
  };
  const start = at(project.KarbantartasKezdete);
  const end = at(project.KarbantartasBefejezese);
  const valid = start !== null && end !== null && end > start && end - start <= 24 * 3_600_000;
  return { start: valid ? start : null, end: valid ? end : null, worker: s(project.MunjkatVegzoNeve) };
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
  const services = workServices(project.MunkaTipusa, type.id);
  const rules = services.map((x) => ctx.rulesFor?.(x.id) ?? DEFAULT_SERVICE_RULES);
  // Konkrét időpontra kitűzött teendőnél a MiniCRM-ben lefoglalt időtartam marad; minden másnál a munkatípusok beállított
  // ideje adódik össze (a MiniCRM a be nem osztott teendőn is ad alapértelmezett időtartamot, az nem irányadó).
  const typeMinutes = rules.reduce((sum, r) => sum + r.durationMinutes, 0);
  const duration = todoDuration(deadline && !deadline.dateOnly ? todo : { ...todo, Duration: '' }, typeMinutes);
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
    customer: { id: customerDocId(contactId), name: customerDisplayName(ctx.contact, customerContactId(project)) },
    site: {
      id: siteDocId(contactId, address),
      name: siteName,
      postalCode: addr.postalCode,
      city: addr.city,
      street: addr.street,
      accessNotes: belaz ? `Belaz: ${belaz}` : '',
    },
    services,
    service: {
      id: services[0].id,
      name: services.map((x) => x.name).join(', '),
      durationMinutes: duration,
      travelBufferMinutes: Math.max(...rules.map((r) => r.travelBufferMinutes)),
      requiredSkillIds: [...new Set(rules.flatMap((r) => r.requiredSkillIds))].sort(),
    },
    title: `${work ? services.map((x) => x.name).join(', ') : type.name} – ${serial || `MiniCRM #${projectId}`}`,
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
