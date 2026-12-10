-- Copies the existing Notion connections into the hub, so nothing has to be connected again. The old tables stay.
-- Row-level security is lifted for the copy and forced again, as in 0069.
ALTER TABLE notion_connections NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notion_items NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notion_access NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO integrations (project_id, provider, organization_id, account_label, credential_encrypted, status, checked_at, created_at, config)
SELECT c.project_id, 'notion', c.organization_id, c.workspace_name, c.token_encrypted,
  CASE c.status WHEN 'connected' THEN 'connected' ELSE 'needs_reconnect' END, c.checked_at, c.created_at,
  jsonb_build_object('botName', c.bot_name, 'items', COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('id', i.item_id, 'kind', i.kind, 'title', i.title) ORDER BY i.title)
     FROM notion_items i WHERE i.project_id = c.project_id AND i.organization_id = c.organization_id), '[]'::jsonb))
FROM notion_connections c
ON CONFLICT (project_id, provider) DO NOTHING;--> statement-breakpoint
INSERT INTO integration_grants (employee_id, provider, organization_id, project_id, level, created_at)
SELECT a.employee_id, 'notion', a.organization_id, a.project_id, a.level, a.created_at
FROM notion_access a
ON CONFLICT (employee_id, provider) DO NOTHING;--> statement-breakpoint
ALTER TABLE notion_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notion_items FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE notion_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants FORCE ROW LEVEL SECURITY;
