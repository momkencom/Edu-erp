-- Establish independent stock balances per warehouse and SKU.
-- Existing InventoryItem.quantity values are intentionally not backfilled:
-- they have no warehouse attribution, so assigning them would fabricate balances.
CREATE TABLE "WarehouseInventoryBalance" (
    "id" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "quantity" INTEGER NOT NULL DEFAULT 0,
    "averageUnitCost" DECIMAL(14,2) NOT NULL DEFAULT 0,
    "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WarehouseInventoryBalance_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "WarehouseInventoryBalance_warehouseId_itemId_key"
ON "WarehouseInventoryBalance"("warehouseId", "itemId");

CREATE INDEX "WarehouseInventoryBalance_itemId_idx"
ON "WarehouseInventoryBalance"("itemId");

ALTER TABLE "WarehouseInventoryBalance"
ADD CONSTRAINT "WarehouseInventoryBalance_warehouseId_fkey"
FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "WarehouseInventoryBalance"
ADD CONSTRAINT "WarehouseInventoryBalance_itemId_fkey"
FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
