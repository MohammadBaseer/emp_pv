ALTER TABLE github_connections ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON github_connections
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
