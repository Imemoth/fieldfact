/**
 * A Netlify alatt elérhető hívható műveletek (docs/NETLIFY.md).
 * Kimarad: az ügyféllinkes foglalás (publicLink*, sendBookingLink, revokeBookingLinks) – MiniCRM-mel
 * összekötött üzemben az ügyfélkommunikáció a MiniCRM-ből megy –, és a csak emulátoros devMailbox.
 */
import { inviteStaff, updateStaff, resendInvite } from '../staff';
import { saveTechnicianProfile, addAbsence, removeAbsence } from '../technicians';
import { createWorkOrder, updateWorkOrder, cancelWorkOrder, deleteWorkOrder } from '../workOrders';
import { suggestSlots, scheduleVisit, cancelVisit } from '../scheduling';
import { startVisit, completeVisit, getWorkOrderPdf } from '../fieldwork';
import { runMinicrmSync, setMinicrmPairing, refreshFromMinicrm } from '../minicrmSync';
import { refreshLists } from '../lists';
import { travelOptions, dayTravel, setSiteLocation, setTechnicianHome, geocodeSites, geocodeStatus, mapData } from '../travel';
import type { RunnableCallable } from './callableAdapter';

export const NETLIFY_CALLABLES: Record<string, RunnableCallable> = {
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
  refreshLists,
  setMinicrmPairing,
  travelOptions,
  dayTravel,
  setSiteLocation,
  setTechnicianHome,
  geocodeSites,
  geocodeStatus,
  mapData,
} as unknown as Record<string, RunnableCallable>;
