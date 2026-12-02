-- Carry signed device_hash through edge attempt staging so edge-only admissions
-- (with no quiz_event_admissions row) still populate public.quiz_attempt_devices
-- during final materialization and succeed in resume_quiz_attempt_v2.

ALTER TABLE private.quiz_edge_attempt_staging
  ADD COLUMN IF NOT EXISTS device_hash text;

ALTER TABLE private.quiz_edge_attempt_staging
  DROP CONSTRAINT IF EXISTS quiz_edge_attempt_staging_device_hash_check;

ALTER TABLE private.quiz_edge_attempt_staging
  ADD CONSTRAINT quiz_edge_attempt_staging_device_hash_check
  CHECK (device_hash IS NULL OR device_hash ~ '^[0-9a-f]{64}$');

