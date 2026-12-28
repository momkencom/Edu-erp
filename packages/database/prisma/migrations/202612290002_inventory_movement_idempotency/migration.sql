ALTER TABLE "StockMovement"
ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "StockMovement_idempotencyKey_key"
ON "StockMovement"("idempotencyKey");

CREATE INDEX "StockMovement_warehouseId_itemId_createdAt_idx"
ON "StockMovement"("warehouseId", "itemId", "createdAt");

CREATE INDEX "StockMovement_itemId_createdAt_idx"
ON "StockMovement"("itemId", "createdAt");
