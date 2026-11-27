ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS is_cash boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS installment_rates jsonb NOT NULL DEFAULT '{"2":0,"3":0,"4":0,"5":0,"6":0}'::jsonb;
