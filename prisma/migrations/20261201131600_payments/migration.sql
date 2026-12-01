-- Migration 6: payments (D12, A3). Written by hand so existing rows keep their data:
-- Prisma's draft dropped "method" and "transaction_ref" instead of converting them.

-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('MOBILE_MONEY', 'CARD', 'BANK', 'MOCK');

-- method: text -> PaymentMethod. Known words are mapped; anything else becomes empty (NULL).
ALTER TABLE "payments" ALTER COLUMN "method" TYPE "PaymentMethod" USING (
  CASE upper(replace(trim("method"), ' ', '_'))
    WHEN 'MOBILE_MONEY' THEN 'MOBILE_MONEY'
    WHEN 'MOMO'         THEN 'MOBILE_MONEY'
    WHEN 'CARD'         THEN 'CARD'
    WHEN 'BANK'         THEN 'BANK'
    WHEN 'MOCK'         THEN 'MOCK'
    ELSE NULL
  END
)::"PaymentMethod";

-- transaction_ref is the payment provider's reference: rename it (keeps values and uniqueness)
ALTER TABLE "payments" RENAME COLUMN "transaction_ref" TO "provider_reference";
ALTER INDEX "payments_transaction_ref_key" RENAME TO "payments_provider_reference_key";

-- New columns
ALTER TABLE "payments"
  ADD COLUMN "invoice_no" TEXT,
  ADD COLUMN "receipt_no" TEXT,
  ADD COLUMN "verified_by_id" INTEGER,
  ADD COLUMN "verified_at" TIMESTAMP(3),
  ADD COLUMN "refunded_at" TIMESTAMP(3);

-- Payments made at submit before this migration (development data) have no invoice:
-- give them INV-LEGACY-<id>, which can never clash with a real INV-YYYY-NNNNN number.
UPDATE "payments" SET "invoice_no" = 'INV-LEGACY-' || "id" WHERE "invoice_no" IS NULL;
ALTER TABLE "payments" ALTER COLUMN "invoice_no" SET NOT NULL;

-- Payment records must never disappear with an application: Cascade -> Restrict
ALTER TABLE "payments" DROP CONSTRAINT "payments_application_id_fkey";
ALTER TABLE "payments" ADD CONSTRAINT "payments_application_id_fkey" FOREIGN KEY ("application_id") REFERENCES "applications"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- CreateIndex
CREATE UNIQUE INDEX "payments_invoice_no_key" ON "payments"("invoice_no");
CREATE UNIQUE INDEX "payments_receipt_no_key" ON "payments"("receipt_no");
CREATE INDEX "payments_application_id_idx" ON "payments"("application_id");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_verified_by_id_fkey" FOREIGN KEY ("verified_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
