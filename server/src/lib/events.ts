import type { Transaction } from './db';
import type { ActorType } from '../../../shared/src/model';
import { FieldValue, col } from './db';

export interface EventActor {
  type: ActorType;
  uid?: string;
  name: string;
}
export const systemActor: EventActor = { type: 'system', name: 'Rendszer' };
export const customerActor = (name: string): EventActor => ({ type: 'customer', name: `${name} (ügyféllink)` });
export const userActor = (a: { uid: string; name: string }): EventActor => ({ type: 'user', uid: a.uid, name: a.name });

export interface EventInput {
  type: string;
  message: string;
  actor: EventActor;
  workOrderId?: string;
  siteId?: string;
  customerId?: string;
  visitId?: string;
  data?: Record<string, unknown>;
}

/** Napló-bejegyzés (csak hozzáfűzés). Tranzakcióban vagy önállóan. */
export function addEvent(tx: Transaction | null, e: EventInput): void | Promise<unknown> {
  const ref = col.events().doc();
  const doc = { ...e, at: FieldValue.serverTimestamp() };
  if (tx) {
    tx.set(ref, doc);
    return;
  }
  return ref.set(doc);
}
