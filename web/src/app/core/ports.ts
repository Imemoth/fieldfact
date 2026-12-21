/**
 * Portok (docs/ARCHITECTURE.md 2. fejezet). A komponensek és feature szolgáltatások
 * csak ezeket az absztrakciókat látják; a Firebase-implementáció a data/firebase mappában van.
 * A későbbi NestJS REST backendhez új adapterek készülnek ugyanezekre az osztályokra.
 */
import type { Observable } from 'rxjs';
import type {
  GeoPoint,
  TravelOption,
  Area,
  Contact,
  Customer,
  DomainEvent,
  Role,
  Service,
  Site,
  Skill,
  StaffUser,
  SyncRun,
  TechnicianProfile,
  Visit,
  VisitOutcome,
  WeeklyHours,
  WorkOrder,
  WorkOrderStatus,
} from '@shared';

export interface SessionUser {
  uid: string;
  email: string;
  displayName: string;
  roles: Role[];
}

export abstract class AuthPort {
  abstract authState(): Observable<SessionUser | null>;
  abstract signIn(email: string, password: string): Promise<void>;
  abstract signOut(): Promise<void>;
  /** Jelszó beállítása meghívó linkről; visszaadja az e-mail-címet. */
  abstract confirmPasswordSetup(oobCode: string, newPassword: string): Promise<string>;
}

export abstract class CatalogRepository {
  abstract skills(): Observable<Skill[]>;
  abstract areas(): Observable<Area[]>;
  abstract services(): Observable<Service[]>;
  abstract saveSkill(skill: Omit<Skill, 'id'> & { id?: string }): Promise<string>;
  abstract saveArea(area: Omit<Area, 'id'> & { id?: string }): Promise<string>;
  abstract saveService(service: Omit<Service, 'id'> & { id?: string }): Promise<string>;
}

export abstract class CustomerRepository {
  abstract customers(): Observable<Customer[]>;
  abstract customer(id: string): Observable<Customer | null>;
  abstract saveCustomer(c: Omit<Customer, 'id'> & { id?: string }): Promise<string>;
  abstract sites(customerId?: string): Observable<Site[]>;
  abstract site(id: string): Observable<Site | null>;
  abstract saveSite(s: Omit<Site, 'id'> & { id?: string }): Promise<string>;
  abstract contacts(customerId: string): Observable<Contact[]>;
  abstract saveContact(c: Omit<Contact, 'id'> & { id?: string }): Promise<string>;
}

export abstract class WorkOrderRepository {
  abstract workOrders(status?: WorkOrderStatus): Observable<WorkOrder[]>;
  abstract workOrder(id: string): Observable<WorkOrder | null>;
  abstract bySite(siteId: string): Observable<WorkOrder[]>;
  abstract byCustomer(customerId: string): Observable<WorkOrder[]>;
  abstract events(workOrderId: string): Observable<DomainEvent[]>;
  abstract siteEvents(siteId: string): Observable<DomainEvent[]>;
}

export abstract class VisitRepository {
  /** Nem lemondott kiszállások a [from, to) időszakban (munkaszervező). */
  abstract inRange(from: Date, to: Date): Observable<Visit[]>;
  /** A technikus saját kiszállásai `from`-tól. */
  abstract mine(uid: string, from: Date): Observable<Visit[]>;
  abstract visit(id: string): Observable<Visit | null>;
  abstract ofWorkOrder(workOrderId: string): Observable<Visit[]>;
  abstract ofSite(siteId: string): Observable<Visit[]>;
}

export abstract class StaffRepository {
  abstract users(): Observable<StaffUser[]>;
  abstract technicians(): Observable<TechnicianProfile[]>;
  abstract technician(uid: string): Observable<TechnicianProfile | null>;
}

export interface SuggestedSlotDto {
  start: number;
  end: number;
  technicianId: string;
  technicianName: string;
}

export abstract class OperationsApi {
  /** setupLink: levélküldés nélküli (éles) üzemben a jelszóbeállító link, amit az admin juttat el. */
  abstract inviteStaff(input: { email: string; displayName: string; roles: Role[] }): Promise<{ setupLink?: string }>;
  abstract updateStaff(input: { uid: string; roles?: Role[]; active?: boolean; displayName?: string; email?: string }): Promise<void>;
  abstract resendInvite(uid: string): Promise<{ setupLink?: string }>;
  /** A Firebase saját jelszó-visszaállító levele (Spark csomagon is ingyenes). */
  abstract sendPasswordEmail(email: string): Promise<void>;
  abstract saveTechnicianProfile(input: { uid: string; areaIds: string[]; skillIds: string[]; workingHours: WeeklyHours }): Promise<void>;
  abstract addAbsence(input: { uid: string; start: number; end: number; reason: string }): Promise<void>;
  abstract removeAbsence(uid: string, absenceId: string): Promise<void>;
  abstract createWorkOrder(input: { siteId: string; serviceId: string; contactId: string; description: string }): Promise<{ id: string; number: string }>;
  abstract updateWorkOrder(input: { id: string; contactId?: string; description?: string }): Promise<void>;
  abstract cancelWorkOrder(id: string): Promise<void>;
  abstract deleteWorkOrder(id: string): Promise<void>;
  abstract sendBookingLink(workOrderId: string): Promise<{ expiresAt: number }>;
  abstract revokeBookingLinks(workOrderId: string): Promise<void>;
  abstract suggestSlots(input: { workOrderId: string; fromDate?: string; days?: number; technicianId?: string }): Promise<{ slots: SuggestedSlotDto[]; explanation: string[]; fromDate: string; toDate: string }>;
  abstract scheduleVisit(input: { workOrderId: string; technicianId: string; start: number; allowConflict?: boolean }): Promise<{ start: number; end: number; technicianName: string; rescheduled: boolean }>;
  abstract cancelVisit(workOrderId: string): Promise<void>;
  abstract startVisit(visitId: string): Promise<void>;
  abstract completeVisit(input: { visitId: string; workDone: string; customerNote: string; internalNote: string; outcome: VisitOutcome; followupReason?: string }): Promise<{ workOrderStatus: string }>;
  abstract workOrderPdf(workOrderId: string, variant: 'customer' | 'internal'): Promise<{ filename: string; blob: Blob }>;
}

