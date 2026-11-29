-- Estado Activo/Inactivo del catálogo. Los productos inactivos no se ofrecen
-- en el formulario público. En "Dinero en efectivo" este switch es la única
-- condición de disponibilidad (no depende del stock).
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_active boolean NOT NULL DEFAULT true;
