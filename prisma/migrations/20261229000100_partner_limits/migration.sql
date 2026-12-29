-- CreateTable
CREATE TABLE "partner_limits" (
    "key" TEXT NOT NULL,
    "count" INTEGER NOT NULL,
    "expires_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "partner_limits_pkey" PRIMARY KEY ("key")
);

-- CreateIndex
CREATE INDEX "partner_limits_expires_at_idx" ON "partner_limits"("expires_at");
