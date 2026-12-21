/**
 * Közös domain típusok. adatbázistól független: időpontok `Date`-ként (kliens/szerver
 * adapterek konvertálnak), a foglalási algoritmus epoch ms-sel dolgozik.
 */
/** viewer = Megtekintő: mindent lát, amit a munkaszervező, de semmit nem módosíthat. */
export type Role = 'admin' | 'dispatcher' | 'technician' | 'viewer';
export const ROLES: readonly Role[] = ['admin', 'dispatcher', 'technician', 'viewer'];

export type WorkOrderStatus = 'unscheduled' | 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type VisitStatus = 'scheduled' | 'in_progress' | 'completed' | 'cancelled';
export type VisitOutcome = 'done' | 'followup_required';

/** "HH:mm" helyi idő. */
export type LocalTime = string;
/** "yyyy-MM-dd" helyi (Europe/Budapest) dátum. */
export type LocalDate = string;

export interface TimeRange {
  start: LocalTime;
  end: LocalTime;
}
/** ISO hét napja (1 = hétfő … 7 = vasárnap) → munkaidő-intervallumok. */
export type WeeklyHours = Partial<Record<'1' | '2' | '3' | '4' | '5' | '6' | '7', TimeRange[]>>;

export interface Absence {
  id: string;
  start: Date;
  end: Date;
  reason: string;
}

export interface StaffUser {
  uid: string;
  displayName: string;
  email: string;
  roles: Role[];
  active: boolean;
}

export interface TechnicianProfile {
  uid: string;
  displayName: string;
  active: boolean;
  areaIds: string[];
  skillIds: string[];
  workingHours: WeeklyHours;
  absences: Absence[];
  /** MiniCRM felhasználó-azonosító (telepítő-párosítás a szinkronhoz). */
  minicrmUserId?: string;
  /** Lakhely települése (reggeli kiindulópont a menetidőhöz); pontos cím nem. */
  homeTown?: string;
  homeGeo?: { lat: number; lng: number } | null;
}

export interface Area {
  id: string;
  name: string;
  postalCodes: string[];
}
export interface Skill {
  id: string;
  name: string;
}
export interface Service {
  id: string;
  name: string;
  durationMinutes: number;
  travelBufferMinutes: number;
  requiredSkillIds: string[];
  active: boolean;
}

export interface Customer {
  id: string;
  name: string;
  taxNumber?: string;
  notes?: string;
}
export interface Site {
  id: string;
  customerId: string;
  customerName: string;
  name: string;
  postalCode: string;
  city: string;
  street: string;
  accessNotes?: string;
  /** Koordináta (menetidős segéd, térkép): címkeresésből vagy kézzel. */
  geo?: { lat: number; lng: number } | null;
  geoStatus?: 'ok' | 'manual' | 'not_found';
  geoLabel?: string;
}
export interface Contact {
  id: string;
  customerId: string;
  name: string;
  email: string;
  phone?: string;
  role?: string;
}

export interface WorkOrderSnapshot {
  customerName: string;
  siteName: string;
  siteAddress: string;
  postalCode: string;
  accessNotes?: string;
  serviceName: string;
  durationMinutes: number;
  travelBufferMinutes: number;
  requiredSkillIds: string[];
  contactName: string;
  contactEmail: string;
  contactPhone?: string;
  description: string;
}

/** Külső rendszerből (MiniCRM) szinkronizált munkalap jelölése (docs/MINICRM-SYNC.md). */
export interface ExternalRef {
  source: 'minicrm';
  projectId: string;
  todoId: string;
  todoType: string;
  minicrmUserId: string;
  deadlineDate: LocalDate | null;
  url: string;
  syncedAt?: Date;
  /** Utolsó megnyitáskori ellenőrzés a MiniCRM-ben. */
  checkedAt?: Date;
}

export interface WorkOrder {
  id: string;
  number: string;
  status: WorkOrderStatus;
  customerId: string;
  siteId: string;
  serviceId: string;
  contactId: string;
  description: string;
  snapshot: WorkOrderSnapshot;
  activeVisitId?: string | null;
  activeVisitStart?: Date | null;
  activeTechnicianId?: string | null;
  activeTechnicianName?: string | null;
  accessTechnicianIds: string[];
  visitCount: number;
  createdAt: Date;
  createdByName: string;
  completedAt?: Date | null;
  bookingLinkExpiresAt?: Date | null;
  external?: ExternalRef | null;
  cancelReason?: string | null;
}

export interface PreviousVisitSummary {
  date: Date;
  technicianName: string;
  workDone: string;
  customerNote?: string;
}

export interface Visit {
  id: string;
  workOrderId: string;
  workOrderNumber: string;
  siteId: string;
  customerId: string;
  postalCode: string;
  technicianId: string;
  technicianName: string;
  start: Date;
  end: Date;
  travelBufferMinutes: number;
  localDate: LocalDate;
  status: VisitStatus;
  outcome?: VisitOutcome | null;
  startedAt?: Date | null;
  finishedAt?: Date | null;
  workDone?: string | null;
  customerNote?: string | null;
  internalNote?: string | null;
  followupReason?: string | null;
  snapshot: WorkOrderSnapshot;
  previousVisits: PreviousVisitSummary[];
}

export type ActorType = 'user' | 'customer' | 'system';
export interface DomainEvent {
  id: string;
  workOrderId?: string;
  siteId?: string;
  customerId?: string;
  visitId?: string;
  type: string;
  at: Date;
  actor: { type: ActorType; uid?: string; name: string };
  message: string;
}

export interface SyncRun {
  id: string;
  trigger: 'schedule' | 'manual' | 'webhook' | 'initial' | 'open';
  actorName: string;
  projectId: string | null;
  startedAt: Date;
  finishedAt?: Date;
  durationMs: number;
  created: number;
  updated: number;
  unchanged: number;
  cancelled: number;
  locked: number;
  projects: number;
  warnings: string[];
  errors: string[];
  ok: boolean;
}

export interface MailMessage {
  id: string;
  kind: string;
  to: string;
  subject: string;
  text: string;
  html: string;
  createdAt: Date;
  workOrderId?: string;
  attachments?: { filename: string; contentType: string; contentBase64: string }[];
}
