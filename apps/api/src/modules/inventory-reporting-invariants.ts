export interface InventoryValuationLine {
  warehouseId: string;
  warehouseCode: string;
  branchId: string;
  branchCode: string;
  itemId: string;
  sku: string;
  itemNameEn: string;
  quantity: number;
  averageUnitCost: number;
}

export interface InventoryValuationResult {
  lines: Array<InventoryValuationLine & { inventoryValue: number }>;
  totalQuantity: number;
  totalValue: number;
}

export function calculateInventoryValuation(lines: InventoryValuationLine[]): InventoryValuationResult {
  const valuedLines = lines.map((line) => {
    if (!Number.isInteger(line.quantity) || line.quantity < 0 || !Number.isFinite(line.averageUnitCost) || line.averageUnitCost < 0) {
      throw new Error('Inventory valuation requires non-negative integer quantities and valid unit costs.');
    }
    return { ...line, inventoryValue: Math.round((line.quantity * line.averageUnitCost + Number.EPSILON) * 100) / 100 };
  });
  return {
    lines: valuedLines,
    totalQuantity: valuedLines.reduce((sum, line) => sum + line.quantity, 0),
    totalValue: Math.round((valuedLines.reduce((sum, line) => sum + line.inventoryValue, 0) + Number.EPSILON) * 100) / 100,
  };
}

export function calculateReplenishmentProposal(quantity: number, reorderLevel: number): { currentQuantity: number; reorderLevel: number; suggestedQuantity: number } | null {
  if (!Number.isInteger(quantity) || quantity < 0 || !Number.isInteger(reorderLevel) || reorderLevel < 0) {
    throw new Error('Quantity and reorder level must be non-negative integers.');
  }
  if (quantity > reorderLevel) return null;
  return { currentQuantity: quantity, reorderLevel, suggestedQuantity: reorderLevel - quantity + 1 };
}
