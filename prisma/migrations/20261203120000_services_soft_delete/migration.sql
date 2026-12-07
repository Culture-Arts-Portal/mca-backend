-- Migration 11 (decision log D16, amended 2 Dec; issue #62): soft delete for services.
-- users.deleted_at already exists (users_soft_delete). A service with applications is never really
-- deleted: deleted_at is set instead, and the catalogue, opening it by slug and submitting all ignore it.

-- AlterTable
ALTER TABLE "services" ADD COLUMN "deleted_at" TIMESTAMPTZ(3);
