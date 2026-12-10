CREATE TABLE IF NOT EXISTS public.sku_aliases (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  raw_description text NOT NULL,
  standard_sku_id uuid NOT NULL CONSTRAINT sku_aliases_standard_sku_id_product_catalog_id_fk REFERENCES public.product_catalog(id) ON DELETE CASCADE,
  confirm_count integer NOT NULL DEFAULT 1,
  last_confirmed_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sku_aliases_raw_description_unique UNIQUE (raw_description),
  CONSTRAINT sku_aliases_description_check CHECK (
    octet_length(raw_description) BETWEEN 1 AND 2000
    AND raw_description = btrim(raw_description)
    AND raw_description !~ '[[:space:]]{2,}'
    AND raw_description !~ '[[:cntrl:]]'
  ),
  CONSTRAINT sku_aliases_count_check CHECK (confirm_count > 0)
);

ALTER TABLE public.quote_items ADD COLUMN IF NOT EXISTS source_labels jsonb;
