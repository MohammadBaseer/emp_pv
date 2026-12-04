-- The audit log is append-only: there is a policy for adding and one for reading by platform admins,
-- and none for UPDATE or DELETE, so row-level security lets neither change any row.
ALTER TABLE admin_audit_log ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE admin_audit_log FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY append ON admin_audit_log FOR INSERT WITH CHECK (true);--> statement-breakpoint
CREATE POLICY platform_admin_read ON admin_audit_log FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
