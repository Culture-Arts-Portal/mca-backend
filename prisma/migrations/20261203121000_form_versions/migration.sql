-- Migration 12 (decision log D4, amended 2 Dec; issue #59): every version of a service's form is kept.
-- Case officers propose a change (PENDING_APPROVAL); the admin approves it before it goes live (APPROVED).
-- services.form_schema stays the live copy, so submit and the catalogue keep reading one place.
-- Applications keep the version they started on: applications.form_version = form_versions.version.

-- CreateEnum
CREATE TYPE "FormVersionStatus" AS ENUM ('DRAFT', 'PENDING_APPROVAL', 'APPROVED');

-- CreateTable
CREATE TABLE "form_versions" (
    "id" SERIAL NOT NULL,
    "service_id" INTEGER NOT NULL,
    "version" INTEGER NOT NULL,
    "form_schema" JSONB NOT NULL,
    "status" "FormVersionStatus" NOT NULL DEFAULT 'DRAFT',
    "changed_by_id" INTEGER,
    "approved_by_id" INTEGER,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "approved_at" TIMESTAMPTZ(3),

    CONSTRAINT "form_versions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "form_versions_service_id_version_key" ON "form_versions"("service_id", "version");

-- AddForeignKey
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_service_id_fkey" FOREIGN KEY ("service_id") REFERENCES "services"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_approved_by_id_fkey" FOREIGN KEY ("approved_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Rules the database keeps: versions start at 1, and APPROVED always comes with approved_at
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_version_check" CHECK ("version" >= 1);
ALTER TABLE "form_versions" ADD CONSTRAINT "form_versions_approved_check" CHECK (("status" = 'APPROVED') = ("approved_at" IS NOT NULL));

-- Each existing service's live form becomes its first kept version (APPROVED, no "changed by": it
-- predates this table). The number is the form's own "version", or 1 if it has none.
INSERT INTO "form_versions" ("service_id", "version", "form_schema", "status", "approved_at")
SELECT "id",
       CASE WHEN ("form_schema"->>'version') ~ '^[1-9][0-9]*$' THEN ("form_schema"->>'version')::int ELSE 1 END,
       "form_schema", 'APPROVED', CURRENT_TIMESTAMP
FROM "services";
