-- Persist finalized Worker release digest on verifier evidence receipts so
-- finalized-build recovery fails closed unless the reproduced Worker matches.
ALTER TABLE public.experience_evidence
  ADD COLUMN IF NOT EXISTS worker_build_digest text
  CHECK (worker_build_digest IS NULL OR worker_build_digest ~ '^[a-f0-9]{64}$');

GRANT INSERT (worker_build_digest) ON public.experience_evidence TO baci_experience_verifier;
