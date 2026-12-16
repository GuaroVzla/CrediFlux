import { NextResponse } from 'next/server';
import {
  checkWritePermission, getRequestUser, canAccessRecord, parseReceiptWithAI,
  getStateForRequest, getPartialStateForRequest, saveStateForRequest, persistenceInfo,
  buildEcommerceBody, normalizeDashboardState, saveUpload, resolveUploadUrl, resolveUploadUrls,
} from '@/modules/ecommerce/service';
import { parseVisualSignature } from '@/shared/lib/visual-signature.js';
import { deleteUpload } from '@/server/services/uploads.js';
import { normalizeImageMime, validateImageBuffer } from '@/server/security/image-signature';
import { OcrNotConfiguredError, resolveOcrRuntimeConfig } from '@/server/ocr/global-config';
import { resolveGlobalOcrPatterns, type GlobalOcrPatternDto } from '@/server/ocr/global-patterns';

// El OCR local (Tesseract.js) y las llamadas a proveedores externos pueden tardar;
// 300 s es el máximo de Hobby. Límite de payload de Vercel: 4.5 MB.
export const maxDuration = 300;
const MAX_RECEIPT_BYTES = 4 * 1024 * 1024; // 4 MB (margen bajo el límite de Vercel)

/** Expone el banco emisor con el nombre esperado por la UI sin quitar `bancoOrigen`. */
function withBancoEmisor(ocr: any) {
  if (!ocr) return ocr;
  const bancoEmisor = ocr?.data?.bancoOrigen || 'Desconocido';
  return { ...ocr, data: { ...(ocr.data || {}), banco_emisor: bancoEmisor } };
}

export async function GET(request: Request) {
  try {
    const db = await getPartialStateForRequest(request, ['ecommerce', 'exchangeRates']);
    normalizeDashboardState(db);
    const currentUser = getRequestUser(request, db);
    if (!currentUser) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const chronological = db.ecommerce.slice().reverse(); // oldest first
    // El bucket `receipts` es privado: convertimos las referencias `supabase://`
    // guardadas en BD en URLs firmadas vigentes para que el navegador las abra.
    const resolvedReceiptUrls = await resolveUploadUrls(chronological.map((t: any) => t.receiptUrl));
    const { searchParams } = new URL(request.url);

    return NextResponse.json({
      ...buildEcommerceBody(db, currentUser, resolvedReceiptUrls, searchParams),
      exchangeRates: Array.isArray(db.exchangeRates) ? db.exchangeRates : [],
    });
  } catch (error) {
    console.error('Ecommerce GET error:', error);
    return NextResponse.json({ success: false, error: 'Error al obtener transacciones' }, { status: 500 });
  }
}

