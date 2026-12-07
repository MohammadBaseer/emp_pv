-- Signing in now needs a confirmed email address (when the server can send email). Every account so far was made
-- through an invitation link sent to its address, or by the owner on purpose, so none of them is locked out.
UPDATE "users" SET "email_verified" = true WHERE "email_verified" = false;
