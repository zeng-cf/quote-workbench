ALTER TABLE eval_benchmarks
  ADD COLUMN IF NOT EXISTS case_type text NOT NULL DEFAULT 'control',
  ADD COLUMN IF NOT EXISTS expected_needs_confirmation boolean NOT NULL DEFAULT false;
