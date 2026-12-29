CREATE TABLE "StocktakeSession" (
  "id" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "reference" TEXT NOT NULL DEFAULT '',
  "status" TEXT NOT NULL DEFAULT 'draft',
  "createdByUserId" TEXT NOT NULL,
  "approvedByUserId" TEXT,
  "submittedAt" TIMESTAMP(3),
  "approvedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "StocktakeSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StocktakeSession_warehouseId_status_createdAt_idx"
ON "StocktakeSession"("warehouseId", "status", "createdAt");

ALTER TABLE "StocktakeSession"
ADD CONSTRAINT "StocktakeSession_warehouseId_fkey"
FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "StocktakeLine" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "systemQuantity" INTEGER NOT NULL,
  "countedQuantity" INTEGER NOT NULL,
  "variance" INTEGER NOT NULL,
  CONSTRAINT "StocktakeLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StocktakeLine_sessionId_itemId_key"
ON "StocktakeLine"("sessionId", "itemId");

CREATE INDEX "StocktakeLine_itemId_idx" ON "StocktakeLine"("itemId");

ALTER TABLE "StocktakeLine"
ADD CONSTRAINT "StocktakeLine_sessionId_fkey"
FOREIGN KEY ("sessionId") REFERENCES "StocktakeSession"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "StocktakeLine"
ADD CONSTRAINT "StocktakeLine_itemId_fkey"
FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
