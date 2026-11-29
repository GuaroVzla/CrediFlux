-- Fuente única de verdad: la bandera is_cash. Sincroniza los productos legacy
-- que sólo se identificaban como efectivo por su categoría o por su nombre,
-- para que el modal de producto y el backend coincidan.
UPDATE public.products
SET is_cash = true
WHERE COALESCE(is_cash, false) = false
  AND (
    lower(btrim(COALESCE(category, ''))) = 'efectivo'
    OR name ~* '\yefectivo\y'
  );
