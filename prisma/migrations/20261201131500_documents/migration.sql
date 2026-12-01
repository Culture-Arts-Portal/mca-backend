-- Migration 5: documents (D10). Written by hand so existing rows keep their data:
-- Prisma's draft dropped "type" and added NOT NULL columns that existing rows can't fill.

-- CreateEnum
CREATE TYPE "DocumentKind" AS ENUM ('UPLOAD', 'GS1', 'GS2', 'GS3', 'LETTER', 'INVOICE', 'RECEIPT');

-- The old "type" column held the form field's name (e.g. "securityPlan"): keep it as field_name.
ALTER TABLE "documents" RENAME COLUMN "type" TO "field_name";
ALTER TABLE "documents" ALTER COLUMN "field_name" DROP NOT NULL;

-- New columns, nullable first so existing rows can be filled in
ALTER TABLE "documents"
  ADD COLUMN "user_id" INTEGER,
  ADD COLUMN "kind" "DocumentKind" NOT NULL DEFAULT 'UPLOAD',
  ADD COLUMN "original_name" TEXT,
  ADD COLUMN "mime_type" TEXT,
  ADD COLUMN "size_bytes" INTEGER,
  ADD COLUMN "uploaded_by_id" INTEGER,
  ALTER COLUMN "application_id" DROP NOT NULL;

-- Existing files: owned and uploaded by the application's applicant; type and size unknown;
-- the original name is lost, so use the stored file name (e.g. "3f9c...e1.pdf").
UPDATE "documents" d SET "user_id" = a."user_id", "uploaded_by_id" = a."user_id"
FROM "applications" a WHERE a."id" = d."application_id";
UPDATE "documents" SET "original_name" = regexp_replace("file_path", '^.*/', '') WHERE "original_name" IS NULL;
UPDATE "documents" SET "mime_type" = 'application/octet-stream' WHERE "mime_type" IS NULL;
UPDATE "documents" SET "size_bytes" = 0 WHERE "size_bytes" IS NULL;

-- Now every row has them: make them required
ALTER TABLE "documents"
  ALTER COLUMN "user_id" SET NOT NULL,
  ALTER COLUMN "original_name" SET NOT NULL,
  ALTER COLUMN "mime_type" SET NOT NULL,
  ALTER COLUMN "size_bytes" SET NOT NULL;

-- CreateIndex
CREATE UNIQUE INDEX "documents_file_path_key" ON "documents"("file_path");
CREATE INDEX "documents_application_id_created_at_idx" ON "documents"("application_id", "created_at");
CREATE INDEX "documents_user_id_idx" ON "documents"("user_id");

-- Deleting an application keeps its documents (Person 6: the grant may reuse them)
ALTER TABLE "documents" DROP CONSTRAINT "documents_application_id_fkey";
ALTER TABLE "documents" ADD CONSTRAINT "documents_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "documents" ADD CONSTRAINT "documents_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "documents" ADD CONSTRAINT "documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
