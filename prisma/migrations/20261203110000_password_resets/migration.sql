-- Forgot password (Person 2): one row per reset request.
-- Only the SHA-256 of the reset code is stored, never the code itself, so a copy of the database
-- can't be used to reset anyone's password. A code works once (used_at) and only until expires_at.
-- Written by Person 3 (all migrations), reviewed by Person 2.

-- CreateTable
CREATE TABLE "password_resets" (
    "id" SERIAL NOT NULL,
    "user_id" INTEGER NOT NULL,
    "token_hash" CHAR(64) NOT NULL,
    "expires_at" TIMESTAMPTZ(3) NOT NULL,
    "used_at" TIMESTAMPTZ(3),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "password_resets_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "password_resets_token_hash_key" ON "password_resets"("token_hash");

-- CreateIndex
CREATE INDEX "password_resets_user_id_idx" ON "password_resets"("user_id");

-- AddForeignKey
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- token_hash must be a SHA-256 in lowercase hex (64 characters), like signatures.sha256: this stops a
-- raw reset code (or an upper-case hash that would never match) being stored by mistake.
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_token_hash_check" CHECK ("token_hash" ~ '^[0-9a-f]{64}$');

-- A code can't expire before it was created.
ALTER TABLE "password_resets" ADD CONSTRAINT "password_resets_expires_after_created_check" CHECK ("expires_at" > "created_at");
