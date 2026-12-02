import 'server-only';
import { randomUUID } from 'crypto';
import { isSupabaseConfigured } from '@/server/supabase/env';
import { getSupabaseAdminClientOrNull } from '@/server/supabase/admin';
import { getAppState, saveAppStateWithResult } from '@/server/persistence/persistence.js';
import { getProductInstallmentPlans, isCashProduct } from '@/modules/products/pricing';
import type { LeadProductLike } from '@/modules/leads/lead-request';
import { LeadLinkError } from '@/server/leads/link-token';

type AnyRecord = Record<string, any>;

const CANONICAL_UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function uuidOrRandom(value: unknown): string {
  const id = String(value || '');
  return CANONICAL_UUID_RE.test(id) ? id.toLowerCase() : randomUUID();
}

function text(value: unknown): string | null {
  if (value == null) return null;
  const s = String(value).trim();
  return s ? s : null;
}

function num(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}

function int(value: unknown, fallback = 0): number {
  const n = Math.trunc(num(value));
  return n || fallback;
}

/**
 * El formulario es público: no hay sesión del solicitante. En Supabase se
 * resuelve al administrador dueño del catálogo y se escribe con service_role.
 */
async function resolveSupabaseOwner(admin: any): Promise<string> {
  const { data, error } = await admin
    .from('profiles')
    .select('id, role, is_active, created_at')
    .eq('role', 'admin')
    .order('created_at', { ascending: true })
    .limit(10);
  if (error) throw new Error(`No se pudo resolver el destinatario de la solicitud: ${error.message}`);
  const profiles = (data || []) as AnyRecord[];
  const owner = profiles.find((p) => p.is_active !== false) || profiles[0];
  if (!owner?.id) throw new Error('No hay un administrador configurado para recibir solicitudes');
  return String(owner.id);
}

/** Un enlace sólo puede apuntar a un perfil activo y existente. */
async function resolveSupabaseOwnerById(admin: any, ownerId: string): Promise<string> {
  const { data, error } = await (admin as any)
    .from('profiles')
    .select('id, is_active')
    .eq('id', ownerId)
    .maybeSingle();
  if (error) throw new Error(`No se pudo validar el enlace de solicitud: ${error.message}`);
  if (!data?.id || data.is_active === false) throw new LeadLinkError('El enlace de solicitud no es válido');
  return String(data.id);
}

function mapProductRow(row: AnyRecord): LeadProductLike {
  return {
    id: row.id,
    name: row.name,
    costPrice: num(row.cost_price),
    stock: int(row.stock),
    installmentRates: row.installment_rates && typeof row.installment_rates === 'object'
      ? row.installment_rates
      : {},
    isCash: Boolean(row.is_cash) || isCashProduct(row),
    isActive: row.is_active !== false,
    category: row.category,
  };
}

/**
 * Sólo productos activos con un plan de cuotas con tasa activa. En efectivo
 * NO se exige existencia: el switch Activo/Inactivo es la única validación.
 */
function availableProducts(products: LeadProductLike[]): LeadProductLike[] {
  return products
    .filter((p) =>
      p.isActive !== false
      && getProductInstallmentPlans(p).length > 0
      && (isCashProduct(p) || num(p.stock) > 0))
    .map((p) => ({
      ...p,
      isActive: p.isActive !== false,
      isCash: Boolean(p.isCash) || isCashProduct(p),
    }));
}

export type PublicCatalog = {
  products: LeadProductLike[];
  ownerId: string | null;
  mode: 'legacy' | 'supabase';
};

/**
 * `ownerId` viene del token firmado del enlace. Sin token se mantiene el
 * comportamiento legado (catálogo del primer administrador activo).
 */
export async function getPublicLeadCatalog(options: { ownerId?: string | null } = {}): Promise<PublicCatalog> {
  const requestedOwner = options.ownerId ? String(options.ownerId) : null;

  if (!isSupabaseConfigured()) {
    const state = await getAppState();
    const users = Array.isArray(state.users) ? state.users : [];
    let products = Array.isArray(state.products) ? state.products : [];
    let owner = users.find((u: AnyRecord) => u?.role === 'admin')?.id || 'usr_admin';

    if (requestedOwner) {
      const tenant = users.find((u: AnyRecord) => String(u?.id) === requestedOwner);
      if (!tenant || tenant.isActive === false) throw new LeadLinkError('El enlace de solicitud no es válido');
      owner = requestedOwner;
      products = products.filter((p: AnyRecord) => String(p?.userId) === requestedOwner);
    }

    return { products: availableProducts(products), ownerId: String(owner), mode: 'legacy' };
  }

  const admin = getSupabaseAdminClientOrNull();
  if (!admin) throw new Error('Supabase admin no configurado para el formulario público');
  const ownerId = requestedOwner
    ? await resolveSupabaseOwnerById(admin, requestedOwner)
    : await resolveSupabaseOwner(admin);
  // Sin filtro de stock: los productos de efectivo pueden tener stock 0 y
  // seguir disponibles mientras el switch esté Activo. El filtro final vive en
  // `availableProducts` para aplicar la misma regla en modo legacy y Supabase.
  const { data, error } = await (admin as any)
    .from('products')
    .select('*')
    .eq('user_id', ownerId);
  if (error) throw new Error(`No se pudo cargar el catálogo público: ${error.message}`);
  return {
    products: availableProducts((data || []).map(mapProductRow)),
    ownerId,
    mode: 'supabase',
  };
}

