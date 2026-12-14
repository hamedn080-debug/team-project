-- صور المشكلة اللي بيرفعها العميل مع الطلب
CREATE TABLE IF NOT EXISTS "RequestPhoto" (
  "id" TEXT NOT NULL,
  "requestId" TEXT NOT NULL,
  "storagePath" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "RequestPhoto_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "RequestPhoto_requestId_fkey" FOREIGN KEY ("requestId")
    REFERENCES "ServiceRequest"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "RequestPhoto_requestId_idx" ON "RequestPhoto"("requestId");