export async function POST(request: Request) {
  try {
    const db = await getStateForRequest(request);
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }
    const currentUser = perm.user || getRequestUser(request, db);
    if (!currentUser) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const formData = await request.formData();

    // Type: 'venta_usdt' | 'compra_usdt' (from UI) -> stored as 'venta' | 'compra'
    const rawType = formData.get('type') || 'venta';
    const type = rawType === 'compra_usdt' ? 'compra' : rawType === 'venta_usdt' ? 'venta' : rawType;

    // BCV rate sent from frontend state (dolarRates.oficial)
    const bcvRate = Number(formData.get('bcvRate')) || 0;

    // Movimiento físico: sin OCR, sin Bs, monto en USD + moneda.
    const isPhysical = String(formData.get('physical') || '') === 'true';
    if (isPhysical) {
      const PHYSICAL_CURRENCIES = ['USDT', 'Dólar físico', 'Zelle', 'Zinli'];
      const amountUSD = Number(Number(formData.get('amountUSD') || 0).toFixed(2));
      const currency = String(formData.get('currency') || '').trim();
      const date = String(formData.get('date') || '').trim() || new Date().toISOString().split('T')[0];

      if (type !== 'venta' && type !== 'compra') {
        return NextResponse.json({ success: false, error: 'Tipo de operación inválido.' }, { status: 400 });
      }
      if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
        return NextResponse.json({ success: false, error: 'El monto en USD debe ser mayor a cero.' }, { status: 400 });
      }
      if (!PHYSICAL_CURRENCIES.includes(currency)) {
        return NextResponse.json({ success: false, error: 'Selecciona una moneda válida.' }, { status: 400 });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return NextResponse.json({ success: false, error: 'La fecha debe tener formato YYYY-MM-DD.' }, { status: 400 });
      }

      const ownerId = currentUser.id;
      const newTransaction = {
        id: 'ecom_' + Date.now(),
        userId: ownerId,
        type,
        date,
        bankOrigin: currency,
        bankDestination: '',
        reference: `FIS-${Date.now().toString().slice(-6)}`,
        amountBs: 0,
        amountUSD,
        bcvRate: 0,
        receiptUrl: null,
        manual: true,
        rawOcr: null,
        ocrProvider: 'Fisico',
        metadata: { channel: 'physical', currency },
        createdAt: new Date().toISOString()
      };

      if (!db.ecommerce) db.ecommerce = [];
      db.ecommerce.push(newTransaction);
      const saved = await saveStateForRequest(request, db);
      if (!saved) {
        return NextResponse.json({ success: false, error: 'No se pudo guardar el movimiento físico.' }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        message: `Movimiento físico ${type === 'compra' ? 'de compra' : 'de venta'} registrado`,
        transaction: newTransaction,
        persistence: persistenceInfo(),
      });
    }

    // Cambio de fondos: movimiento con ganancia por porcentaje. Se guarda en
    // ecommerce_transactions (metadata.channel='change') para no alterar el esquema.
    const isChange = String(formData.get('change') || '') === 'true';
    if (isChange) {
      const CHANGE_FUNDS = ['USD Fiat', 'USDT', 'Zelle', 'Zinli', 'Wally', 'PayPal', 'Airtm', 'Bybit', 'Crypto Pay'];
      const CHANGE_PERCENTAGES = [1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5, 5.5, 6, 6.5];
      const origin = String(formData.get('origin') || '').trim();
      const destination = String(formData.get('destination') || '').trim();
      const amountUSD = Number(Number(formData.get('amountUSD') || 0).toFixed(2));
      const percentage = Number(formData.get('percentage'));
      const date = String(formData.get('date') || '').trim() || new Date().toISOString().split('T')[0];

      if (!CHANGE_FUNDS.includes(origin)) {
        return NextResponse.json({ success: false, error: 'Selecciona un origen de fondos válido.', code: 'INVALID_CHANGE_ORIGIN' }, { status: 400 });
      }
      if (!CHANGE_FUNDS.includes(destination)) {
        return NextResponse.json({ success: false, error: 'Selecciona una cuenta destino válida.', code: 'INVALID_CHANGE_DESTINATION' }, { status: 400 });
      }
      if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
        return NextResponse.json({ success: false, error: 'El monto de cambio debe ser mayor a cero.', code: 'INVALID_CHANGE_AMOUNT' }, { status: 400 });
      }
      if (!CHANGE_PERCENTAGES.includes(percentage)) {
        return NextResponse.json({ success: false, error: 'Selecciona un porcentaje válido.', code: 'INVALID_CHANGE_PERCENTAGE' }, { status: 400 });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return NextResponse.json({ success: false, error: 'La fecha debe tener formato YYYY-MM-DD.', code: 'INVALID_DATE' }, { status: 400 });
      }

      const profitUsd = Number(((amountUSD * percentage) / 100).toFixed(2));
      const totalUsd = Number((amountUSD + profitUsd).toFixed(2));
      const newTransaction = {
        id: 'chg_' + Date.now(),
        userId: currentUser.id,
        type: 'venta',
        date,
        bankOrigin: origin,
        bankDestination: destination,
        reference: `CHG-${Date.now().toString().slice(-8)}`,
        amountBs: 0,
        amountUSD,
        bcvRate: 0,
        receiptUrl: null,
        manual: true,
        rawOcr: null,
        ocrProvider: 'Cambio',
        metadata: {
          channel: 'change',
          originFunds: origin,
          destinationAccount: destination,
          percentage,
          profitUsd,
          totalUsd,
        },
        createdAt: new Date().toISOString(),
      };

      if (!db.ecommerce) db.ecommerce = [];
      db.ecommerce.push(newTransaction);
      const saved = await saveStateForRequest(request, db);
      if (!saved) {
        return NextResponse.json({ success: false, error: 'No se pudo guardar el cambio en la base de datos.' }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        message: 'Cambio registrado exitosamente',
        transaction: newTransaction,
        persistence: persistenceInfo(),
      });
    }

    // Capital P2P: fondo de trabajo registrado sin comprobante. Se guarda en
    // ecommerce_transactions (metadata.channel='capital_p2p') para no alterar
    // el esquema; el KPI Capital P2P suma estos montos.
    const isCapitalP2P = String(formData.get('capitalP2P') || '').trim() === 'true';
    if (isCapitalP2P) {
      const amountUSD = Number(Number(formData.get('amountUSD') || 0).toFixed(2));
      const date = String(formData.get('date') || '').trim() || new Date().toISOString().split('T')[0];
      const note = String(formData.get('note') || '').trim().slice(0, 200);

      if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
        return NextResponse.json({ success: false, error: 'El monto de capital debe ser mayor a cero.', code: 'INVALID_CAPITAL_AMOUNT' }, { status: 400 });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return NextResponse.json({ success: false, error: 'La fecha debe tener formato YYYY-MM-DD.', code: 'INVALID_DATE' }, { status: 400 });
      }

      const newTransaction = {
        id: 'cap_' + Date.now(),
        userId: currentUser.id,
        type: 'venta',
        date,
        bankOrigin: 'Capital P2P',
        bankDestination: '',
        reference: `CAP-${Date.now().toString().slice(-8)}`,
        amountBs: 0,
        amountUSD,
        bcvRate: 0,
        receiptUrl: null,
        manual: true,
        rawOcr: null,
        ocrProvider: 'Capital P2P',
        metadata: { channel: 'capital_p2p', note },
        createdAt: new Date().toISOString(),
      };

      if (!db.ecommerce) db.ecommerce = [];
      db.ecommerce.push(newTransaction);
      const saved = await saveStateForRequest(request, db);
      if (!saved) {
        return NextResponse.json({ success: false, error: 'No se pudo guardar el capital P2P en la base de datos.' }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        message: 'Capital P2P registrado exitosamente',
        transaction: newTransaction,
        persistence: persistenceInfo(),
      });
    }

    const manualDate = formData.get('date');
    const manualRef = formData.get('reference');
    const isManual = String(formData.get('manual') || '') === 'true';    const manualBankOrigin = String(formData.get('bankOrigin') || '').trim();
    const manualReference = String(formData.get('reference') || '').trim();
    const file = formData.get('receiptFile');
    const visualSignature = parseVisualSignature(formData.get('visualSignature'));

    let receiptUrl: string | null = null;
    let ocrResult = null;
    let patternResult: Awaited<ReturnType<typeof resolveGlobalOcrPatterns>> | null = null;
    let registeredPatterns: GlobalOcrPatternDto[] = [];

    // If a file was uploaded, run OCR with pattern cross-validation
    if (file && typeof file === 'object' && file.size > 0) {
      // Validar tamaño antes de leer el buffer: Vercel corta bodies > 4.5 MB.
      if (file.size > MAX_RECEIPT_BYTES) {
        return NextResponse.json({
          success: false,
          error: `El comprobante pesa ${(file.size / (1024 * 1024)).toFixed(1)} MB y supera el máximo de 4 MB. Comprime o reduce la imagen e inténtalo de nuevo.`,
          code: 'PAYLOAD_TOO_LARGE'
        }, { status: 413 });
      }

      if (file.type && !normalizeImageMime(file.type)) {
        return NextResponse.json({
          success: false,
          error: 'El archivo debe ser una imagen (PNG, JPG o JPEG) del comprobante.',
          code: 'INVALID_FILE_TYPE'
        }, { status: 415 });
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      // El Content-Type del navegador es falsificable: se valida la firma real.
      const image = validateImageBuffer(buffer, file.type);
      if (!image.ok || !image.mime || !image.extension) {
        return NextResponse.json({
          success: false,
          error: image.error || 'El archivo no es una imagen válida.',
          code: 'INVALID_FILE_TYPE'
        }, { status: 415 });
      }
      const receiptMime = image.mime;

      // Persistencia best-effort: Vercel Blob si está configurado; en Vercel sin Blob
      // el FS es de solo lectura, así que un fallo de guardado NO debe romper el OCR.
      try {
        const cleanFileName = `voucher_${Date.now()}_${Math.random().toString(36).substring(7)}.${image.extension}`;
        const uploaded = await (saveUpload as any)(buffer, {
          filename: cleanFileName,
          folder: 'uploads',
          contentType: receiptMime,
          userId: currentUser.id,
        });
        receiptUrl = uploaded.url;
      } catch (uploadError: any) {
        console.warn('No se pudo almacenar el comprobante (se continúa solo con OCR):', uploadError?.message || uploadError);
      }

      // Proveedor y credenciales se resuelven en servidor desde la configuración
      // OCR global (admin_ocr_settings). Nunca desde user_settings ni desde env.
      let ocrRuntime: Awaited<ReturnType<typeof resolveOcrRuntimeConfig>>;
      try {
        ocrRuntime = await resolveOcrRuntimeConfig();
      } catch (error: any) {
        if (error instanceof OcrNotConfiguredError) {
          return NextResponse.json({
            success: false,
            error: error.message,
            code: error.code
          }, { status: 503 });
        }
        throw error;
      }

      // Los patrones se leen en servidor desde los perfiles admin (service_role).
      // El estado `db.receiptPatterns` está limitado por RLS y NO es suficiente
      // para usuarios finales; usarlo daría lugar a un matching distinto por rol.
      patternResult = await resolveGlobalOcrPatterns(db.receiptPatterns);
      registeredPatterns = patternResult.patterns.filter((pattern) => pattern.isActive !== false);

      console.info('[ocr-patterns] carga', {
        role: currentUser.role || 'user',
        source: patternResult.source,
        adminProfiles: patternResult.adminProfiles,
        loaded: registeredPatterns.length,
        patternIds: registeredPatterns.map((pattern) => pattern.id),
        reason: patternResult.reason || null,
      });

      ocrResult = await parseReceiptWithAI({
        imageBuffer: buffer,
        mimeType: receiptMime,
        apiKey: ocrRuntime.apiKey,
        provider: ocrRuntime.provider,
        registeredPatterns,
        ocrSpaceApiKey: ocrRuntime.ocrSpaceApiKey,
        endpoint: ocrRuntime.endpoint,
        model: ocrRuntime.model,
        confidenceThreshold: ocrRuntime.confidenceThreshold,
        visualSignature
      });
    }

    // Extract fields from OCR (en registro manual no hay comprobante ni OCR)
    const ocrData = ocrResult?.data || {};

    if (patternResult) {
      console.info('[ocr-patterns] matching', {
        role: currentUser.role || 'user',
        source: patternResult.source,
        patternsLoaded: registeredPatterns.length,
        bankMatchSource: ocrData.bankMatchSource || null,
        bancoEmisor: ocrData.bancoOrigen || null,
        visualSimilarity: ocrData.visualSimilarity ?? null,
      });
    }

    // Monto en Bs exacto adaptado a bancos VE (2 decimales)
    const amountBs = isManual
      ? Number(Number(formData.get('amountBs') || 0).toFixed(2))
      : Number(Number(ocrData.monto || 0).toFixed(2));

    if (isManual) {
      // El registro manual captura todos los datos en el modal; se validan aquí
      // antes de persistir para no crear transacciones incompletas.
      if (!manualBankOrigin || !manualReference) {
        return NextResponse.json({
          success: false,
          error: 'El banco emisor y la referencia son obligatorios en el registro manual.',
          code: 'MISSING_MANUAL_FIELDS'
        }, { status: 400 });
      }
      if (!Number.isFinite(amountBs) || amountBs <= 0) {
        return NextResponse.json({
          success: false,
          error: 'El monto en Bs debe ser un número mayor a cero.',
          code: 'INVALID_AMOUNT'
        }, { status: 400 });
      }
      if (!(bcvRate > 0)) {
        return NextResponse.json({
          success: false,
          error: 'No hay una tasa BCV disponible para calcular el monto en USD. Inténtalo de nuevo en unos instantes.',
          code: 'MISSING_BCV_RATE'
        }, { status: 400 });
      }
    } else if (!ocrResult?.success || amountBs <= 0) {
      // REGLA DE INTEGRIDAD FINANCIERA: nunca persistir una transacción con monto
      // ilegible o inválido (0, negativo o absurdo). Se informa al operador.
      return NextResponse.json({
        success: false,
        error: ocrResult?.error ||
          'No se pudo identificar el monto del comprobante. Sube una foto más nítida, configura el lector OCR en Ajustes o regístralo manualmente.',
        code: 'OCR_EXTRACTION_FAILED',
        ocr: withBancoEmisor(ocrResult) // incluye provider, data y rawOcrText cuando existan
      }, { status: 422 });
    }

    // Origen del comprobante detectado por el OCR: 'banco' (VES) | 'binance' (USDT).
    const receiptSource = String(ocrData.origenComprobante || 'desconocido').trim().toLowerCase();
    const isBankCapture = receiptSource === 'banco';

    // Monto USD declarado por el operador. En transferencias bancarias es
    // obligatorio porque define la Tasa P2P; en Binance es opcional.
    const amountUsdFieldRaw = formData.get('amountUsd');
    const amountUsdField = amountUsdFieldRaw == null ? '' : String(amountUsdFieldRaw).trim();
    const declaredAmountUsd = amountUsdField === '' ? 0 : Number(amountUsdField);
    if (!Number.isFinite(declaredAmountUsd) || declaredAmountUsd < 0) {
      return NextResponse.json({ success: false, error: 'El Monto USD debe ser un número mayor o igual a cero.', code: 'INVALID_AMOUNT_USD' }, { status: 400 });
    }
    if (!isManual && isBankCapture && declaredAmountUsd <= 0) {
      return NextResponse.json({
        success: false,
        error: 'El comprobante es una transferencia bancaria: el Monto USD es obligatorio para calcular la Tasa P2P.',
        code: 'AMOUNT_USD_REQUIRED',
        ocr: withBancoEmisor(ocrResult)
      }, { status: 422 });
    }

    // Monto en USDT visible en la captura de Binance (parte superior de la
    // imagen). Se usa como Monto USD cuando el operador no lo escribe.
    const ocrAmountUsdt = !isManual && receiptSource === 'binance'
      ? Number(Number(ocrData.montoUsdt || 0).toFixed(2))
      : 0;
    const effectiveAmountUsd = declaredAmountUsd > 0 ? declaredAmountUsd : ocrAmountUsdt;

    // Monto en USD: si el operador declaró el monto, prevalece; si es una
    // captura de Binance, se toma la cantidad de USDT del comprobante; si no,
    // se deriva del monto en Bs con la tasa BCV vigente.
    const bcvAmountUSD = bcvRate > 0 ? Number((amountBs / bcvRate).toFixed(2)) : 0;
    const amountUSD = effectiveAmountUsd > 0 ? Number(effectiveAmountUsd.toFixed(2)) : bcvAmountUSD;

    // Datos para el Costo Promedio Ponderado (WAC): tasa real de la operación,
    // cantidad movida y comisión explícita.
    const operationRateFieldRaw = formData.get('operationRate');
    const operationRateField = operationRateFieldRaw == null ? '' : String(operationRateFieldRaw).trim();
    const operationRateRaw = operationRateField === '' ? 0 : Number(operationRateField);
    if (!Number.isFinite(operationRateRaw) || operationRateRaw < 0) {
      return NextResponse.json({ success: false, error: 'La tasa de la operación debe ser un número mayor a cero.', code: 'INVALID_OPERATION_RATE' }, { status: 400 });
    }
    const feeBsFieldRaw = formData.get('feeBs');
    const feeBsField = feeBsFieldRaw == null ? '' : String(feeBsFieldRaw).trim();
    const feeBsRaw = feeBsField === '' ? 0 : Number(feeBsField);
    if (!Number.isFinite(feeBsRaw) || feeBsRaw < 0) {
      return NextResponse.json({ success: false, error: 'La comisión debe ser un número mayor o igual a cero.', code: 'INVALID_FEE' }, { status: 400 });
    }

    // Pago Móvil: el operador marca el comprobante como Pago Móvil y la Tasa P2P
    // se calcula sobre el monto en Bs escaneado más el 0.30% de la comisión.
    const isPagoMovil = String(formData.get('isPagoMovil') || '') === 'true';
    const pagoMovilAmountBs = isPagoMovil
      ? Number((amountBs * 1.003).toFixed(2))
      : amountBs;
    // Tasa P2P promedio del sistema al momento del registro (snapshot).
    // Se usa como tasa de operación por defecto cuando el operador no la indica,
    // para que el WAC refleje el spread real P2P (compra/vende a tasa P2P, no BCV).
    const latestP2PRate = (Array.isArray(db.exchangeRates) ? db.exchangeRates : [])
      .filter((r: any) => r?.source === 'binance_p2p' && Number(r?.rate) > 0)
      .sort((a: any, b: any) => new Date(b.fetchedAt || b.createdAt || 0).getTime() - new Date(a.fetchedAt || a.createdAt || 0).getTime())[0];
    const p2pSnapshotRate = Number(latestP2PRate?.rate) > 0 ? Number(Number(latestP2PRate.rate).toFixed(4)) : 0;

    // En transferencias bancarias la Tasa P2P se deriva del monto en Bs y el
    // Monto USD declarado (Bs / USD). En Binance se usa la cantidad de USDT del
    // comprobante cuando está disponible; si no, la tasa explícita o el
    // snapshot P2P del sistema.
    const operationRate = isBankCapture && declaredAmountUsd > 0
      ? Number((pagoMovilAmountBs / declaredAmountUsd).toFixed(4))
      : (operationRateRaw > 0
        ? Number(operationRateRaw.toFixed(4))
        : (ocrAmountUsdt > 0
          ? Number((amountBs / ocrAmountUsdt).toFixed(4))
          : (p2pSnapshotRate > 0 ? p2pSnapshotRate : 0)));
    const feeBs = feeBsRaw > 0 ? Number(feeBsRaw.toFixed(2)) : 0;
    const computedQuantityUsd = operationRate > 0 ? Number((amountBs / operationRate).toFixed(6)) : amountUSD;
    const quantityUsd = effectiveAmountUsd > 0
      ? Number(effectiveAmountUsd.toFixed(6))
      : computedQuantityUsd;

    const bancoEmisor = isManual
      ? (manualBankOrigin || 'Desconocido')
      : (ocrData.bancoOrigen || 'Desconocido');
    const bankOrigin = bancoEmisor;
    const bankDestination = isManual ? 'Desconocido' : (ocrData.bancoDestino || 'Desconocido');
    const finalRef = manualRef || ocrData.referencia || ('REF-' + Date.now().toString().slice(-6));
    const submittedDate = String(manualDate || '').trim();
    // La fecha del registro es la del sistema al momento de la carga (enviada por
    // el cliente) o la ajustada manualmente por el operador. Nunca se usa la fecha
    // impresa en el comprobante OCR.
    const finalDate = submittedDate || new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Caracas' }).format(new Date());

    const counterpartyAlias = !isManual && receiptSource === 'binance'
      ? String(ocrData.counterpartyAlias || '').trim().slice(0, 60)
      : '';

    const ownerId = currentUser.id;
    const newTransaction = {
      id: 'ecom_' + Date.now(),
      userId: ownerId,
      type,                      // 'venta' | 'compra'
      date: finalDate,
      bankOrigin,                // banco emisor validado
      bankDestination,           // banco receptor
      reference: finalRef,
      amountBs,                  // exacto con 2 decimales
      amountUSD,                 // solo 2 decimales en $
      bcvRate,
      receiptUrl,
      manual: isManual,
      rawOcr: ocrResult ? ocrResult.data : null,
      ocrProvider: ocrResult ? ocrResult.provider : 'Manual',
      metadata: {
        wallet: 'USDT',
        ...(receiptSource !== 'desconocido' ? { receiptSource } : {}),
        ...(counterpartyAlias ? { counterpartyAlias } : {}),
        ...(operationRate > 0 ? { operationRate, quantityUsd } : (declaredAmountUsd > 0 ? { quantityUsd } : {})),
        ...(feeBs > 0 ? { feeBs } : {}),
        ...(isPagoMovil ? { isPagoMovil: true } : {}),
      },
      createdAt: new Date().toISOString()
    };

    if (!db.ecommerce) db.ecommerce = [];
    db.ecommerce.push(newTransaction); // push to end for chronological order
    const saved = await saveStateForRequest(request, db);
    if (!saved) {
      return NextResponse.json({
        success: false,
        error: 'La transacción fue procesada pero no se pudo guardar en la base de datos. Verifica la configuración de persistencia (DATABASE_URL) y reintenta.'
      }, { status: 500 });
    }

    // En BD se guarda la referencia `supabase://`; al cliente se le devuelve
    // una URL firmada que puede abrir directamente.
    const responseTransaction = {
      ...newTransaction,
      receiptUrl: await resolveUploadUrl(newTransaction.receiptUrl)
    };

    return NextResponse.json({
      success: true,
      message: 'Transacción y comprobante procesados exitosamente',
      transaction: responseTransaction,
      banco_emisor: bancoEmisor,
      ocr: withBancoEmisor(ocrResult),
      persistence: persistenceInfo(),
    });
  } catch (error) {
    console.error('Ecommerce POST error:', error);
    return NextResponse.json({ success: false, error: 'Error al procesar comprobante' }, { status: 500 });
  }
}

