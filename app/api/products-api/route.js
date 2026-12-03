import { NextResponse } from 'next/server';
import {
  checkWritePermission, getRequestUser, canAccessRecord,
  getStateForRequest, getPartialStateForRequest, saveStateForRequest, buildProductsBody, normalizeDashboardState,
} from '@/modules/products/service';
import {
  normalizePaymentSchedule,
  validatePaymentSchedule,
} from '@/modules/products/payment-schedule';

export async function GET(request) {
  try {
    const db = await getPartialStateForRequest(request, ['products']);
    normalizeDashboardState(db);
    const user = getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }
    return NextResponse.json(buildProductsBody(db, user));
  } catch (error) {
    console.error('Products GET error:', error);
    return NextResponse.json({ success: false, error: 'Error al obtener productos' }, { status: 500 });
  }
}

export async function POST(request) {
  try {
    const db = await getStateForRequest(request);
    if (!Array.isArray(db.products)) db.products = [];
    const perm = checkWritePermission(request, db);
    if (!perm.allowed) {
      return NextResponse.json({ success: false, error: perm.error, licenseExpired: true }, { status: 403 });
    }
    const user = perm.user || getRequestUser(request, db);
    if (!user) {
      return NextResponse.json({ success: false, error: 'No autenticado' }, { status: 401 });
    }

    const body = await request.json();
    const { id, name, category, costPrice, salePrice, stock, profitMarginPercent, manualSalePrice, installmentRates, isCash, isActive, paymentFrequency, paymentWeekday, paymentDays, metadata } = body;

    if (!name || !String(name).trim()) {
      return NextResponse.json({ success: false, error: 'El nombre del producto es obligatorio' }, { status: 400 });
    }

    const scheduleError = validatePaymentSchedule(paymentFrequency, paymentWeekday, paymentDays);
    if (scheduleError) {
      return NextResponse.json({ success: false, error: scheduleError }, { status: 400 });
    }
    const paymentSchedule = normalizePaymentSchedule(paymentFrequency, paymentWeekday, paymentDays);
    const scheduleProvided =
      paymentFrequency !== undefined || paymentWeekday !== undefined || paymentDays !== undefined;

    const hasNumber = (value) =>
      value !== undefined && value !== null && value !== '' && Number.isFinite(Number(value));

    const normalizeInstallmentRates = (raw, fallback = null) => {
      const source = raw && typeof raw === 'object' ? raw : fallback;
      if (!source || typeof source !== 'object') {
        return {};
      }
      const out = {};
      for (const k of ['2', '3', '4', '5', '6']) {
        const val = Number(source[k]);
        if (Number.isFinite(val) && val > 0) {
          out[k] = Number(val.toFixed(2));
        }
      }
      return out;
    };

    const resolvedIsCash = (val, cat, prodName, prevVal = false) => {
      if (val !== undefined) return Boolean(val);
      if (cat !== undefined && String(cat).trim().toLowerCase() === 'efectivo') return true;
      if (prevVal) return true;
      return /\befectivo\b/i.test(String(prodName || ''));
    };

    if (id) {
      const idx = db.products.findIndex(p => p.id === id);
      if (idx === -1) {
        return NextResponse.json({ success: false, error: 'Producto no encontrado' }, { status: 404 });
      }
      if (!canAccessRecord(user, db.products[idx])) {
        return NextResponse.json({ success: false, error: 'No autorizado para modificar este producto' }, { status: 403 });
      }

      const prev = db.products[idx];
      const cost = hasNumber(costPrice) ? Number(costPrice) : (Number(prev.costPrice) || 0);
      const isManual = manualSalePrice !== undefined ? Boolean(manualSalePrice) : Boolean(prev.manualSalePrice);
      let margin = hasNumber(profitMarginPercent)
        ? Number(profitMarginPercent)
        : (Number.isFinite(Number(prev.profitMarginPercent)) ? Number(prev.profitMarginPercent) : 30);

      let finalSale;
      if (isManual) {
        finalSale = hasNumber(salePrice) ? Number(salePrice) : (Number(prev.salePrice) || 0);
        margin = cost > 0 ? Number((((finalSale - cost) / cost) * 100).toFixed(1)) : 0;
      } else {
        finalSale = Number((cost * (1 + margin / 100)).toFixed(2));
      }

      db.products[idx] = {
        ...prev,
        name: String(name).trim(),
        category: category !== undefined ? (category ? String(category).trim() : '') : (prev.category || ''),
        isCash: resolvedIsCash(isCash, category, name, Boolean(prev.isCash)),
        costPrice: cost,
        salePrice: finalSale,
        profitMarginPercent: margin,
        manualSalePrice: isManual,
        stock: Number.isFinite(Number(stock)) ? Number(stock) : (prev.stock || 0),
        isActive: isActive !== undefined ? Boolean(isActive) : (prev.isActive !== false),
        installmentRates: normalizeInstallmentRates(installmentRates, prev.installmentRates),
        ...(scheduleProvided
          ? {
              paymentFrequency: paymentSchedule.paymentFrequency,
              paymentWeekday: paymentSchedule.paymentWeekday,
              paymentDays: paymentSchedule.paymentDays,
            }
          : {}),
        metadata: {
          ...(prev.metadata && typeof prev.metadata === 'object' ? prev.metadata : {}),
          ...(metadata && typeof metadata === 'object' ? metadata : {}),
        },
      };
      await saveStateForRequest(request, db);
      return NextResponse.json({ success: true, message: 'Producto actualizado', product: db.products[idx] });
    } else {
      const cost = hasNumber(costPrice) ? Number(costPrice) : 0;
      const isManual = Boolean(manualSalePrice);
      let margin = hasNumber(profitMarginPercent) ? Number(profitMarginPercent) : 30;

      let finalSale;
      if (isManual) {
        finalSale = hasNumber(salePrice) ? Number(salePrice) : cost;
        margin = cost > 0 ? Number((((finalSale - cost) / cost) * 100).toFixed(1)) : 0;
      } else {
        finalSale = Number((cost * (1 + margin / 100)).toFixed(2));
      }

      const ownerId = user?.id || 'usr_admin';
      const newProduct = {
        id: 'prod_' + Date.now(),
        userId: ownerId,
        name: String(name).trim(),
        category: category ? String(category).trim() : '',
        isCash: resolvedIsCash(isCash, category, name, false),
        costPrice: cost,
        salePrice: finalSale,
        profitMarginPercent: margin,
        manualSalePrice: isManual,
        stock: Number.isFinite(Number(stock)) ? Number(stock) : 0,
        isActive: isActive !== undefined ? Boolean(isActive) : true,
        installmentRates: normalizeInstallmentRates(installmentRates),
        paymentFrequency: paymentSchedule.paymentFrequency,
        paymentWeekday: paymentSchedule.paymentWeekday,
        paymentDays: paymentSchedule.paymentDays,
        metadata: metadata && typeof metadata === 'object' ? metadata : {},
        createdAt: new Date().toISOString()
      };
      db.products.unshift(newProduct);
      await saveStateForRequest(request, db);
      return NextResponse.json({ success: true, message: 'Producto registrado', product: newProduct });
    }
  } catch (error) {
    console.error('Products POST error:', error);
    return NextResponse.json({ success: false, error: 'Error al guardar producto' }, { status: 500 });
  }
}

export async function DELETE(request) {
  try {
    const db = await getStateForRequest(request);
    if (!Array.isArray(db.products)) db.products = [];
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

    const existing = db.products.find(p => p.id === id);
    if (!existing) return NextResponse.json({ success: false, error: 'Producto no encontrado' }, { status: 404 });
    if (!canAccessRecord(user, existing)) {
      return NextResponse.json({ success: false, error: 'No autorizado para eliminar este producto' }, { status: 403 });
    }

    db.products = db.products.filter(p => p.id !== id);
    await saveStateForRequest(request, db);

    return NextResponse.json({ success: true, message: 'Producto eliminado' });
  } catch (error) {
    console.error('Products DELETE error:', error);
    return NextResponse.json({ success: false, error: 'Error al eliminar producto' }, { status: 500 });
  }
}
