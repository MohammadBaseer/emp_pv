-- Copies the existing Linear connections into the hub, so nothing has to be connected again. The old tables stay.
-- Row-level security is lifted for the copy and forced again, as in 0069.
ALTER TABLE linear_connections NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_teams NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_access NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO integrations (project_id, provider, organization_id, account_label, credential_encrypted, status, checked_at, created_at, config)
SELECT c.project_id, 'linear', c.organization_id, c.workspace_name, c.key_encrypted,
  CASE c.status WHEN 'connected' THEN 'connected' ELSE 'needs_reconnect' END, c.checked_at, c.created_at,
  jsonb_build_object('workspaceId', c.workspace_id, 'urlKey', c.url_key, 'userName', c.user_name, 'teams', COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('id', t.team_id, 'key', t.key, 'name', t.name) ORDER BY t.key)
     FROM linear_teams t WHERE t.project_id = c.project_id AND t.organization_id = c.organization_id), '[]'::jsonb))
FROM linear_connections c
ON CONFLICT (project_id, provider) DO NOTHING;--> statement-breakpoint
INSERT INTO integration_grants (employee_id, provider, organization_id, project_id, level, created_at)
SELECT a.employee_id, 'linear', a.organization_id, a.project_id, a.level, a.created_at
FROM linear_access a
ON CONFLICT (employee_id, provider) DO NOTHING;--> statement-breakpoint
ALTER TABLE linear_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_teams FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE linear_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants FORCE ROW LEVEL SECURITY;
