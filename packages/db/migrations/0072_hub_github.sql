-- Copies the existing GitHub connections into the hub, so nothing has to be connected again. The old tables stay.
-- GitHub's app needs no stored credential per project, so that column is empty. The old level "code" becomes
-- "write" with a mark in the scope. Row-level security is lifted for the copy and forced again, as in 0069.
ALTER TABLE github_connections NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_repositories NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_access NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants NO FORCE ROW LEVEL SECURITY;--> statement-breakpoint
INSERT INTO integrations (project_id, provider, organization_id, account_label, credential_encrypted, status, checked_at, created_at, config)
SELECT c.project_id, 'github', c.organization_id,
  COALESCE((SELECT string_agg(a ->> 'login', ', ') FROM jsonb_array_elements(c.accounts) a), 'GitHub'), '',
  CASE c.status WHEN 'connected' THEN 'connected' ELSE 'needs_reconnect' END, c.last_synced_at, c.created_at,
  jsonb_build_object('repo', c.repo, 'accounts', c.accounts, 'repositories', COALESCE(
    (SELECT jsonb_agg(jsonb_build_object('repositoryId', r.repository_id, 'installationId', r.installation_id, 'fullName', r.full_name,
       'private', r.private, 'description', r.description, 'defaultBranch', r.default_branch, 'branch', r.branch) ORDER BY r.full_name)
     FROM github_repositories r WHERE r.project_id = c.project_id AND r.organization_id = c.organization_id), '[]'::jsonb))
FROM github_connections c
ON CONFLICT (project_id, provider) DO NOTHING;--> statement-breakpoint
INSERT INTO integration_grants (employee_id, provider, organization_id, project_id, level, scope, created_at)
SELECT a.employee_id, 'github', a.organization_id, a.project_id, CASE a.level WHEN 'read' THEN 'read' ELSE 'write' END,
  jsonb_strip_nulls(jsonb_build_object('repo', a.repo, 'code', CASE a.level WHEN 'code' THEN true END)), a.created_at
FROM github_access a
ON CONFLICT (employee_id, provider) DO NOTHING;--> statement-breakpoint
ALTER TABLE github_connections FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_repositories FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE github_access FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integrations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE integration_grants FORCE ROW LEVEL SECURITY;
