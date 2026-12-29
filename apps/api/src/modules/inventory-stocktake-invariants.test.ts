import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateStocktakeVariance } from './inventory-stocktake-invariants';

test('stocktake surplus produces an inbound adjustment', () => {
  assert.deepEqual(calculateStocktakeVariance(8, 11), {
    variance: 3, movementKind: 'adjustment_in', movementQuantity: 3,
  });
});

test('stocktake shortage produces an outbound adjustment', () => {
  assert.deepEqual(calculateStocktakeVariance(12, 7), {
    variance: -5, movementKind: 'adjustment_out', movementQuantity: 5,
  });
});

test('matching count creates no movement', () => {
  assert.deepEqual(calculateStocktakeVariance(6, 6), {
    variance: 0, movementKind: null, movementQuantity: 0,
  });
});

test('system and counted quantities must be non-negative integers', () => {
  for (const value of [-1, 1.5, Number.NaN]) {
    assert.throws(() => calculateStocktakeVariance(value, 1), /system quantity/i);
    assert.throws(() => calculateStocktakeVariance(1, value), /counted quantity/i);
  }
});
