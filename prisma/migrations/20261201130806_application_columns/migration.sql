-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "assigned_officer_id" INTEGER,
ADD COLUMN     "decided_at" TIMESTAMP(3),
ADD COLUMN     "fee_amount" DECIMAL(10,2),
ADD COLUMN     "form_version" INTEGER,
ADD COLUMN     "submitted_at" TIMESTAMP(3),
ALTER COLUMN "reference_no" DROP NOT NULL;

-- CreateIndex
CREATE INDEX "applications_assigned_officer_id_idx" ON "applications"("assigned_officer_id");

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_assigned_officer_id_fkey" FOREIGN KEY ("assigned_officer_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Fill the new columns for applications that already exist (development data).
-- Everything that is not a draft was submitted when it was created.
UPDATE "applications" SET "submitted_at" = "created_at" WHERE "status" <> 'DRAFT';

-- The form version the citizen answered: the service's current form_schema version.
UPDATE "applications" a SET "form_version" = (s."form_schema"->>'version')::INTEGER
FROM "services" s WHERE s."id" = a."service_id" AND a."status" <> 'DRAFT';

-- The fee: the first payment's amount, or 0 when the application has no payment.
UPDATE "applications" a SET "fee_amount" = COALESCE(
  (SELECT p."amount" FROM "payments" p WHERE p."application_id" = a."id" ORDER BY p."id" LIMIT 1), 0)
WHERE a."status" <> 'DRAFT';

-- Decided: approved or rejected. updated_at is the best time we have for old rows.
UPDATE "applications" SET "decided_at" = "updated_at"
WHERE "status" IN ('APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED', 'REJECTED');
