-- Calendario de pago configurable por producto.
-- `payment_frequency` es opcional para no invalidar productos existentes.
-- `payment_weekday`: ISO 1–7 (Lunes = 1 … Domingo = 7), solo para frecuencia semanal.
-- `payment_days`: días del mes (1–31); un elemento para mensual y dos para quincenal.
-- El día solicitado se guarda tal cual y se ajusta al último día real del mes en
-- tiempo de cálculo (31 → 28/29/30 según corresponda).

ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS payment_frequency text,
  ADD COLUMN IF NOT EXISTS payment_weekday smallint,
  ADD COLUMN IF NOT EXISTS payment_days jsonb NOT NULL DEFAULT '[]'::jsonb;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_payment_frequency_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_payment_frequency_check
      CHECK (payment_frequency IS NULL OR payment_frequency IN ('semanal', 'quincenal', 'mensual'));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_payment_weekday_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_payment_weekday_check
      CHECK (payment_weekday IS NULL OR (payment_weekday BETWEEN 1 AND 7));
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'products_payment_days_check'
  ) THEN
    ALTER TABLE public.products
      ADD CONSTRAINT products_payment_days_check
      CHECK (jsonb_typeof(payment_days) = 'array');
  END IF;
END $$;
