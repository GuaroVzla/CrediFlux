'use client';

import { useEffect, useState } from 'react';
import LeadForm from '@/components/leads/LeadForm';

/**
 * Enlace público: cualquier persona con la URL puede enviar una solicitud.
 * La autenticación del dashboard NO aplica aquí: la API pública expone
 * únicamente los productos con existencia y planes de cuotas activos.
 */
export default function SolicitarPage() {
  const [state, setState] = useState({ loading: true, products: [], error: '' });

  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const res = await fetch('/api/lead-requests', { cache: 'no-store' });
        const data = await res.json();
        if (!alive) return;
        if (!res.ok || !data.success) {
          setState({ loading: false, products: [], error: data.error || 'No se pudo cargar el catálogo.' });
          return;
        }
        setState({ loading: false, products: Array.isArray(data.products) ? data.products : [], error: '' });
      } catch {
        if (alive) setState({ loading: false, products: [], error: 'No se pudo conectar con el servidor.' });
      }
    })();
    return () => { alive = false; };
  }, []);

  return (
    <main className="min-h-screen bg-[var(--background)] px-4 py-10 text-[var(--foreground)]">
      <div className="mx-auto w-full max-w-4xl space-y-8">
        <header className="text-center">
          <p className="text-xs font-bold uppercase tracking-[0.3em] text-emerald-400">CrediFlux</p>
          <h1 className="mt-2 text-3xl font-black tracking-tight text-slate-100 sm:text-4xl">
            Solicitud de financiamiento
          </h1>
          <p className="mx-auto mt-3 max-w-2xl text-sm leading-relaxed text-slate-400">
            Completa tus datos, elige el producto y la cantidad de cuotas. Tu solicitud será revisada por un administrador.
          </p>
        </header>

        {state.loading ? (
          <div role="status" aria-live="polite" className="rounded-3xl border border-slate-800 bg-slate-900/60 p-10 text-center text-sm text-slate-400">
            Cargando productos disponibles…
          </div>
        ) : state.error ? (
          <div role="alert" className="rounded-3xl border border-rose-500/30 bg-rose-500/10 p-6 text-center text-sm text-rose-300">
            {state.error}
          </div>
        ) : (
          <LeadForm products={state.products} />
        )}

        <footer className="text-center text-xs text-slate-500">
          <p>Las condiciones finales de pago se confirman una vez aprobada la solicitud.</p>
        </footer>
      </div>
    </main>
  );
}
