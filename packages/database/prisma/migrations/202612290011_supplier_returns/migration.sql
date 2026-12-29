ALTER TABLE "PurchaseReceiptLine"
ADD COLUMN "returnedQuantity" INTEGER NOT NULL DEFAULT 0;

CREATE TABLE "SupplierReturn" (
  "id" TEXT NOT NULL,
  "receiptId" TEXT NOT NULL,
  "warehouseId" TEXT NOT NULL,
  "idempotencyKey" TEXT,
  "notes" TEXT NOT NULL DEFAULT '',
  "createdByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SupplierReturn_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierReturn_idempotencyKey_key" ON "SupplierReturn"("idempotencyKey");
CREATE INDEX "SupplierReturn_receiptId_createdAt_idx" ON "SupplierReturn"("receiptId", "createdAt");

ALTER TABLE "SupplierReturn"
ADD CONSTRAINT "SupplierReturn_receiptId_fkey"
FOREIGN KEY ("receiptId") REFERENCES "PurchaseReceipt"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "SupplierReturn"
ADD CONSTRAINT "SupplierReturn_warehouseId_fkey"
FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SupplierReturnLine" (
  "id" TEXT NOT NULL,
  "supplierReturnId" TEXT NOT NULL,
  "receiptLineId" TEXT NOT NULL,
  "quantity" INTEGER NOT NULL,
  "unitCost" DECIMAL(14,2) NOT NULL,
  CONSTRAINT "SupplierReturnLine_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SupplierReturnLine_supplierReturnId_receiptLineId_key"
ON "SupplierReturnLine"("supplierReturnId", "receiptLineId");
CREATE INDEX "SupplierReturnLine_receiptLineId_idx" ON "SupplierReturnLine"("receiptLineId");

ALTER TABLE "SupplierReturnLine"
ADD CONSTRAINT "SupplierReturnLine_supplierReturnId_fkey"
FOREIGN KEY ("supplierReturnId") REFERENCES "SupplierReturn"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "SupplierReturnLine"
ADD CONSTRAINT "SupplierReturnLine_receiptLineId_fkey"
FOREIGN KEY ("receiptLineId") REFERENCES "PurchaseReceiptLine"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
