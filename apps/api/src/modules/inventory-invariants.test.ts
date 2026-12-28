import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateInventoryBalance, type InventoryMovementKind } from './inventory-invariants';

test('receipt increases quantity and recalculates weighted average unit cost', () => {
  assert.deepEqual(calculateInventoryBalance({
    quantity: 10,
    averageUnitCost: 4,
  }, { kind: 'receipt', quantity: 5, unitCost: 10 }), {
    quantity: 15,
    averageUnitCost: 6,
  });
});

test('issue decreases quantity without changing average unit cost', () => {
  assert.deepEqual(calculateInventoryBalance({
    quantity: 10,
    averageUnitCost: 7.25,
  }, { kind: 'issue', quantity: 3 }), {
    quantity: 7,
    averageUnitCost: 7.25,
  });
});

test('transfer out decreases quantity and preserves valuation', () => {
  assert.deepEqual(calculateInventoryBalance({
    quantity: 8,
    averageUnitCost: 12,
  }, { kind: 'transfer_out', quantity: 2 }), {
    quantity: 6,
    averageUnitCost: 12,
  });
});

test('transfer in increases quantity using transferred unit cost', () => {
  assert.deepEqual(calculateInventoryBalance({
    quantity: 8,
    averageUnitCost: 10,
  }, { kind: 'transfer_in', quantity: 2, unitCost: 20 }), {
    quantity: 10,
    averageUnitCost: 12,
  });
});

test('issue cannot make stock negative', () => {
  assert.throws(
    () => calculateInventoryBalance({ quantity: 2, averageUnitCost: 5 }, { kind: 'issue', quantity: 3 }),
    /insufficient stock/i,
  );
});

test('movement quantity must be a positive integer', () => {
  for (const quantity of [0, -1, 1.5, Number.NaN]) {
    assert.throws(
      () => calculateInventoryBalance({ quantity: 2, averageUnitCost: 5 }, { kind: 'receipt', quantity }),
      /positive integer/i,
    );
  }
});

test('movement kinds are constrained to the supported ledger vocabulary', () => {
  const invalidKind = 'consume' as InventoryMovementKind;
  assert.throws(
    () => calculateInventoryBalance({ quantity: 2, averageUnitCost: 5 }, { kind: invalidKind, quantity: 1 }),
    /unsupported movement kind/i,
  );
});

test('receipt unit cost must be a finite non-negative amount', () => {
  for (const unitCost of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(
      () => calculateInventoryBalance({ quantity: 2, averageUnitCost: 5 }, { kind: 'receipt', quantity: 1, unitCost }),
      /valid non-negative unit cost/i,
    );
  }
});
