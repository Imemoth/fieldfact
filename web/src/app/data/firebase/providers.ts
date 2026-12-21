import type { Provider } from '@angular/core';
import { AuthPort, CatalogRepository, CustomerRepository, DevMailboxApi, MinicrmSyncApi, OperationsApi, PublicBookingApi, StaffRepository, TravelApi, VisitRepository, WorkOrderRepository } from '../../core/ports';
import { FirebaseAuthAdapter } from './firebase-auth.adapter';
import { EmulatorDevMailboxApi, FirebaseMinicrmSyncApi, FirebaseOperationsApi, FirebasePublicBookingApi, FirebaseTravelApi } from './firebase-operations';
import { FirebaseCatalogRepository, FirebaseCustomerRepository, FirebaseStaffRepository, FirebaseVisitRepository, FirebaseWorkOrderRepository } from './firebase-repositories';

/** Egyetlen hely, ahol a portok Firebase-implementációja kiválasztódik (R-21). */
export function provideFirebaseData(): Provider[] {
  return [
    { provide: AuthPort, useClass: FirebaseAuthAdapter },
    { provide: CatalogRepository, useClass: FirebaseCatalogRepository },
    { provide: CustomerRepository, useClass: FirebaseCustomerRepository },
    { provide: WorkOrderRepository, useClass: FirebaseWorkOrderRepository },
    { provide: VisitRepository, useClass: FirebaseVisitRepository },
    { provide: StaffRepository, useClass: FirebaseStaffRepository },
    { provide: OperationsApi, useClass: FirebaseOperationsApi },
    { provide: PublicBookingApi, useClass: FirebasePublicBookingApi },
    { provide: DevMailboxApi, useClass: EmulatorDevMailboxApi },
    { provide: MinicrmSyncApi, useClass: FirebaseMinicrmSyncApi },
    { provide: TravelApi, useClass: FirebaseTravelApi },
  ];
}
