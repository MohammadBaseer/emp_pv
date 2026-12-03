-- Lets a signed-in user find their own organisations (app.user_id), before one is selected.
-- These policies only allow reading; writes still need app.org_id.
CREATE POLICY own_memberships ON memberships FOR SELECT
  USING (user_id = NULLIF(current_setting('app.user_id', true), '')::uuid);--> statement-breakpoint
CREATE POLICY member_organizations ON organizations FOR SELECT
  USING (id IN (
    SELECT organization_id FROM memberships
    WHERE user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  ));