// Edición de registros P2P (manuales u OCR). Permite corregir la tasa real de
// la operación y la comisión para que el cálculo WAC cuadre. Recalcula
// amountUSD con la tasa BCV vigente; los totales se derivan en GET.
export async function PATCH(request: Request) {
  try {
    const db = await getStateForRequest(request);
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }
    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const payload = await request.json().catch(() => null);
    const id = String(payload?.id || '');
    if (!id) {
      return NextResponse.json({ success: false, error: 'ID requerido' }, { status: 400 });
    }

    const existing = (db.ecommerce || []).find((t: any) => t.id === id);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Transacción no encontrada' }, { status: 404 });
    }
    if (!canAccessRecord(user, existing)) {
      return NextResponse.json({ success: false, error: 'No autorizado para editar esta transacción' }, { status: 403 });
    }
    // Físicos y cambios se gestionan desde sus propios flujos; el resto
    // (manuales y OCR) se puede editar para corregir tasa/comisión.
    if (existing.metadata?.channel === 'physical' || existing.metadata?.channel === 'change' || existing.ocrProvider === 'Fisico') {
      return NextResponse.json({
        success: false,
        error: 'Los movimientos físicos y de cambio se editan desde su propio historial.',
        code: 'NOT_EDITABLE_RECORD'
      }, { status: 403 });
    }

    // Capital P2P: edición dedicada (monto/fecha/nota). No usa Bs ni tasa BCV.
    const isCapitalP2PEdit = String(payload?.capitalP2P || '') === 'true'
      || existing.metadata?.channel === 'capital_p2p';
    if (isCapitalP2PEdit) {
      const amountUSD = Number(Number(payload?.amountUSD ?? existing.amountUSD ?? 0).toFixed(2));
      const date = String(payload?.date || existing.date || '').trim();
      const note = String(payload?.note ?? existing.metadata?.note ?? '').trim().slice(0, 200);
      if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
        return NextResponse.json({ success: false, error: 'El monto de capital debe ser mayor a cero.', code: 'INVALID_CAPITAL_AMOUNT' }, { status: 400 });
      }
      if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
        return NextResponse.json({ success: false, error: 'La fecha debe tener formato YYYY-MM-DD.', code: 'INVALID_DATE' }, { status: 400 });
      }
      Object.assign(existing, {
        date,
        amountUSD,
        metadata: {
          ...(existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}),
          channel: 'capital_p2p',
          note,
        },
        updatedAt: new Date().toISOString(),
      });
      const saved = await saveStateForRequest(request, db);
      if (!saved) {
        return NextResponse.json({ success: false, error: 'No se pudo guardar el capital P2P en la base de datos.' }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        message: 'Capital P2P actualizado exitosamente',
        transaction: { ...existing, receiptUrl: await resolveUploadUrl(existing.receiptUrl) },
        persistence: persistenceInfo()
      });
    }

    // Edición rápida desde la tabla: solo Tipo (compra/venta) y Monto USD.
    // No exige banco/referencia ni recalcula desde Bs: el operador corrige
    // puntualmente el valor asignado al registro.
    if (payload?.quickEdit === true) {
      const quickTypeRaw = String(payload.type || existing.type || '').toLowerCase();
      const quickType = quickTypeRaw === 'venta' || quickTypeRaw === 'venta_usdt'
        ? 'venta'
        : quickTypeRaw === 'compra' || quickTypeRaw === 'compra_usdt'
          ? 'compra'
          : '';
      if (quickType !== 'venta' && quickType !== 'compra') {
        return NextResponse.json({ success: false, error: 'Tipo de operación inválido.', code: 'INVALID_TYPE' }, { status: 400 });
      }
      const amountUSD = Number(Number(payload.amountUSD ?? 0).toFixed(2));
      if (!Number.isFinite(amountUSD) || amountUSD <= 0) {
        return NextResponse.json({ success: false, error: 'El monto USD debe ser un número mayor a cero.', code: 'INVALID_AMOUNT_USD' }, { status: 400 });
      }
      Object.assign(existing, {
        type: quickType,
        amountUSD,
        updatedAt: new Date().toISOString()
      });
      const saved = await saveStateForRequest(request, db);
      if (!saved) {
        return NextResponse.json({ success: false, error: 'No se pudo guardar el cambio en la base de datos.' }, { status: 500 });
      }
      return NextResponse.json({
        success: true,
        message: 'Registro actualizado exitosamente',
        transaction: { ...existing, receiptUrl: await resolveUploadUrl(existing.receiptUrl) },
        persistence: persistenceInfo()
      });
    }

    const typeRaw = String(payload.type || existing.type || '').toLowerCase();
    const type = typeRaw === 'venta' || typeRaw === 'venta_usdt'
      ? 'venta'
      : typeRaw === 'compra' || typeRaw === 'compra_usdt'
        ? 'compra'
        : '';
    if (type !== 'venta' && type !== 'compra') {
      return NextResponse.json({ success: false, error: 'Tipo de operación inválido.', code: 'INVALID_TYPE' }, { status: 400 });
    }

    const bankOrigin = String(payload.bankOrigin || '').trim();
    const reference = String(payload.reference || '').trim();
    const date = String(payload.date || '').trim() || new Date().toISOString().split('T')[0];
    if (!bankOrigin || !reference) {
      return NextResponse.json({
        success: false,
        error: 'El banco emisor y la referencia son obligatorios.',
        code: 'MISSING_MANUAL_FIELDS'
      }, { status: 400 });
    }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return NextResponse.json({ success: false, error: 'La fecha debe tener formato YYYY-MM-DD.', code: 'INVALID_DATE' }, { status: 400 });
    }

    const amountBs = Number(Number(payload.amountBs || 0).toFixed(2));
    if (!Number.isFinite(amountBs) || amountBs <= 0) {
      return NextResponse.json({ success: false, error: 'El monto en Bs debe ser un número mayor a cero.', code: 'INVALID_AMOUNT' }, { status: 400 });
    }

    const bcvRate = Number(payload.bcvRate) || Number(existing.bcvRate) || 0;
    if (!(bcvRate > 0)) {
      return NextResponse.json({
        success: false,
        error: 'No hay una tasa BCV disponible para recalcular el monto en USD.',
        code: 'MISSING_BCV_RATE'
      }, { status: 400 });
    }
    // Monto USD declarado (en registro manual corresponde al campo Monto USDT).
    const declaredUsdRaw = payload.amountUsd == null ? '' : String(payload.amountUsd).trim();
    const declaredUsd = declaredUsdRaw === '' ? 0 : Number(declaredUsdRaw);
    if (!Number.isFinite(declaredUsd) || declaredUsd < 0) {
      return NextResponse.json({ success: false, error: 'El Monto USD debe ser un número mayor o igual a cero.', code: 'INVALID_AMOUNT_USD' }, { status: 400 });
    }
    const amountUSD = declaredUsd > 0
      ? Number(declaredUsd.toFixed(2))
      : Number((amountBs / bcvRate).toFixed(2));

    const existingMeta = existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {};
    const operationRateRaw = payload.operationRate == null || String(payload.operationRate).trim() === ''
      ? Number(existingMeta.operationRate) || 0
      : Number(payload.operationRate);
    if (!Number.isFinite(operationRateRaw) || operationRateRaw < 0) {
      return NextResponse.json({ success: false, error: 'La tasa de la operación debe ser un número mayor a cero.', code: 'INVALID_OPERATION_RATE' }, { status: 400 });
    }
    const feeBsRaw = payload.feeBs == null || String(payload.feeBs).trim() === ''
      ? Number(existingMeta.feeBs) || 0
      : Number(payload.feeBs);
    if (!Number.isFinite(feeBsRaw) || feeBsRaw < 0) {
      return NextResponse.json({ success: false, error: 'La comisión debe ser un número mayor o igual a cero.', code: 'INVALID_FEE' }, { status: 400 });
    }
    // Tasa P2P promedio del sistema al momento del registro (snapshot).
    // Se usa como tasa de operación por defecto cuando el operador no la indica,
    // para que el WAC refleje el spread real P2P (compra/vende a tasa P2P, no BCV).
    const latestP2PRate = (Array.isArray(db.exchangeRates) ? db.exchangeRates : [])
      .filter((r: any) => r?.source === 'binance_p2p' && Number(r?.rate) > 0)
      .sort((a: any, b: any) => new Date(b.fetchedAt || b.createdAt || 0).getTime() - new Date(a.fetchedAt || a.createdAt || 0).getTime())[0];
    const p2pSnapshotRate = Number(latestP2PRate?.rate) > 0 ? Number(Number(latestP2PRate.rate).toFixed(4)) : 0;

    const operationRate = operationRateRaw > 0
      ? Number(operationRateRaw.toFixed(4))
      : (p2pSnapshotRate > 0 ? p2pSnapshotRate : 0);
    const feeBs = feeBsRaw > 0 ? Number(feeBsRaw.toFixed(2)) : 0;
    const quantityUsd = declaredUsd > 0
      ? Number(declaredUsd.toFixed(6))
      : (operationRate > 0 ? Number((amountBs / operationRate).toFixed(6)) : amountUSD);

    Object.assign(existing, {
      type,
      date,
      bankOrigin,
      reference,
      amountBs,
      amountUSD,
      bcvRate,
      metadata: {
        ...(existing.metadata && typeof existing.metadata === 'object' ? existing.metadata : {}),
        wallet: existing.metadata?.wallet || 'USDT',
        ...(operationRate > 0 ? { operationRate, quantityUsd } : { operationRate: 0 }),
        ...(feeBs > 0 ? { feeBs } : { feeBs: 0 }),
      },
      updatedAt: new Date().toISOString()
    });

    const saved = await saveStateForRequest(request, db);
    if (!saved) {
      return NextResponse.json({
        success: false,
        error: 'No se pudo guardar el cambio en la base de datos. Verifica la configuración de persistencia (DATABASE_URL).'
      }, { status: 500 });
    }

    return NextResponse.json({
      success: true,
      message: 'Registro actualizado exitosamente',
      transaction: {
        ...existing,
        receiptUrl: await resolveUploadUrl(existing.receiptUrl)
      },
      persistence: persistenceInfo()
    });
  } catch (error) {
    console.error('Ecommerce PATCH error:', error);
    return NextResponse.json({ success: false, error: 'Error al editar transacción' }, { status: 500 });
  }
}

