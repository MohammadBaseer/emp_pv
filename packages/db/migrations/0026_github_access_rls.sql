ALTER TABLE github_access ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON github_access
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
