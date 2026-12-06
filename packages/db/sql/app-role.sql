-- Creates the restricted account the API should use. Run once, as an owner, after migrations:
--   psql -U admin -d postgres -f app-role.sql
-- Then set its password with:  \password uswah_app
CREATE ROLE uswah_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
GRANT USAGE ON SCHEMA public TO uswah_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO uswah_app;
ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO uswah_app;
