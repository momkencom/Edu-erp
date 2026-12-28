ALTER TABLE "Supplier"
ADD COLUMN "organizationId" TEXT;

DROP INDEX IF EXISTS "Supplier_code_key";
CREATE UNIQUE INDEX "Supplier_organizationId_code_key"
ON "Supplier"("organizationId", "code");

CREATE INDEX "Supplier_organizationId_idx"
ON "Supplier"("organizationId");

ALTER TABLE "Supplier"
ADD CONSTRAINT "Supplier_organizationId_fkey"
FOREIGN KEY ("organizationId") REFERENCES "Organization"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PurchaseReceipt"
ADD COLUMN "warehouseId" TEXT,
ADD COLUMN "idempotencyKey" TEXT;

CREATE UNIQUE INDEX "PurchaseReceipt_idempotencyKey_key"
ON "PurchaseReceipt"("idempotencyKey");

CREATE INDEX "PurchaseReceipt_orderId_receivedAt_idx"
ON "PurchaseReceipt"("orderId", "receivedAt");

ALTER TABLE "PurchaseReceipt"
ADD CONSTRAINT "PurchaseReceipt_warehouseId_fkey"
FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PurchaseOrderLine" (
  "id" TEXT NOT NULL,
  "orderId" TEXT NOT NULL,
  "itemId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "receivedQuantity" INTEGER NOT NULL DEFAULT 0,
  "unitCost" DECIMAL(14,2) NOT NULL,
  CONSTRAINT "PurchaseOrderLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PurchaseOrderLine_orderId_itemId_key"
ON "PurchaseOrderLine"("orderId", "itemId");

CREATE INDEX "PurchaseOrderLine_itemId_idx"
ON "PurchaseOrderLine"("itemId");

ALTER TABLE "PurchaseOrderLine"
ADD CONSTRAINT "PurchaseOrderLine_orderId_fkey"
FOREIGN KEY ("orderId") REFERENCES "PurchaseOrder"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PurchaseOrderLine"
ADD CONSTRAINT "PurchaseOrderLine_itemId_fkey"
FOREIGN KEY ("itemId") REFERENCES "InventoryItem"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PurchaseReceiptLine" (
  "id" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "orderLineId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitCost" DECIMAL(14,2) NOT NULL,
  CONSTRAINT "PurchaseReceiptLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "PurchaseReceiptLine_receiptId_orderLineId_key"
ON "PurchaseReceiptLine"("receiptId", "orderLineId");

CREATE INDEX "PurchaseReceiptLine_orderLineId_idx"
ON "PurchaseReceiptLine"("orderLineId");

ALTER TABLE "PurchaseReceiptLine"
ADD CONSTRAINT "PurchaseReceiptLine_receiptId_fkey"
FOREIGN KEY ("receiptId") REFERENCES "PurchaseReceipt"("id")
ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "PurchaseReceiptLine"
ADD CONSTRAINT "PurchaseReceiptLine_orderLineId_fkey"
FOREIGN KEY ("orderLineId") REFERENCES "PurchaseOrderLine"("id")
ON DELETE RESTRICT ON UPDATE CASCADE;
