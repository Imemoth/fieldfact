import { Injectable } from '@angular/core';
import { addDoc, collection, doc, orderBy, query, serverTimestamp, setDoc, Timestamp, where } from 'firebase/firestore';
import { map, type Observable } from 'rxjs';
import { compareHu, normalizeSearch } from '@shared';
import type { Area, Contact, Customer, DomainEvent, Service, Site, Skill, StaffUser, TechnicianProfile, Visit, WorkOrder, WorkOrderStatus } from '@shared';
import { CatalogRepository, CustomerRepository, StaffRepository, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { firebase } from './firebase-app';
import { watchDoc, watchQuery, watchQueryServerFirst } from './convert';
import { watchIndexed } from './list-index';

const ms = (d: unknown) => (d instanceof Date ? d.getTime() : 0);
const byName = <T extends { name: string }>(l: T[]) => [...l].sort((a, b) => compareHu(a.name, b.name));
const clean = <T extends object>(o: T) => Object.fromEntries(Object.entries(o).filter(([k, v]) => k !== 'id' && v !== undefined));

async function upsert(path: string, data: { id?: string; [key: string]: unknown }): Promise<string> {
  const { db } = firebase();
  if (data.id) {
    await setDoc(doc(db, path, data.id), clean(data));
    return data.id;
  }
  return (await addDoc(collection(db, path), clean(data))).id;
}

@Injectable()
export class FirebaseCatalogRepository extends CatalogRepository {
  private db = firebase().db;
  skills(): Observable<Skill[]> {
    return watchQuery<Skill>(collection(this.db, 'skills')).pipe(map(byName));
  }
  areas(): Observable<Area[]> {
    return watchQuery<Area>(collection(this.db, 'areas')).pipe(map(byName));
  }
  services(): Observable<Service[]> {
    return watchQuery<Service>(collection(this.db, 'services')).pipe(map(byName));
  }
  saveSkill(s: Omit<Skill, 'id'> & { id?: string }) {
    return upsert('skills', s);
  }
  saveArea(a: Omit<Area, 'id'> & { id?: string }) {
    return upsert('areas', a);
  }
  saveService(s: Omit<Service, 'id'> & { id?: string }) {
    return upsert('services', s);
  }
}

@Injectable()
export class FirebaseCustomerRepository extends CustomerRepository {
  private db = firebase().db;
  /** A teljes lista a listaindexből (néhány olvasás a ~1000 dokumentum helyett). */
  customers(): Observable<Customer[]> {
    return watchIndexed<Customer>('customers').pipe(map(byName));
  }
  customer(id: string) {
    return watchDoc<Customer>(doc(this.db, 'customers', id));
  }
  saveCustomer(c: Omit<Customer, 'id'> & { id?: string }) {
    return upsert('customers', { ...c, updatedAt: serverTimestamp(), taxNumber: c.taxNumber ?? '', notes: c.notes ?? '', searchText: normalizeSearch(`${c.name} ${c.taxNumber ?? ''}`) });
  }
  sites(customerId?: string): Observable<Site[]> {
    if (!customerId) return watchIndexed<Site>('sites').pipe(map(byName));
    return watchQuery<Site>(query(collection(this.db, 'sites'), where('customerId', '==', customerId))).pipe(map(byName));
  }
  site(id: string) {
    return watchDoc<Site>(doc(this.db, 'sites', id));
  }
  saveSite(s: Omit<Site, 'id'> & { id?: string }) {
    return upsert('sites', { ...s, updatedAt: serverTimestamp(), accessNotes: s.accessNotes ?? '', searchText: normalizeSearch(`${s.name} ${s.customerName} ${s.postalCode} ${s.city} ${s.street}`) });
  }
  contacts(customerId: string): Observable<Contact[]> {
    return watchQuery<Contact>(query(collection(this.db, 'contacts'), where('customerId', '==', customerId))).pipe(map(byName));
  }
  saveContact(c: Omit<Contact, 'id'> & { id?: string }) {
    return upsert('contacts', { ...c, phone: c.phone ?? '', role: c.role ?? '' });
  }
}

@Injectable()
export class FirebaseWorkOrderRepository extends WorkOrderRepository {
  private db = firebase().db;
  workOrders(status?: WorkOrderStatus): Observable<WorkOrder[]> {
    // Listaindexből (functions/src/lib/listIndex.ts); szűrés és rendezés helyben.
    return watchIndexed<WorkOrder>('workOrders').pipe(
      map((l) => l.filter((w) => !status || w.status === status).sort((a, b) => ms(b.createdAt) - ms(a.createdAt))),
    );
  }
  workOrder(id: string) {
    return watchDoc<WorkOrder>(doc(this.db, 'workOrders', id));
  }
  bySite(siteId: string) {
    return watchQuery<WorkOrder>(query(collection(this.db, 'workOrders'), where('siteId', '==', siteId), orderBy('createdAt', 'desc')));
  }
  byCustomer(customerId: string) {
    return watchQuery<WorkOrder>(query(collection(this.db, 'workOrders'), where('customerId', '==', customerId), orderBy('createdAt', 'desc')));
  }
  events(workOrderId: string) {
    return watchQuery<DomainEvent>(query(collection(this.db, 'events'), where('workOrderId', '==', workOrderId), orderBy('at', 'asc')));
  }
  siteEvents(siteId: string) {
    return watchQuery<DomainEvent>(query(collection(this.db, 'events'), where('siteId', '==', siteId), orderBy('at', 'desc')));
  }
}

@Injectable()
export class FirebaseVisitRepository extends VisitRepository {
  private db = firebase().db;
  inRange(from: Date, to: Date): Observable<Visit[]> {
    const q = query(collection(this.db, 'visits'), where('start', '>=', Timestamp.fromDate(from)), where('start', '<', Timestamp.fromDate(to)), orderBy('start'));
    return watchQueryServerFirst<Visit>(q).pipe(map((l) => l.filter((v) => v.status !== 'cancelled')));
  }
  mine(uid: string, from: Date): Observable<Visit[]> {
    const q = query(collection(this.db, 'visits'), where('technicianId', '==', uid), where('start', '>=', Timestamp.fromDate(from)), orderBy('start'));
    return watchQuery<Visit>(q).pipe(map((l) => l.filter((v) => v.status !== 'cancelled')));
  }
  visit(id: string) {
    return watchDoc<Visit>(doc(this.db, 'visits', id));
  }
  ofWorkOrder(workOrderId: string) {
    return watchQuery<Visit>(query(collection(this.db, 'visits'), where('workOrderId', '==', workOrderId), orderBy('start')));
  }
  ofSite(siteId: string) {
    return watchQuery<Visit>(query(collection(this.db, 'visits'), where('siteId', '==', siteId), orderBy('start', 'desc')));
  }
}

@Injectable()
export class FirebaseStaffRepository extends StaffRepository {
  private db = firebase().db;
  users(): Observable<StaffUser[]> {
    return watchQuery<StaffUser>(collection(this.db, 'users'), 'uid').pipe(map((l) => [...l].sort((a, b) => compareHu(a.displayName, b.displayName))));
  }
  technicians(): Observable<TechnicianProfile[]> {
    // Listaindexből (egy dokumentum a ~70 helyett minden naptár- és munkalap-megnyitáskor).
    return watchIndexed<TechnicianProfile & { isTechnician: boolean }>('technicians', 'uid').pipe(
      map((l) => l.filter((t) => t.isTechnician === true).sort((a, b) => compareHu(a.displayName, b.displayName))),
    );
  }
  technician(uid: string) {
    return watchDoc<TechnicianProfile>(doc(this.db, 'technicians', uid), 'uid');
  }
}
