ALTER TABLE github_repositories ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_repositories FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON github_repositories
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
