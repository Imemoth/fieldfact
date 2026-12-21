import { Injectable } from '@angular/core';
import { map, type Observable } from 'rxjs';
import { compareHu, normalizeSearch } from '@shared';
import type { Area, Contact, Customer, DomainEvent, Service, Site, Skill, StaffUser, TechnicianProfile, Visit, WorkOrder, WorkOrderStatus } from '@shared';
import { toAppError } from '../../core/errors';
import { CatalogRepository, CustomerRepository, StaffRepository, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { supabase } from './client';
import { poke, watchRow, watchRows, watchWholeTable, type Table } from './live';
import { fromRow, withUid } from './rows';

const byName = <T extends { name: string }>(l: T[]) => [...l].sort((a, b) => compareHu(a.name, b.name));
const byDisplayName = <T extends { displayName: string }>(l: T[]) => [...l].sort((a, b) => compareHu(a.displayName, b.displayName));

/** Új sor beszúrása vagy a meglévő módosítása; `onCreate`: csak létrehozáskor írható oszlopok. */
async function save(table: Table, id: string | undefined, values: Record<string, unknown>, onCreate: Record<string, unknown> = {}): Promise<string> {
  const t = supabase().from(table);
  const { data, error } = await (id ? t.update(values).eq('id', id) : t.insert({ ...values, ...onCreate })).select('id');
  if (error) throw toAppError(error);
  if (!data?.length) throw toAppError({ code: 'permission-denied' });
  poke();
  return String(data[0]['id']);
}

@Injectable()
export class SupabaseCatalogRepository extends CatalogRepository {
  skills(): Observable<Skill[]> {
    return watchRows<Skill>({ table: 'skills', query: (q) => q, map: fromRow }).pipe(map(byName));
  }
  areas(): Observable<Area[]> {
    return watchRows<Area>({ table: 'areas', query: (q) => q, map: fromRow }).pipe(map(byName));
  }
  services(): Observable<Service[]> {
    return watchRows<Service>({ table: 'services', query: (q) => q, map: fromRow }).pipe(map(byName));
  }
  saveSkill(s: Omit<Skill, 'id'> & { id?: string }) {
    return save('skills', s.id, { name: s.name });
  }
  saveArea(a: Omit<Area, 'id'> & { id?: string }) {
    return save('areas', a.id, { name: a.name, postal_codes: a.postalCodes });
  }
  saveService(s: Omit<Service, 'id'> & { id?: string }) {
    return save('services', s.id, { name: s.name, duration_minutes: s.durationMinutes, travel_buffer_minutes: s.travelBufferMinutes, required_skill_ids: s.requiredSkillIds, active: s.active });
  }
}

@Injectable()
export class SupabaseCustomerRepository extends CustomerRepository {
  customers(): Observable<Customer[]> {
    return watchWholeTable<Customer>('customers', fromRow).pipe(map(byName));
  }
  customer(id: string) {
    return watchRow<Customer>('customers', id, fromRow);
  }
  saveCustomer(c: Omit<Customer, 'id'> & { id?: string }) {
    return save('customers', c.id, { name: c.name, tax_number: c.taxNumber ?? '', notes: c.notes ?? '', search_text: normalizeSearch(`${c.name} ${c.taxNumber ?? ''}`) });
  }
  sites(customerId?: string): Observable<Site[]> {
    if (!customerId) return watchWholeTable<Site>('sites', fromRow).pipe(map(byName));
    return watchRows<Site>({ table: 'sites', query: (q) => q.eq('customer_id', customerId), map: fromRow, affects: (r) => r['customer_id'] === customerId }).pipe(map(byName));
  }
  site(id: string) {
    return watchRow<Site>('sites', id, fromRow);
  }
  saveSite(s: Omit<Site, 'id'> & { id?: string }) {
    return save(
      'sites',
      s.id,
      {
        name: s.name,
        postal_code: s.postalCode,
        city: s.city,
        street: s.street,
        access_notes: s.accessNotes ?? '',
        search_text: normalizeSearch(`${s.name} ${s.customerName} ${s.postalCode} ${s.city} ${s.street}`),
      },
      { customer_id: s.customerId },
    );
  }
  contacts(customerId: string): Observable<Contact[]> {
    return watchRows<Contact>({ table: 'contacts', query: (q) => q.eq('customer_id', customerId), map: fromRow, affects: (r) => r['customer_id'] === customerId }).pipe(map(byName));
  }
  saveContact(c: Omit<Contact, 'id'> & { id?: string }) {
    return save('contacts', c.id, { name: c.name, email: c.email, phone: c.phone ?? '', role: c.role ?? '' }, { customer_id: c.customerId });
  }
}

@Injectable()
export class SupabaseWorkOrderRepository extends WorkOrderRepository {
  workOrders(status?: WorkOrderStatus): Observable<WorkOrder[]> {
    return watchWholeTable<WorkOrder>('work_orders', fromRow).pipe(map((l) => l.filter((w) => !status || w.status === status).sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime())));
  }
  workOrder(id: string) {
    return watchRow<WorkOrder>('work_orders', id, fromRow);
  }
  bySite(siteId: string) {
    return this.where('site_id', siteId);
  }
  byCustomer(customerId: string) {
    return this.where('customer_id', customerId);
  }
  private where(column: 'site_id' | 'customer_id', id: string) {
    return watchRows<WorkOrder>({ table: 'work_orders', query: (q) => q.eq(column, id).order('created_at', { ascending: false }), map: fromRow, affects: (r) => r[column] === id });
  }
  events(workOrderId: string) {
    return watchRows<DomainEvent>({ table: 'events', query: (q) => q.eq('work_order_id', workOrderId).order('at'), map: fromRow, affects: (r) => r['work_order_id'] === workOrderId });
  }
  siteEvents(siteId: string) {
    return watchRows<DomainEvent>({ table: 'events', query: (q) => q.eq('site_id', siteId).order('at', { ascending: false }), map: fromRow, affects: (r) => r['site_id'] === siteId });
  }
}

