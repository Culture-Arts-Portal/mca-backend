-- AlterTable
ALTER TABLE "application_history" ADD COLUMN     "from_status" "ApplicationStatus",
ADD COLUMN     "to_status" "ApplicationStatus";

-- CreateIndex
CREATE INDEX "application_history_application_id_idx" ON "application_history"("application_id");

-- Fill the new columns for history rows that already exist (development data).
-- to_status: the status each action led to.
UPDATE "application_history" SET "to_status" = (CASE "action"
    WHEN 'STEP_APPROVED' THEN 'UNDER_REVIEW'
    WHEN 'ASSIGNED'      THEN 'UNDER_REVIEW'
    ELSE "action" END)::"ApplicationStatus"
WHERE "action" IN ('SUBMITTED', 'STEP_APPROVED', 'ASSIGNED', 'REVERTED', 'REJECTED',
                   'APPROVED_FOR_PAYMENT', 'APPROVED_FOR_ISSUANCE', 'PERMIT_ISSUED');

-- from_status: the to_status of the status change before it, for the same application
-- (rows that didn't change the status, like notes, are skipped).
UPDATE "application_history" h SET "from_status" = prev."from_status"
FROM (
  SELECT "id", LAG("to_status") OVER (PARTITION BY "application_id" ORDER BY "created_at", "id") AS "from_status"
  FROM "application_history"
  WHERE "to_status" IS NOT NULL
) prev
WHERE prev."id" = h."id";
