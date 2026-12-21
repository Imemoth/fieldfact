/** A böngészőből hívható műveletek: POST /api/<név>. */
import { setupPassword } from '../account';
import { startVisit, completeVisit, getWorkOrderPdf } from '../fieldwork';
import type { Callable } from '../lib/callable';
import { runMinicrmSync, setMinicrmPairing, refreshFromMinicrm } from '../minicrmSync';
import { publicLinkBook, publicLinkCancel, publicLinkContext, publicLinkSlots } from '../publicLink';
import { suggestSlots, scheduleVisit, cancelVisit } from '../scheduling';
import { inviteStaff, updateStaff, resendInvite } from '../staff';
import { saveTechnicianProfile, addAbsence, removeAbsence } from '../technicians';
import { travelOptions, dayTravel, setSiteLocation, setTechnicianHome, geocodeSites, geocodeStatus, mapData } from '../travel';
import { createWorkOrder, updateWorkOrder, cancelWorkOrder, deleteWorkOrder, sendBookingLink, revokeBookingLinks } from '../workOrders';

/**
 * Az ügyféllinkes foglalás csak ott érhető el, ahol a FieldFact maga értesíti az ügyfelet (helyi próba).
 * MiniCRM-mel összekötött üzemben az ügyfélkommunikáció a MiniCRM-ből megy.
 */
const CUSTOMER_LINKS = { sendBookingLink, revokeBookingLinks, publicLinkContext, publicLinkSlots, publicLinkBook, publicLinkCancel };

const ALWAYS = {
  setupPassword,
  inviteStaff,
  updateStaff,
  resendInvite,
  saveTechnicianProfile,
  addAbsence,
  removeAbsence,
  createWorkOrder,
  updateWorkOrder,
  cancelWorkOrder,
  deleteWorkOrder,
  suggestSlots,
  scheduleVisit,
  cancelVisit,
  startVisit,
  completeVisit,
  getWorkOrderPdf,
  runMinicrmSync,
  refreshFromMinicrm,
  setMinicrmPairing,
  travelOptions,
  dayTravel,
  setSiteLocation,
  setTechnicianHome,
  geocodeSites,
  geocodeStatus,
  mapData,
};

export function callables(opts: { customerLinks: boolean }): Map<string, Callable> {
  return new Map(Object.entries({ ...ALWAYS, ...(opts.customerLinks ? CUSTOMER_LINKS : {}) }) as unknown as [string, Callable][]);
}
