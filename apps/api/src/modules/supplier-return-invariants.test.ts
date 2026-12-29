import test from 'node:test';
import assert from 'node:assert/strict';
import { allocateSupplierReturn } from './supplier-return-invariants';

test('allocates a partial supplier return', () => {
  assert.deepEqual(allocateSupplierReturn(10, 2, 3), { returnedQuantity: 5, outstandingQuantity: 5 });
});

test('allows returning the remaining received quantity', () => {
  assert.deepEqual(allocateSupplierReturn(10, 4, 6), { returnedQuantity: 10, outstandingQuantity: 0 });
});

test('rejects return quantities beyond the received outstanding quantity', () => {
  assert.throws(() => allocateSupplierReturn(10, 7, 4), /exceeds/i);
});

test('rejects invalid received, prior-returned and requested quantities', () => {
  assert.throws(() => allocateSupplierReturn(0, 0, 1), /received quantity/i);
  assert.throws(() => allocateSupplierReturn(4, 5, 1), /previously returned/i);
  assert.throws(() => allocateSupplierReturn(4, -1, 1), /previously returned/i);
  assert.throws(() => allocateSupplierReturn(4, 0, 0), /return quantity/i);
  assert.throws(() => allocateSupplierReturn(4, 0, 1.5), /return quantity/i);
});