/** Ennyi idő után a naptár hibát mutat Újra gombbal, nem üres napot. */
const CALENDAR_TIMEOUT_MS = 15_000;

@Injectable()
export class SupabaseVisitRepository extends VisitRepository {
  inRange(from: Date, to: Date): Observable<Visit[]> {
    const [a, b] = [from.toISOString(), to.toISOString()];
    const inside = (v: unknown) => Date.parse(String(v)) >= from.getTime() && Date.parse(String(v)) < to.getTime();
    return watchRows<Visit>({
      table: 'visits',
      query: (q) => q.gte('start_at', a).lt('start_at', b).neq('status', 'cancelled').order('start_at').order('id'),
      map: fromRow,
      affects: (r) => inside(r['start_at']),
      failAfterMs: CALENDAR_TIMEOUT_MS,
    });
  }
  mine(uid: string, from: Date): Observable<Visit[]> {
    return watchRows<Visit>({
      table: 'visits',
      query: (q) => q.eq('technician_id', uid).gte('start_at', from.toISOString()).neq('status', 'cancelled').order('start_at').order('id'),
      map: fromRow,
      affects: (r) => r['technician_id'] === uid,
    });
  }
  visit(id: string) {
    return watchRow<Visit>('visits', id, fromRow);
  }
  ofWorkOrder(workOrderId: string) {
    return watchRows<Visit>({ table: 'visits', query: (q) => q.eq('work_order_id', workOrderId).order('start_at'), map: fromRow, affects: (r) => r['work_order_id'] === workOrderId });
  }
  ofSite(siteId: string) {
    return watchRows<Visit>({ table: 'visits', query: (q) => q.eq('site_id', siteId).order('start_at', { ascending: false }), map: fromRow, affects: (r) => r['site_id'] === siteId });
  }
}

@Injectable()
export class SupabaseStaffRepository extends StaffRepository {
  users(): Observable<StaffUser[]> {
    return watchRows<StaffUser>({ table: 'users', query: (q) => q, map: withUid }).pipe(map(byDisplayName));
  }
  technicians(): Observable<TechnicianProfile[]> {
    return watchRows<TechnicianProfile>({ table: 'technicians', query: (q) => q.eq('is_technician', true), map: withUid }).pipe(map(byDisplayName));
  }
  technician(uid: string) {
    return watchRow<TechnicianProfile>('technicians', uid, withUid);
  }
}
