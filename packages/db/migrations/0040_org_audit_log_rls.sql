-- An organization adds to and reads its own log. There are no UPDATE or DELETE policies, so entries stay.
ALTER TABLE audit_log ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE audit_log FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_read ON audit_log FOR SELECT
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY tenant_append ON audit_log FOR INSERT
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY platform_admin_read ON audit_log FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
