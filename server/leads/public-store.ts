import 'server-only';
import { randomUUID } from 'crypto';
import { isSupabaseConfigured } from '@/server/supabase/env';
import { getSupabaseAdminClientOrNull } from '@/server/supabase/admin';
import { getAppState, saveAppStateWithResult } from '@/server/persistence/persistence.js';
import { getProductInstallmentPlans } from '@/modules/products/pricing';
import type { LeadProductLike } from '@/modules/leads/lead-request';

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

function mapProductRow(row: AnyRecord): LeadProductLike {
  return {
    id: row.id,
    name: row.name,
    costPrice: num(row.cost_price),
    stock: int(row.stock),
    installmentRates: row.installment_rates && typeof row.installment_rates === 'object'
      ? row.installment_rates
      : {},
    isCash: Boolean(row.is_cash),
    category: row.category,
  };
}

/** Sólo productos con existencia y al menos un plan de cuotas con tasa activa. */
function availableProducts(products: LeadProductLike[]): LeadProductLike[] {
  return products.filter((p) =>
    num(p.stock) > 0 && getProductInstallmentPlans(p).length > 0);
}

export type PublicCatalog = {
  products: LeadProductLike[];
  ownerId: string | null;
  mode: 'legacy' | 'supabase';
};

export async function getPublicLeadCatalog(): Promise<PublicCatalog> {
  if (!isSupabaseConfigured()) {
    const state = await getAppState();
    const products = Array.isArray(state.products) ? state.products : [];
    const owner = (Array.isArray(state.users) ? state.users : [])
      .find((u: AnyRecord) => u?.role === 'admin')?.id || 'usr_admin';
    return { products: availableProducts(products), ownerId: String(owner), mode: 'legacy' };
  }

  const admin = getSupabaseAdminClientOrNull();
  if (!admin) throw new Error('Supabase admin no configurado para el formulario público');
  const ownerId = await resolveSupabaseOwner(admin);
  const { data, error } = await (admin as any)
    .from('products')
    .select('*')
    .eq('user_id', ownerId)
    .gt('stock', 0);
  if (error) throw new Error(`No se pudo cargar el catálogo público: ${error.message}`);
  return {
    products: availableProducts((data || []).map(mapProductRow)),
    ownerId,
    mode: 'supabase',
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

export async function insertPublicLead(lead: AnyRecord): Promise<AnyRecord> {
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
  const ownerId = await resolveSupabaseOwner(admin);
  const { error } = await (admin as any).from('lead_requests').insert(leadRow(ownerId, lead));
  if (error) throw new Error(`No se pudo guardar la solicitud: ${error.message}`);
  return lead;
}
