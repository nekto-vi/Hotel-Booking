ALTER TABLE "users"
ADD COLUMN "login_code_hash" TEXT,
ADD COLUMN "login_code_expires_at" TIMESTAMP(3),
ADD COLUMN "login_code_attempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "login_code_sent_at" TIMESTAMP(3);
