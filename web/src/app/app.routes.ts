import type { Routes } from '@angular/router';
import { redirectHome, requireRoles } from './core/guards';

export const routes: Routes = [
  { path: '', pathMatch: 'full', canActivate: [redirectHome], children: [] },
  { path: 'belepes', title: 'Belépés – FieldFact', loadComponent: () => import('./features/auth/login.page').then((m) => m.LoginPage) },
  { path: 'jelszo-beallitas', title: 'Jelszó beállítása – FieldFact', loadComponent: () => import('./features/auth/set-password.page').then((m) => m.SetPasswordPage) },
  { path: 'jelszo-beallitas/:token', title: 'Jelszó beállítása – FieldFact', loadComponent: () => import('./features/auth/set-password.page').then((m) => m.SetPasswordPage) },
  { path: 'nincs-jogosultsag', title: 'Nincs jogosultság – FieldFact', loadComponent: () => import('./features/auth/no-access.page').then((m) => m.NoAccessPage) },
  { path: 'foglalas/:token', title: 'Időpontfoglalás – FieldFact', loadComponent: () => import('./features/booking/booking.page').then((m) => m.BookingPage) },
  { path: 'fejleszto/levelek', title: 'Levélnézet – FieldFact', loadComponent: () => import('./features/dev/mailbox.page').then((m) => m.MailboxPage) },

  { path: 'szervezes', title: 'Naptár – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/dispatch/dispatch.page').then((m) => m.DispatchPage) },
  { path: 'terkep', title: 'Térkép – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/map/map.page').then((m) => m.MapPage) },
  { path: 'munkalapok', title: 'Munkalapok – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/work-orders/work-order-list.page').then((m) => m.WorkOrderListPage) },
  { path: 'munkalapok/uj', title: 'Új munkalap – FieldFact', canActivate: [requireRoles('dispatcher')], loadComponent: () => import('./features/work-orders/work-order-new.page').then((m) => m.WorkOrderNewPage) },
  { path: 'munkalapok/:id', title: 'Munkalap – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/work-orders/work-order-detail.page').then((m) => m.WorkOrderDetailPage) },
  { path: 'ugyfelek', title: 'Ügyfelek – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/customers/customer-list.page').then((m) => m.CustomerListPage) },
  { path: 'ugyfelek/:id', title: 'Ügyfél – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/customers/customer-detail.page').then((m) => m.CustomerDetailPage) },
  { path: 'objektumok', title: 'Objektumok – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/sites/site-list.page').then((m) => m.SiteListPage) },
  { path: 'objektumok/:id', title: 'Objektum – FieldFact', canActivate: [requireRoles('dispatcher', 'viewer')], loadComponent: () => import('./features/sites/site-detail.page').then((m) => m.SiteDetailPage) },
  { path: 'technikusok', title: 'Technikusok – FieldFact', canActivate: [requireRoles('dispatcher', 'admin', 'viewer')], loadComponent: () => import('./features/technicians/technician-list.page').then((m) => m.TechnicianListPage) },
  { path: 'technikusok/:id', title: 'Technikus – FieldFact', canActivate: [requireRoles('dispatcher', 'admin', 'viewer')], loadComponent: () => import('./features/technicians/technician-detail.page').then((m) => m.TechnicianDetailPage) },
  { path: 'feladataim', title: 'Feladataim – FieldFact', canActivate: [requireRoles('technician')], loadComponent: () => import('./features/field/my-tasks.page').then((m) => m.MyTasksPage) },
  { path: 'feladataim/:id', title: 'Kiszállás – FieldFact', canActivate: [requireRoles('technician')], loadComponent: () => import('./features/field/visit.page').then((m) => m.VisitPage) },
  { path: 'admin/munkatarsak', title: 'Munkatársak – FieldFact', canActivate: [requireRoles('admin')], loadComponent: () => import('./features/admin/staff.page').then((m) => m.StaffPage) },
  { path: 'admin/minicrm', title: 'MiniCRM szinkron – FieldFact', canActivate: [requireRoles('admin', 'dispatcher')], loadComponent: () => import('./features/admin/minicrm.page').then((m) => m.MinicrmPage) },
  { path: 'admin/beallitasok', title: 'Beállítások – FieldFact', canActivate: [requireRoles('admin')], loadComponent: () => import('./features/admin/settings.page').then((m) => m.SettingsPage) },
  { path: '**', title: 'Nincs ilyen oldal – FieldFact', loadComponent: () => import('./features/auth/no-access.page').then((m) => m.NoAccessPage) },
];