export async function DELETE(request: Request) {
  try {
    const db = await getStateForRequest(request);
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }
    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const { searchParams } = new URL(request.url);
    const id = searchParams.get('id');
    if (!id) return NextResponse.json({ success: false, error: 'ID requerido' }, { status: 400 });

    const existing = (db.ecommerce || []).find((t: any) => t.id === id);
    if (!existing) {
      return NextResponse.json({ success: false, error: 'Transacción no encontrada' }, { status: 404 });
    }
    if (!canAccessRecord(user, existing)) {
      return NextResponse.json({ success: false, error: 'No autorizado para eliminar esta transacción' }, { status: 403 });
    }

    db.ecommerce = (db.ecommerce || []).filter((t: any) => t.id !== id);

    const saved = await saveStateForRequest(request, db);
    if (!saved) {
      return NextResponse.json({
        success: false,
        error: 'No se pudo guardar el cambio en la base de datos. Verifica la configuración de persistencia (DATABASE_URL).'
      }, { status: 500 });
    }

    // La fila ya no existe: liberar también el comprobante de Storage.
    if (existing.receiptUrl) {
      await deleteUpload({ url: existing.receiptUrl }).catch(() => {});
    }

    return NextResponse.json({ success: true, message: 'Transacción eliminada exitosamente', persistence: persistenceInfo() });
  } catch (error) {
    console.error('Ecommerce DELETE error:', error);
    return NextResponse.json({ success: false, error: 'Error al eliminar transacción' }, { status: 500 });
  }
}
