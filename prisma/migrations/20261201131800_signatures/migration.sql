-- Migration 8: signatures (A1), with Person 6's review on #21.
-- CreateEnum
CREATE TYPE "SignatureKind" AS ENUM ('APPLICANT_DECLARATION', 'OFFICIAL');

-- CreateTable
CREATE TABLE "signatures" (
    "id" SERIAL NOT NULL,
    "kind" "SignatureKind" NOT NULL,
    "signer_id" INTEGER NOT NULL,
    "signer_name" TEXT NOT NULL,
    "role" "Role" NOT NULL,
    "typed_name" TEXT,
    "application_id" INTEGER NOT NULL,
    "document_id" INTEGER NOT NULL,
    "reason" TEXT NOT NULL,
    "location" TEXT NOT NULL,
    "signed_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "sha256" CHAR(64) NOT NULL,

    CONSTRAINT "signatures_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "signatures_document_id_key" ON "signatures"("document_id");

-- CreateIndex
CREATE INDEX "signatures_application_id_idx" ON "signatures"("application_id");

-- AddForeignKey
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_signer_id_fkey" FOREIGN KEY ("signer_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "documents"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- sha256 must be 64 lowercase hex characters (Prisma can't express this, so it lives only here)
ALTER TABLE "signatures" ADD CONSTRAINT "signatures_sha256_check" CHECK ("sha256" ~ '^[0-9a-f]{64}$');

-- Append-only (Person 6, #21): the database itself refuses to change or delete a signature.
CREATE FUNCTION "signatures_append_only"() RETURNS trigger AS $$
BEGIN
  RAISE EXCEPTION 'Signatures are append-only: they cannot be changed or deleted';
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER "signatures_no_update_or_delete"
  BEFORE UPDATE OR DELETE ON "signatures"
  FOR EACH ROW EXECUTE FUNCTION "signatures_append_only"();
