-- Migration 9: every timestamp becomes TIMESTAMPTZ(3) (D17).
-- Prisma has always written these columns in UTC. "AT TIME ZONE 'UTC'" tells PostgreSQL so;
-- without it, PostgreSQL would read the old values in the server's own time zone
-- (Africa/Lusaka on a Zambian server) and every existing time would move by 2 hours.
-- AlterTable
ALTER TABLE "application_history" ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "applications" ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
ALTER COLUMN "updated_at" SET DATA TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC',
ALTER COLUMN "decided_at" SET DATA TYPE TIMESTAMPTZ(3) USING "decided_at" AT TIME ZONE 'UTC',
ALTER COLUMN "submitted_at" SET DATA TYPE TIMESTAMPTZ(3) USING "submitted_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "certificates" ALTER COLUMN "issued_at" SET DATA TYPE TIMESTAMPTZ(3) USING "issued_at" AT TIME ZONE 'UTC',
ALTER COLUMN "valid_from" SET DATA TYPE TIMESTAMPTZ(3) USING "valid_from" AT TIME ZONE 'UTC',
ALTER COLUMN "valid_to" SET DATA TYPE TIMESTAMPTZ(3) USING "valid_to" AT TIME ZONE 'UTC',
ALTER COLUMN "revoked_at" SET DATA TYPE TIMESTAMPTZ(3) USING "revoked_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "documents" ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "payments" ALTER COLUMN "paid_at" SET DATA TYPE TIMESTAMPTZ(3) USING "paid_at" AT TIME ZONE 'UTC',
ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
ALTER COLUMN "verified_at" SET DATA TYPE TIMESTAMPTZ(3) USING "verified_at" AT TIME ZONE 'UTC',
ALTER COLUMN "refunded_at" SET DATA TYPE TIMESTAMPTZ(3) USING "refunded_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "services" ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
ALTER COLUMN "updated_at" SET DATA TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "signatures" ALTER COLUMN "signed_at" SET DATA TYPE TIMESTAMPTZ(3) USING "signed_at" AT TIME ZONE 'UTC';

-- AlterTable
ALTER TABLE "users" ALTER COLUMN "created_at" SET DATA TYPE TIMESTAMPTZ(3) USING "created_at" AT TIME ZONE 'UTC',
ALTER COLUMN "updated_at" SET DATA TYPE TIMESTAMPTZ(3) USING "updated_at" AT TIME ZONE 'UTC';