export async function lookupPublicClientByDni(options: {
  ownerId?: string | null;
  dni: string;
}): Promise<{ name: string; phone: string; address: string } | null> {
  const targetDigits = String(options.dni || '').replace(/\D/g, '');
  if (targetDigits.length < 6) return null;
  const requestedOwner = options.ownerId ? String(options.ownerId) : null;

  if (!isSupabaseConfigured()) {
    const state = await getAppState();
    const clients = Array.isArray(state.clients) ? state.clients : [];
    const match = clients.find((c: AnyRecord) => {
      if (requestedOwner && String(c?.userId || '') !== requestedOwner) return false;
      return String(c?.dni || '').replace(/\D/g, '') === targetDigits;
    });
    if (!match) return null;
    return {
      name: String(match.name || ''),
      phone: String(match.phone || ''),
      address: String(match.address || ''),
    };
  }

  const admin = getSupabaseAdminClientOrNull();
  if (!admin) return null;
  const ownerId = requestedOwner
    ? await resolveSupabaseOwnerById(admin, requestedOwner)
    : await resolveSupabaseOwner(admin);
  const { data, error } = await (admin as any)
    .from('clients')
    .select('name,phone,address,dni')
    .eq('user_id', ownerId);
  if (error || !Array.isArray(data)) return null;
  const match = data.find((c: AnyRecord) => String(c?.dni || '').replace(/\D/g, '') === targetDigits);
  if (!match) return null;
  return {
    name: String(match.name || ''),
    phone: String(match.phone || ''),
    address: String(match.address || ''),
  };
}

export function leadRow(userId: string, lead: AnyRecord): AnyRecord {
  const status = ['pendiente', 'aprobada', 'rechazada'].includes(lead.status) ? lead.status : 'pendiente';
  return {
    id: uuidOrRandom(lead.id),
    user_id: userId,
    name: String(lead.name || ''),
    dni: String(lead.dni || ''),
    phone: text(lead.phone),
    address: text(lead.address),
    product_id: lead.productId ? uuidOrRandom(lead.productId) : null,
    product_name: text(lead.productName),
    quantity: int(lead.quantity, 1),
    down_payment: num(lead.downPayment),
    installment_count: int(lead.installmentCount, 1),
    interest_rate: num(lead.interestRate),
    principal: num(lead.principal),
    estimated_total: num(lead.totalAmount),
    estimated_installment: num(lead.installmentAmount),
    status,
    notes: text(lead.notes),
    decided_at: lead.decidedAt || null,
    decided_by: lead.decidedBy ? uuidOrRandom(lead.decidedBy) : null,
    client_id: lead.clientId ? uuidOrRandom(lead.clientId) : null,
    loan_id: lead.loanId ? uuidOrRandom(lead.loanId) : null,
    metadata: lead.metadata && typeof lead.metadata === 'object' ? lead.metadata : {},
    created_at: lead.createdAt || new Date().toISOString(),
    updated_at: lead.updatedAt || new Date().toISOString(),
  };
}

export async function insertPublicLead(
  lead: AnyRecord,
  options: { ownerId?: string | null } = {},
): Promise<AnyRecord> {
  const explicitOwner = options.ownerId ? String(options.ownerId) : null;

  if (!isSupabaseConfigured()) {
    const state = await getAppState();
    if (!Array.isArray(state.leads)) state.leads = [];
    state.leads.unshift(lead);
    const result = await saveAppStateWithResult(state);
    if (!result.ok) throw new Error(result.error || 'No se pudo guardar la solicitud');
    return lead;
  }

  const admin = getSupabaseAdminClientOrNull();
  if (!admin) throw new Error('Supabase admin no configurado para el formulario público');
  const ownerId = explicitOwner
    || (lead.userId ? String(lead.userId) : await resolveSupabaseOwner(admin));
  // El ID interno (`lead_*`) se transforma en UUID al persistir. Devuelve el ID
  // real de la fila para que la respuesta pública y el evento del dashboard
  // usen el mismo identificador que luego consulta la aprobación.
  const { data, error } = await (admin as any)
    .from('lead_requests')
    .insert(leadRow(ownerId, lead))
    .select('id')
    .single();
  if (error) throw new Error(`No se pudo guardar la solicitud: ${error.message}`);
  if (!data?.id) throw new Error('No se pudo confirmar el identificador de la solicitud guardada');
  return { ...lead, id: String(data.id) };
}
