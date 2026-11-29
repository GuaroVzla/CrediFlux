/**
 * Resuelve el cliente real que debe quedar preseleccionado al aprobar una
 * solicitud pública. Se usa del lado del cliente (sin dependencias de servidor).
 */

/** Iguala la normalización de cédulas del backend (`shared/lib/db.js`). */
export function normalizeDniKey(value) {
  return String(value ?? '').replace(/[^0-9a-zA-Z]/g, '').toLowerCase();
}

/**
 * El PATCH de aprobación devuelve el cliente con el id del estado legado
 * (`cli_*`). En Supabase ese id se persiste como UUID v5, así que hay que
 * emparejarlo con la lista refrescada del dashboard, primero por id y luego
 * por cédula normalizada.
 *
 * @param {{id?: string|number, name?: string, dni?: string}|null} approvedClient cliente devuelto por la aprobación
 * @param {Array<{id?: string|number, name?: string, dni?: string}>} clients lista actualizada de clientes del tenant
 * @param {string} fallbackDni cédula de la solicitud si el cliente no trae una
 * @returns {{id?: string|number, name?: string, dni?: string}|null} cliente de la lista, o null si no hay coincidencia
 */
export function resolveApprovedClient(approvedClient, clients, fallbackDni = '') {
  if (!approvedClient) return null;
  const list = Array.isArray(clients) ? clients : [];

  if (approvedClient.id != null) {
    const byId = list.find(
      (client) => client && String(client.id) === String(approvedClient.id)
    );
    if (byId) return byId;
  }

  const dniKey = normalizeDniKey(approvedClient.dni || fallbackDni);
  if (!dniKey) return null;

  return list.find((client) => client && normalizeDniKey(client.dni) === dniKey) || null;
}
