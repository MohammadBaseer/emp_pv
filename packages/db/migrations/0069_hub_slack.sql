ALTER TABLE "integrations" ADD COLUMN "config" jsonb DEFAULT '{}'::jsonb NOT NULL;--> statement-breakpoint
-- Copies the existing Slack connections into the hub, so nothing has to be connected again. The old tables stay.
-- Row-level security is forced on the table owner too, so it is lifted for the copy and forced again; the whole
-- migration is one transaction.
ALTER TABLE slack_connections NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE slack_channels NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE slack_access NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO integrations (project_id, provider, organization_id, account_label, credential_encrypted, status, checked_at, created_at, config)
SELECT c.project_id, 'slack', c.organization_id, c.team_name, c.token_encrypted,
  CASE c.status WHEN 'connected' THEN 'connected' ELSE 'needs_reconnect' END, c.checked_at, c.created_at,
  jsonb_build_object('teamId', c.team_id, 'botUserId', c.bot_user_id, 'channels', COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('id', h.channel_id, 'name', h.name, 'private', h.private) ORDER BY h.name)
     FROM slack_channels h WHERE h.project_id = c.project_id AND h.organization_id = c.organization_id), '[]'::jsonb))
FROM slack_connections c
ON CONFLICT (project_id, provider) DO NOTHING;--> statement-breakpoint
INSERT INTO integration_grants (employee_id, provider, organization_id, project_id, level, created_at)
SELECT a.employee_id, 'slack', a.organization_id, a.project_id, CASE a.level WHEN 'post' THEN 'write' ELSE 'read' END, a.created_at
FROM slack_access a
ON CONFLICT (employee_id, provider) DO NOTHING;--> statement-breakpoint
ALTER TABLE slack_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE slack_channels FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE slack_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants FORCE ROW LEVEL SECURITY;
