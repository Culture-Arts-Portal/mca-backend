-- Migration 10: soft delete for users (team rule, 2 Dec).
-- A closed account keeps its row, so its applications, payments and history keep their owner.
-- NULL = live account. Existing users all stay live.
-- Undo: ALTER TABLE "users" DROP COLUMN "deleted_at";

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "deleted_at" TIMESTAMPTZ(3);
