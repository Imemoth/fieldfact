import type { Role, VisitOutcome, VisitStatus, WorkOrderStatus } from './model';

export const WORK_ORDER_STATUS_LABELS: Record<WorkOrderStatus, string> = {
  unscheduled: 'Ütemezésre vár',
  scheduled: 'Ütemezve',
  in_progress: 'Folyamatban',
  completed: 'Lezárva',
  cancelled: 'Visszavonva',
};
export const VISIT_STATUS_LABELS: Record<VisitStatus, string> = {
  scheduled: 'Ütemezve',
  in_progress: 'Folyamatban',
  completed: 'Befejezve',
  cancelled: 'Lemondva',
};
export const VISIT_OUTCOME_LABELS: Record<VisitOutcome, string> = {
  done: 'Elvégezve',
  followup_required: 'További kiszállás szükséges',
};
export const ROLE_LABELS: Record<Role, string> = {
  admin: 'Adminisztrátor',
  dispatcher: 'Munkaszervező',
  technician: 'Technikus',
  viewer: 'Megtekintő',
};

export type WorkOrderAction =
  | 'schedule'
  | 'reschedule'
  | 'cancelVisit'
  | 'start'
  | 'completeDone'
  | 'completeFollowup'
  | 'cancelWorkOrder'
  | 'sendLink'
  | 'edit';

/** Munkalap-állapotgép (docs/WORKFLOWS.md 2.1). `null` = nem megengedett. */
const TRANSITIONS: Record<WorkOrderStatus, Partial<Record<WorkOrderAction, WorkOrderStatus>>> = {
  unscheduled: { schedule: 'scheduled', cancelWorkOrder: 'cancelled', sendLink: 'unscheduled', edit: 'unscheduled' },
  scheduled: {
    reschedule: 'scheduled',
    cancelVisit: 'unscheduled',
    start: 'in_progress',
    sendLink: 'scheduled',
    edit: 'scheduled',
  },
  in_progress: { completeDone: 'completed', completeFollowup: 'unscheduled' },
  completed: {},
  cancelled: {},
};

export function nextWorkOrderStatus(current: WorkOrderStatus, action: WorkOrderAction): WorkOrderStatus | null {
  return TRANSITIONS[current][action] ?? null;
}
export function canPerform(current: WorkOrderStatus, action: WorkOrderAction): boolean {
  return nextWorkOrderStatus(current, action) !== null;
}

export function hasRole(roles: readonly string[] | undefined | null, ...wanted: Role[]): boolean {
  return !!roles && wanted.some((r) => roles.includes(r));
}

/** Kezdőoldal szerepkör szerint (docs/UX.md 2). */
export function homeRouteFor(roles: readonly Role[]): string {
  if (roles.includes('dispatcher')) return '/szervezes';
  if (roles.includes('technician')) return '/feladataim';
  if (roles.includes('viewer')) return '/szervezes';
  if (roles.includes('admin')) return '/admin/munkatarsak';
  return '/nincs-jogosultsag';
}
