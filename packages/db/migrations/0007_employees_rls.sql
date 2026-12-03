ALTER TABLE ai_employees ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE ai_employees FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON ai_employees
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
