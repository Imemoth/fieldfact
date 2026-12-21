import type { Provider } from '@angular/core';
import { AuthPort, CatalogRepository, CustomerRepository, DevMailboxApi, MinicrmSyncApi, OperationsApi, PublicBookingApi, StaffRepository, TravelApi, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { SupabaseAuthAdapter } from './auth.adapter';
import { HttpMinicrmSyncApi, HttpOperationsApi, HttpPublicBookingApi, HttpTravelApi, LocalDevMailboxApi } from './operations';
import { SupabaseCatalogRepository, SupabaseCustomerRepository, SupabaseStaffRepository, SupabaseVisitRepository, SupabaseWorkOrderRepository } from './repositories';

/** Egyetlen hely, ahol a portok Supabase-implementációja kiválasztódik (R-21). */
export function provideSupabaseData(): Provider[] {
  return [
    { provide: AuthPort, useClass: SupabaseAuthAdapter },
    { provide: CatalogRepository, useClass: SupabaseCatalogRepository },
    { provide: CustomerRepository, useClass: SupabaseCustomerRepository },
    { provide: WorkOrderRepository, useClass: SupabaseWorkOrderRepository },
    { provide: VisitRepository, useClass: SupabaseVisitRepository },
    { provide: StaffRepository, useClass: SupabaseStaffRepository },
    { provide: OperationsApi, useClass: HttpOperationsApi },
    { provide: PublicBookingApi, useClass: HttpPublicBookingApi },
    { provide: DevMailboxApi, useClass: LocalDevMailboxApi },
    { provide: MinicrmSyncApi, useClass: HttpMinicrmSyncApi },
    { provide: TravelApi, useClass: HttpTravelApi },
  ];
}
