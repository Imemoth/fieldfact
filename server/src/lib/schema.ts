/**
 * Az adatbázistáblák leírása az adatréteghez (lib/db.ts): gyűjteménynév → tábla, mezőnév → oszlop.
 * A séma forrása: supabase/migrations. Itt nem szereplő mező írása hiba, így elgépelés nem vész el csendben.
 */
export type ColumnKind = 'text' | 'text[]' | 'int' | 'num' | 'bool' | 'ts' | 'date' | 'json';
export interface TableDef {
  table: string;
  columns: Record<string, { name: string; kind: ColumnKind }>;
}

const snake = (s: string) => s.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
/** Ahol az oszlopnév nem a mezőnév egyszerű átírása (foglalt szó). */
const RENAMED: Record<string, string> = { start: 'start_at', end: 'end_at' };

function def(table: string, spec: Partial<Record<ColumnKind, string>>): TableDef {
  const columns: TableDef['columns'] = {};
  for (const [kind, names] of Object.entries(spec) as [ColumnKind, string][]) {
    for (const n of names.split(/\s+/).filter(Boolean)) columns[n] = { name: RENAMED[n] ?? snake(n), kind };
  }
  return { table, columns };
}

export const TABLES = {
  users: def('users', { text: 'authUserId displayName email', 'text[]': 'roles', bool: 'active', ts: 'createdAt updatedAt' }),
  technicians: def('technicians', { text: 'displayName minicrmUserId homeTown', 'text[]': 'areaIds skillIds', bool: 'active isTechnician', json: 'workingHours absences homeGeo', ts: 'updatedAt' }),
  skills: def('skills', { text: 'name' }),
  areas: def('areas', { text: 'name', 'text[]': 'postalCodes' }),
  services: def('services', { text: 'name source', int: 'durationMinutes travelBufferMinutes', 'text[]': 'requiredSkillIds', bool: 'active' }),
  customers: def('customers', { text: 'name taxNumber notes searchText source', ts: 'updatedAt' }),
  sites: def('sites', { text: 'customerId customerName name postalCode city street accessNotes searchText source geoStatus geoQuery geoLabel', json: 'geo', ts: 'geoAt updatedAt' }),
  contacts: def('contacts', { text: 'customerId name email phone role' }),
  workOrders: def('work_orders', {
    text: 'number status customerId siteId serviceId contactId description activeVisitId activeTechnicianId activeTechnicianName createdBy createdByName cancelReason',
    'text[]': 'accessTechnicianIds startedTechnicianIds',
    int: 'visitCount',
    json: 'snapshot external',
    ts: 'activeVisitStart bookingLinkExpiresAt createdAt completedAt cancelledAt updatedAt',
  }),
  visits: def('visits', {
    text: 'workOrderId workOrderNumber siteId customerId postalCode technicianId technicianName status outcome workDone customerNote internalNote followupReason source',
    int: 'travelBufferMinutes',
    date: 'localDate',
    json: 'snapshot previousVisits createdBy cancelledBy',
    ts: 'start end startedAt finishedAt createdAt cancelledAt updatedAt',
  }),
  events: def('events', { text: 'workOrderId siteId customerId visitId type message', json: 'actor data', ts: 'at' }),
  bookingLinks: def('booking_links', { text: 'workOrderId contactEmail contactName', json: 'createdBy', ts: 'createdAt expiresAt revokedAt' }),
  setupTokens: def('setup_tokens', { text: 'userId', ts: 'createdAt expiresAt usedAt' }),
  signupAllowlist: def('signup_allowlist', { ts: 'expiresAt' }),
  accountTickets: def('account_tickets', { ts: 'expiresAt' }),
  mail: def('mail', { text: 'kind to subject text html workOrderId', json: 'attachments', ts: 'createdAt' }),
  counters: def('counters', { int: 'year next' }),
  /** FieldFactben törölt MiniCRM-munkák: a szinkron ezeket nem hozza létre újra. */
  minicrmDeleted: def('minicrm_deleted', { text: 'projectId number', json: 'deletedBy', ts: 'deletedAt' }),
  /** Menetidő-gyorsítótár (pontpár → másodperc), menetidős kiosztási segéd. */
  travelCache: def('travel_cache', { num: 'seconds', ts: 'at' }),
  syncState: def('sync_state', { text: 'trigger', ts: 'runningUntil lastFinishedAt updatedSince', json: 'checked' }),
  syncRuns: def('sync_runs', {
    text: 'trigger actorName projectId',
    int: 'durationMs created updated unchanged cancelled locked projects',
    'text[]': 'warnings errors',
    bool: 'ok',
    ts: 'startedAt finishedAt',
  }),
} satisfies Record<string, TableDef>;
export type CollectionName = keyof typeof TABLES;
