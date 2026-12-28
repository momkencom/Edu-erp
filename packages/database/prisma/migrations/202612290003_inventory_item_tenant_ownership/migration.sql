ALTER TABLE "InventoryItem"
ADD COLUMN "organizationId" TEXT;

CREATE INDEX "InventoryItem_organizationId_idx"
ON "InventoryItem"("organizationId");

ALTER TABLE "InventoryItem"
ADD CONSTRAINT "InventoryItem_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

-- Legacy inventory items remain unassigned because the existing rows do not
-- contain a reliable tenant/organization owner. New API-created items are tenant-owned.
