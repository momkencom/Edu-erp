DROP INDEX IF EXISTS "InventoryItem_sku_key";
CREATE UNIQUE INDEX "InventoryItem_organizationId_sku_key"
ON "InventoryItem"("organizationId", "sku");

DROP INDEX IF EXISTS "Warehouse_code_key";
CREATE UNIQUE INDEX "Warehouse_branchId_code_key"
ON "Warehouse"("branchId", "code");
