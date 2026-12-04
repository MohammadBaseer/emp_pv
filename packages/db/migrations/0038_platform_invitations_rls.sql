-- Not tenant data, but it holds email addresses and token hashes: platform admins manage the rows, and
-- whoever holds a link (app.invite_token_hash) may read and accept that one.
ALTER TABLE platform_invitations ENABLE ROW LEVEL SECURITY;--> statement-breakpoint
ALTER TABLE platform_invitations FORCE ROW LEVEL SECURITY;--> statement-breakpoint
CREATE POLICY platform_admin ON platform_invitations
  USING (current_setting('app.platform_admin', true) = 'on')
  WITH CHECK (current_setting('app.platform_admin', true) = 'on');--> statement-breakpoint
CREATE POLICY read_by_token ON platform_invitations FOR SELECT
  USING (token_hash = NULLIF(current_setting('app.invite_token_hash', true), ''));--> statement-breakpoint
CREATE POLICY accept_by_token ON platform_invitations FOR UPDATE
  USING (token_hash = NULLIF(current_setting('app.invite_token_hash', true), ''))
  WITH CHECK (token_hash = NULLIF(current_setting('app.invite_token_hash', true), ''));
