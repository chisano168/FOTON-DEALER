-- Row-Level Security: tenant isolation enforced inside PostgreSQL.
-- The application sets two transaction-local settings on every request:
--   app.dealer_ids  = comma-separated dealer ids the session may access
--   app.bypass_rls  = 'on' only for trusted system jobs / super admin
-- FORCE is used so the table owner (the application role) is also subject to
-- the policies. Never connect the application as a PostgreSQL superuser.

CREATE OR REPLACE FUNCTION app_dealer_allowed(d text) RETURNS boolean
LANGUAGE sql STABLE AS $$
  SELECT coalesce(current_setting('app.bypass_rls', true), '') = 'on'
      OR d = ANY (string_to_array(coalesce(current_setting('app.dealer_ids', true), ''), ','))
$$;

ALTER TABLE "dealers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dealers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "dealers" USING (app_dealer_allowed("id")) WITH CHECK (app_dealer_allowed("id"));

ALTER TABLE "service_centers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "service_centers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "service_centers" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "customers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customers" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "custom_model_requests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "custom_model_requests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "custom_model_requests" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "vehicles" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicles" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vehicles" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "job_counters" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_counters" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job_counters" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "service_jobs" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "service_jobs" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "service_jobs" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "job_transfers" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_transfers" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job_transfers" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "reception_inspections" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "reception_inspections" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "reception_inspections" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "job_status_history" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_status_history" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job_status_history" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "diagnoses" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "diagnoses" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "diagnoses" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "repair_tasks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "repair_tasks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "repair_tasks" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "job_delays" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "job_delays" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "job_delays" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "foton_ro_references" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "foton_ro_references" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "foton_ro_references" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "parts_order_lines" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "parts_order_lines" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "parts_order_lines" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "parts_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "parts_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "parts_deliveries" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "dealer_purchase_orders" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "dealer_purchase_orders" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "dealer_purchase_orders" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "warranty_claims" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "warranty_claims" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "warranty_claims" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "quality_checks" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "quality_checks" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "quality_checks" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "road_tests" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "road_tests" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "road_tests" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "vehicle_deliveries" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "vehicle_deliveries" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "vehicle_deliveries" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "customer_follow_ups" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "customer_follow_ups" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "customer_follow_ups" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "repeat_repair_candidates" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "repeat_repair_candidates" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "repeat_repair_candidates" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "alerts" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "alerts" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "alerts" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "management_actions" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "management_actions" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "management_actions" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "management_action_comments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "management_action_comments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "management_action_comments" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));

ALTER TABLE "attachments" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "attachments" FORCE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON "attachments" USING (app_dealer_allowed("dealerId")) WITH CHECK (app_dealer_allowed("dealerId"));


-- Audit log is append-only for the application role.
CREATE OR REPLACE FUNCTION audit_logs_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'audit_logs is append-only';
END $$;
CREATE TRIGGER audit_logs_no_update BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION audit_logs_immutable();

-- Original reception timestamp is the aging clock and must never change.
CREATE OR REPLACE FUNCTION service_jobs_received_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW."receivedAt" IS DISTINCT FROM OLD."receivedAt" AND coalesce(current_setting('app.allow_reception_edit', true), '') <> 'on' THEN
    RAISE EXCEPTION 'service_jobs.receivedAt is immutable (aging clock)';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER service_jobs_received_guard BEFORE UPDATE ON "service_jobs"
  FOR EACH ROW EXECUTE FUNCTION service_jobs_received_immutable();

-- Case-insensitive search helpers
CREATE INDEX IF NOT EXISTS vehicles_vin_upper_idx ON "vehicles" (upper("vin"));
CREATE INDEX IF NOT EXISTS vehicles_reg_upper_idx ON "vehicles" (upper("registration"));
CREATE INDEX IF NOT EXISTS ro_number_upper_idx ON "foton_ro_references" (upper("roNumber"));
CREATE INDEX IF NOT EXISTS po_number_upper_idx ON "dealer_purchase_orders" (upper("poNumber"));
CREATE INDEX IF NOT EXISTS jobs_open_aging_idx ON "service_jobs" ("receivedAt") WHERE "closedAt" IS NULL;
