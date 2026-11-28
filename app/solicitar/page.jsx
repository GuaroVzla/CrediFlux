'use client';

import { useEffect, useState } from 'react';
import LeadForm from '@/components/leads/LeadForm';

/**
 * Enlace público: cualquier persona con la URL puede enviar una solicitud.
 * Si la URL trae `?ref=...`, el token firmado identifica al usuario dueño del
 * enlace y la solicitud se guarda exclusivamente para ese usuario.
 */
export default function SolicitarPage() {
  const [state, setState] = useState({ loading: true, products: [], error: '', refToken: '' });

  useEffect(() => {
    let alive = true;
    const refToken = new URLSearchParams(window.location.search).get('ref') || '';
    const query = refToken ? `?ref=${encodeURIComponent(refToken)}` : '';

    (async () => {
      try {
        const res = await fetch(`/api/lead-requests${query}`, { cache: 'no-store' });
        const data = await res.json();
        if (!alive) return;
        if (!res.ok || !data.success) {
          setState({ loading: false, products: [], refToken, error: data.error || 'No se pudo cargar el catálogo.' });
          return;
        }
        setState({ loading: false, products: Array.isArray(data.products) ? data.products : [], refToken, error: '' });
      } catch {
        if (alive) setState({ loading: false, products: [], refToken, error: 'No se pudo conectar con el servidor.' });
      }
    })();
    return () => { alive = false; };
  }, []);

  return (
    <main className="min-h-screen bg-[var(--background)] px-3 py-6 text-[var(--foreground)] sm:px-4 sm:py-8">
      <div className="mx-auto w-full max-w-3xl space-y-4">
        <header className="text-center">
          <p className="text-[10px] font-bold uppercase tracking-[0.3em] text-emerald-400">CrediFlux</p>
          <h1 className="mt-1 text-2xl font-black tracking-tight text-slate-100 sm:text-3xl">
            Solicitud de financiamiento
          </h1>
          <p className="mx-auto mt-2 max-w-xl text-xs leading-relaxed text-slate-400 sm:text-sm">
            Completa tus datos, elige el producto y las cuotas. Un administrador revisará tu solicitud.
          </p>
        </header>

        {state.loading ? (
          <div role="status" aria-live="polite" className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-xs text-slate-400 sm:text-sm">
            Cargando productos disponibles…
          </div>
        ) : state.error ? (
          <div role="alert" className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-5 text-center text-xs text-rose-300 sm:text-sm">
            {state.error}
          </div>
        ) : (
          <LeadForm products={state.products} refToken={state.refToken} />
        )}

        <footer className="text-center text-[11px] text-slate-500">
          Las condiciones finales de pago se confirman una vez aprobada la solicitud.
        </footer>
      </div>
    </main>
  );
}
