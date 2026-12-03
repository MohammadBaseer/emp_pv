-- Invitations follow the usual tenant rule (app.org_id).
ALTER TABLE invitations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE invitations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY tenant_isolation ON invitations
  USING (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid)
  WITH CHECK (organization_id = NULLIF(current_setting('app.org_id', true), '')::uuid);--> statement-breakpoint
-- Whoever holds an invitation link (app.invite_token_hash) may read that one invitation and the
-- name of its organization, before signing in. Read-only: accepting still needs app.org_id.
CREATE POLICY invitation_by_token ON invitations FOR SELECT
  USING (token_hash = NULLIF(current_setting('app.invite_token_hash', true), ''));--> statement-breakpoint
CREATE POLICY invited_organization ON organizations FOR SELECT
  USING (id IN (
    SELECT organization_id FROM invitations
    WHERE token_hash = NULLIF(current_setting('app.invite_token_hash', true), '')
  ));--> statement-breakpoint
-- Platform administrators (app.platform_admin = 'on') may read every organization, membership and
-- invitation. Read-only: creating an organization for a customer still goes through app.org_id.
CREATE POLICY platform_admin_read ON organizations FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');--> statement-breakpoint
CREATE POLICY platform_admin_read ON memberships FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');--> statement-breakpoint
CREATE POLICY platform_admin_read ON invitations FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');