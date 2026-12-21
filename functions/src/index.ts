/** FieldFact Cloud Functions – szerveroldali üzleti műveletek (docs/ARCHITECTURE.md 4. fejezet). */
import { setGlobalOptions } from 'firebase-functions/v2';
import { REGION } from './lib/firebase';

setGlobalOptions({ region: REGION, maxInstances: 10 });

export { inviteStaff, updateStaff, resendInvite } from './staff';
export { saveTechnicianProfile, addAbsence, removeAbsence } from './technicians';
export { createWorkOrder, updateWorkOrder, cancelWorkOrder, deleteWorkOrder, sendBookingLink, revokeBookingLinks } from './workOrders';
export { suggestSlots, scheduleVisit, cancelVisit } from './scheduling';
export { startVisit, completeVisit, getWorkOrderPdf } from './fieldwork';
export { publicLinkContext, publicLinkSlots, publicLinkBook, publicLinkCancel } from './publicLink';
export { devMailbox } from './devMailbox';
export { runMinicrmSync, minicrmScheduledSync, minicrmWebhook, setMinicrmPairing, refreshFromMinicrm } from './minicrmSync';
export { refreshLists } from './lists';
export { travelOptions, dayTravel, setSiteLocation, setTechnicianHome, geocodeSites, geocodeStatus, mapData } from './travel';
