-- CreateTable
CREATE TABLE "counters" (
    "id" SERIAL NOT NULL,
    "name" TEXT NOT NULL,
    "year" INTEGER NOT NULL,
    "value" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "counters_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "counters_name_year_key" ON "counters"("name", "year");

-- Start the MCA counter after the highest reference number already used,
-- so an existing number is never handed out again (D2: never reused).
INSERT INTO "counters" ("name", "year", "value")
SELECT 'MCA',
       CAST(substring("reference_no" FROM 5 FOR 4) AS INTEGER),
       MAX(CAST(substring("reference_no" FROM 10) AS INTEGER))
FROM "applications"
WHERE "reference_no" ~ '^MCA-[0-9]{4}-[0-9]{5,}$'
GROUP BY 2;
