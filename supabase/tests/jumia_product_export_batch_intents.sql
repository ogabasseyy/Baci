-- Disposable chronological-replay contract for inert Jumia export intents.
-- No provider calls or hosted data are involved.
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
\ir pgtap_public_execute.sql
SET LOCAL search_path = public, extensions;
SELECT plan(91);
\ir jumia_product_export_batch_intents/intent-01-contract-and-initial-intents.inc.sql
\ir jumia_product_export_batch_intents/intent-02-tenant-scope-and-replay.inc.sql
\ir jumia_product_export_batch_intents/intent-03-cancellation-evidence.inc.sql
\ir jumia_product_export_batch_intents/intent-04-deactivation-and-history.inc.sql

SELECT * FROM finish();
ROLLBACK;
