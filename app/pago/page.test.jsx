// @vitest-environment jsdom
import '@testing-library/jest-dom/vitest';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import PagoPage from './page';
import { DNI_ERROR } from '@/shared/lib/contact-masks.js';

const getDniInput = () => screen.getByLabelText(/Número de cédula/i);

describe('PagoPage · cédula', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('muestra el prefijo V- desde el inicio', () => {
    render(<PagoPage />);
    expect(getDniInput()).toHaveValue('V-');
  });

  it('coloca los puntos de miles automáticamente', () => {
    render(<PagoPage />);
    const input = getDniInput();
    fireEvent.change(input, { target: { value: '19123456' } });
    expect(input).toHaveValue('V-19.123.456');
    fireEvent.change(input, { target: { value: 'V-5586513' } });
    expect(input).toHaveValue('V-5.586.513');
  });

  it('valida la cantidad de dígitos antes de buscar', () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    render(<PagoPage />);
    const input = getDniInput();
    fireEvent.change(input, { target: { value: 'V-123' } });
    fireEvent.click(screen.getByRole('button', { name: /Buscar/i }));

    expect(screen.getByRole('alert')).toHaveTextContent(DNI_ERROR);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('busca usando el valor formateado', async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => ({ success: true, found: false, error: 'Sin coincidencias' }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    render(<PagoPage />);
    fireEvent.change(getDniInput(), { target: { value: '19123456' } });
    fireEvent.click(screen.getByRole('button', { name: /Buscar/i }));

    await screen.findByText('Sin coincidencias');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0][0])).toContain('dni=V-19.123.456');
  });

  it('permite reportar sin comprobante declarando el monto en Bs', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ success: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          exchangeRate: { rate: 75.005 },
          client: { id: 'cli_1', name: 'Ana Pérez', dni: 'V-12345678' },
          loans: [{
            id: 'loan_1',
            type: 'producto',
            productName: 'Teléfono',
            status: 'al_dia',
            nextInstallment: { number: 1, amount: 100, dueDate: '2026-12-01' },
            pendingInstallments: 1,
            pendingBalance: 100,
            pendingList: [{ number: 1, dueDate: '2026-12-01', amount: 100 }],
            remainingPrincipal: null,
          }],
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PagoPage />);
    fireEvent.change(getDniInput(), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: /Buscar/i }));

    await screen.findByText('Teléfono');
    fireEvent.click(screen.getByRole('button', { name: /Seleccionar/i }));
    fireEvent.click(screen.getByLabelText(/No cuento con comprobante de pago/i));
    fireEvent.change(screen.getByLabelText(/Monto pagado en Bs/i), {
      target: { value: '7500.50' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Enviar reporte de pago/i }));

    await screen.findByText('Reporte enviado');
    const postCall = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(postCall).toBeTruthy();
    const formData = postCall[1].body;
    expect(formData.get('withoutReceipt')).toBe('true');
    expect(formData.get('paidAmountBs')).toBe('7500.50');
    expect(formData.get('receiptFile')).toBeNull();
  });

  it('recalcula el resumen de la deuda en tiempo real al escribir un abono', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ success: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          exchangeRate: { rate: 75.005 },
          client: { id: 'cli_1', name: 'Ana Pérez', dni: 'V-12345678' },
          loans: [{
            id: 'loan_1',
            type: 'producto',
            productName: 'Teléfono',
            status: 'al_dia',
            nextInstallment: { number: 1, amount: 100, dueDate: '2026-12-01' },
            pendingInstallments: 2,
            pendingBalance: 150,
            pendingList: [
              { number: 1, dueDate: '2026-11-15', amount: 100 },
              { number: 2, dueDate: '2026-12-15', amount: 50 },
            ],
            remainingPrincipal: null,
          }],
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PagoPage />);
    fireEvent.change(getDniInput(), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: /Buscar/i }));
    await screen.findByText('Teléfono');
    fireEvent.click(screen.getByRole('button', { name: /Seleccionar/i }));
    fireEvent.click(screen.getByRole('switch'));

    const amountInput = screen.getByLabelText(/Monto a pagar/i);
    fireEvent.change(amountInput, { target: { value: '120' } });

    const projected = screen.getByText(/Nuevo saldo proyectado/i).closest('div');
    expect(projected).toHaveTextContent('$30.00');
    expect(screen.getByText(/Aplicado a vencidas/i).closest('div')).toHaveTextContent('$100.00');
    expect(screen.getByText(/Aplicado a vigentes/i).closest('div')).toHaveTextContent('$20.00');
    expect(screen.getByText(/La cuota #2 quedará con saldo/i)).toHaveTextContent('$30.00');

    fireEvent.change(amountInput, { target: { value: '500' } });
    expect(screen.getByText(/El monto supera el saldo pendiente/i)).toHaveTextContent('$150.00');

    fireEvent.change(amountInput, { target: { value: '' } });
    expect(screen.getByText(/Ingresa un monto para ver la proyección/i)).toBeInTheDocument();
    expect(screen.getByText(/Nuevo saldo proyectado/i).closest('div')).toHaveTextContent('$150.00');
  });

  it('recalcula el resumen de la deuda de inmediato al ingresar monto en Bs sin comprobante', async () => {
    const fetchMock = vi.fn(async (url, init) => {
      if (init?.method === 'POST') {
        return { ok: true, json: async () => ({ success: true }) };
      }
      return {
        ok: true,
        json: async () => ({
          success: true,
          found: true,
          exchangeRate: { rate: 50 },
          client: { id: 'cli_1', name: 'Ana Pérez', dni: 'V-12345678' },
          loans: [{
            id: 'loan_1',
            type: 'producto',
            productName: 'Teléfono',
            status: 'al_dia',
            nextInstallment: { number: 1, amount: 100, dueDate: '2026-12-01' },
            pendingInstallments: 2,
            pendingBalance: 150,
            pendingList: [
              { number: 1, dueDate: '2026-11-15', amount: 100 },
              { number: 2, dueDate: '2026-12-15', amount: 50 },
            ],
            remainingPrincipal: null,
          }],
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    render(<PagoPage />);
    fireEvent.change(getDniInput(), { target: { value: '12345678' } });
    fireEvent.click(screen.getByRole('button', { name: /Buscar/i }));
    await screen.findByText('Teléfono');
    fireEvent.click(screen.getByRole('button', { name: /Seleccionar/i }));
    fireEvent.click(screen.getByRole('switch'));
    fireEvent.click(screen.getByLabelText(/No cuento con comprobante de pago/i));

    fireEvent.change(screen.getByLabelText(/Monto pagado en Bs/i), {
      target: { value: '6000' },
    });

    const projected = screen.getByText(/Nuevo saldo proyectado/i).closest('div');
    expect(projected).toHaveTextContent('$30.00');
    expect(screen.getByText(/Aplicado a vencidas/i).closest('div')).toHaveTextContent('$100.00');
    expect(screen.getByText(/Aplicado a vigentes/i).closest('div')).toHaveTextContent('$20.00');
  });
});
