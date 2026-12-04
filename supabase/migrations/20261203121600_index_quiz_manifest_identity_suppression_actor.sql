BEGIN;

CREATE INDEX idx_quiz_manifest_identity_suppressions_suppressed_by
  ON public.quiz_manifest_identity_suppressions (suppressed_by);

COMMIT;