export interface PublicBookingContext {
  state: 'active' | 'expired' | 'revoked' | 'closed';
  workOrder?: {
    number: string;
    serviceName: string;
    durationMinutes: number;
    customerName: string;
    siteName: string;
    siteAddress: string;
    contactName: string;
    status: WorkOrderStatus;
  };
  currentVisit?: { start: number; end: number } | null;
  canChange?: boolean;
  expiresAt?: number;
  window?: { fromDate: string; toDate: string };
}

export abstract class PublicBookingApi {
  abstract context(token: string): Promise<PublicBookingContext>;
  abstract slots(token: string): Promise<{ start: number; end: number }[]>;
  abstract book(token: string, start: number): Promise<{ start: number; end: number; rescheduled: boolean }>;
  abstract cancel(token: string): Promise<void>;
}

export interface DevMailSummary {
  id: string;
  kind: string;
  to: string;
  subject: string;
  createdAt: number | null;
  attachments: { filename: string }[];
}
export interface DevMail extends DevMailSummary {
  text: string;
  html: string;
  attachments: { filename: string; contentType?: string; contentBase64?: string }[];
}
export abstract class DevMailboxApi {
  abstract readonly enabled: boolean;
  abstract list(): Promise<DevMailSummary[]>;
  abstract get(id: string): Promise<DevMail>;
}

/** Egységes hiba a felület felé: magyar üzenet + üzleti kód. */
export class AppError extends Error {
  constructor(
    message: string,
    public readonly code: string,
  ) {
    super(message);
  }
}

export interface MinicrmSyncResult {
  created: number;
  updated: number;
  unchanged: number;
  cancelled: number;
  locked: number;
  warnings: string[];
  errors: string[];
  skipped?: boolean;
  /** Netlify: a teljes futás háttérben indult, az eredmény a futásnaplóban jelenik meg. */
  queued?: boolean;
}

/** MiniCRM Munkalap → FieldFact szinkron (docs/MINICRM-SYNC.md). */
export abstract class MinicrmSyncApi {
  abstract runs(): Observable<SyncRun[]>;
  abstract runSync(projectId?: string): Promise<MinicrmSyncResult>;
  abstract setPairing(technicianId: string, minicrmUserId: string | null): Promise<void>;
  /** Munkalap megnyitásakor: változott-e a MiniCRM-adatlap (legfeljebb 5 percenként ellenőriz). */
  abstract refreshWorkOrder(workOrderId: string): Promise<{ status: 'skip' | 'recent' | 'checked'; changed?: boolean; error?: string }>;
}

/** Menetidős kiosztási segéd és térkép (functions/src/travel.ts). */
export interface TravelOptionsDto {
  date: string;
  siteGeo: GeoPoint | null;
  siteGeoStatus: string;
  travelAvailable: boolean;
  options: TravelOption[];
  notes: string[];
}
export interface DayTravelLegDto {
  technicianId: string;
  fromVisitId: string | null;
  toVisitId: string;
  minutes: number | null;
  estimated?: boolean;
  gapMinutes: number | null;
  fromLabel: string;
}
export interface GeocodeStatusDto {
  total: number;
  ok: number;
  manual: number;
  notFound: number;
  pending: number;
  orsEnabled: boolean;
}
export interface MapPointDto {
  workOrderId: string;
  number: string;
  status: string;
  siteName: string;
  address: string;
  serviceName: string;
  geo: GeoPoint;
  technicianId: string | null;
  technicianName: string | null;
  start: number | null;
}
export interface MapDayVisitDto {
  visitId: string;
  workOrderId: string;
  workOrderNumber: string;
  technicianId: string;
  technicianName: string;
  start: number;
  end: number;
  siteName: string;
  status: string;
  geo: GeoPoint | null;
}
export interface MapDataDto {
  points: MapPointDto[];
  /** Aktív munkák koordináta nélkül. */
  missingGeo: number;
  builtAt: number;
  day?: { date: string; visits: MapDayVisitDto[] };
}
export abstract class TravelApi {
  abstract travelOptions(input: { workOrderId: string; date: string; start?: number }): Promise<TravelOptionsDto>;
  abstract dayTravel(date: string): Promise<{ legs: DayTravelLegDto[]; travelAvailable: boolean }>;
  abstract setSiteLocation(siteId: string, geo: GeoPoint | null): Promise<{ geo: GeoPoint | null }>;
  abstract setTechnicianHome(uid: string, homeTown: string | null): Promise<{ homeTown: string | null; found: boolean }>;
  abstract geocodeSites(): Promise<{ geocoded: number; notFound: number; remaining: number; queued?: boolean; error?: string }>;
  abstract geocodeStatus(): Promise<GeocodeStatusDto>;
  abstract mapData(input: { date?: string; refresh?: boolean }): Promise<MapDataDto>;
}
