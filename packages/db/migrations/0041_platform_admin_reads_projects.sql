-- Platform admins see which projects an organization has (docs/17). Read-only, and no other work tables.
CREATE POLICY platform_admin_read ON projects FOR SELECT
  USING (current_setting('app.platform_admin', true) = 'on');
