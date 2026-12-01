--Migration 1 (DB design DB): 10 appplication statuses.
-- Old values are mapped, so existing applications keep their meaning:
--RETURNED -> REVERTED, APPROVED -> APPROVED_FOR_ISSUANCE, ISSUED -> PERMIT_ISSUED

-- AlterEnum
BEGIN;
CREATE TYPE "ApplicationStatus_new" AS ENUM ('DRAFT', 'SUBMITTED', 'UNDER_REVIEW', 'REVERTED', 'APPROVED_FOR_PAYMENT', 'PENDING_PAYMENT', 'PAYMENT_PAID', 'APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED', 'REJECTED');
ALTER TABLE "public"."applications" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "applications" ALTER COLUMN "status" TYPE "ApplicationStatus_new" USING (
  CASE "status"::text
    WHEN 'RETURNED' THEN 'REVERTED'
    WHEN 'APPROVED' THEN 'APPROVED_FOR_ISSUANCE'
    WHEN 'ISSUED'   THEN 'PERMIT_ISSUED'
    ELSE "status"::text
  END
)::"ApplicationStatus_new";
ALTER TYPE "ApplicationStatus" RENAME TO "ApplicationStatus_old";
ALTER TYPE "ApplicationStatus_new" RENAME TO "ApplicationStatus";
DROP TYPE "public"."ApplicationStatus_old";
ALTER TABLE "applications" ALTER COLUMN "status" SET DEFAULT 'DRAFT';
COMMIT;

-- Keep the history wording in line with the new status names.
UPDATE "application_history" SET "action" = CASE "action"
    WHEN 'RETURNED' THEN 'REVERTED'
    WHEN 'APPROVED' THEN 'APPROVED_FOR_ISSUANCE'
    WHEN 'ISSUED'   THEN 'PERMIT_ISSUED'
    ELSE "action"
  END
WHERE "action" IN ('RETURNED', 'APPROVED', 'ISSUED');
