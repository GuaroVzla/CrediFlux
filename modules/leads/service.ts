// Fachada de dominio: re-exporta las capacidades usadas por /api/lead-requests.
// Los cálculos siguen viviendo en sus módulos canónicos.
export {
  normalizeDni,
  checkWritePermission,
  getRequestUser,
  canAccessRecord,
  scopeRecords,
} from '@/shared/lib/db.js';
export { getStateForRequest, getPartialStateForRequest, saveStateForRequest } from '@/server/persistence/supabase-store';
export {
  buildLeadsBody,
  buildClientsBody,
  normalizeDashboardState,
} from '@/server/dashboard/builders';
export { getPublicLeadCatalog, insertPublicLead, lookupPublicClientByDni } from '@/server/leads/public-store';
export { validateLeadRequest, computeLeadEstimate, activePlans } from '@/modules/leads/lead-request';
