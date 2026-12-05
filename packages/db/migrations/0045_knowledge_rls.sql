ALTER TABLE knowledge_documents ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE knowledge_documents FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON knowledge_documents
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);
