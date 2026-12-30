import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInventoryValuation, calculateReplenishmentProposal } from './inventory-reporting-invariants';

const line = (overrides: Partial<Parameters<typeof calculateInventoryValuation>[0][number] & { inventoryValue: number }> = {}) => ({
  warehouseId: 'wh-1', warehouseCode: 'MAIN', branchId: 'br-1', branchCode: 'HQ',
  itemId: 'item-1', sku: 'PEN-01', itemNameEn: 'Pen', quantity: 4, averageUnitCost: 2.5, ...overrides,
});

test('values inventory lines using weighted-average unit cost and totals', () => {
  assert.deepEqual(calculateInventoryValuation([line(), line({ itemId: 'item-2', quantity: 3, averageUnitCost: 4 })]), {
    lines: [line({ inventoryValue: 10 }), line({ itemId: 'item-2', quantity: 3, averageUnitCost: 4, inventoryValue: 12 })],
    totalQuantity: 7, totalValue: 22,
  });
});

test('rejects invalid valuation inputs', () => {
  assert.throws(() => calculateInventoryValuation([line({ quantity: -1 })]), /non-negative/i);
  assert.throws(() => calculateInventoryValuation([line({ averageUnitCost: Number.NaN })]), /non-negative/i);
});

test('suggests only items at or below reorder level and restores one unit above threshold', () => {
  assert.deepEqual(calculateReplenishmentProposal(3, 5), { currentQuantity: 3, reorderLevel: 5, suggestedQuantity: 3 });
  assert.deepEqual(calculateReplenishmentProposal(5, 5), { currentQuantity: 5, reorderLevel: 5, suggestedQuantity: 1 });
  assert.equal(calculateReplenishmentProposal(6, 5), null);
});

test('rejects invalid replenishment inputs', () => {
  assert.throws(() => calculateReplenishmentProposal(-1, 2), /non-negative integers/i);
  assert.throws(() => calculateReplenishmentProposal(2, 1.5), /non-negative integers/i);
});
