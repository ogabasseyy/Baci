-- Only the existing private broker storage role can stamp this connection.
-- The authenticated role retains its existing column-level UPDATE grants.
ALTER TABLE builder_authorization.connections
  ADD COLUMN pilot_qualification boolean NOT NULL DEFAULT false;
