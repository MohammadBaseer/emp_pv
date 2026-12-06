-- Eval runs belong to the platform, not to an organization: only platform admins touch them.
ALTER TABLE eval_runs ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE eval_runs FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY platform_admin_only ON eval_runs
  USING (current_setting('app.platform_admin', true) = 'on')
  WITH CHECK (current_setting('app.platform_admin', true) = 'on');
