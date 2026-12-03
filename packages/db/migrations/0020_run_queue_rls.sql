ALTER TABLE run_jobs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE run_jobs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON run_jobs
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
-- The background worker finds and locks jobs of any organization. It cannot add or remove them this way.
CREATE POLICY worker_read ON run_jobs FOR SELECT
  USING (current_setting('app.worker', true) = 'on');--> statement-breakpoint
CREATE POLICY worker_claim ON run_jobs FOR UPDATE
  USING (current_setting('app.worker', true) = 'on')
  WITH CHECK (current_setting('app.worker', true) = 'on');--> statement-breakpoint
-- Runs left "running" from before the queue existed have no job and would never finish.
UPDATE task_runs SET status = 'failed', error = 'The run was interrupted', finished_at = now() WHERE status = 'running';
