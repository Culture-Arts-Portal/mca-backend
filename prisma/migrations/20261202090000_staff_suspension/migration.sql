-- Migration 10: administrators can suspend staff accounts.
-- null = active; a date = suspended since then. Existing users stay active.
ALTER TABLE "users" ADD COLUMN "suspended_at" TIMESTAMPTZ(3);
