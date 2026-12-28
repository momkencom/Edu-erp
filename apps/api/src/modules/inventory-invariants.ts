export type InventoryMovementKind =
  | 'receipt'
  | 'issue'
  | 'adjustment_in'
  | 'adjustment_out'
  | 'transfer_in'
  | 'transfer_out';

export interface InventoryBalanceSnapshot {
  quantity: number;
  averageUnitCost: number;
}

export interface InventoryMovementInput {
  kind: InventoryMovementKind;
  quantity: number;
  unitCost?: number;
}

const supportedKinds = new Set<string>([
  'receipt',
  'issue',
  'adjustment_in',
  'adjustment_out',
  'transfer_in',
  'transfer_out',
]);

const increasesStock = new Set<InventoryMovementKind>(['receipt', 'adjustment_in', 'transfer_in']);
const decreasesStock = new Set<InventoryMovementKind>(['issue', 'adjustment_out', 'transfer_out']);

function roundCurrency(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function calculateInventoryBalance(
  current: InventoryBalanceSnapshot,
  movement: InventoryMovementInput,
): InventoryBalanceSnapshot {
  if (!supportedKinds.has(movement.kind)) {
    throw new Error('Unsupported movement kind.');
  }
  if (!Number.isInteger(movement.quantity) || movement.quantity <= 0) {
    throw new Error('Movement quantity must be a positive integer.');
  }
  if (!Number.isInteger(current.quantity) || current.quantity < 0) {
    throw new Error('Current stock quantity must be a non-negative integer.');
  }
  if (!Number.isFinite(current.averageUnitCost) || current.averageUnitCost < 0) {
    throw new Error('Current average unit cost must be a valid non-negative unit cost.');
  }

  if (movement.unitCost !== undefined &&
      (!Number.isFinite(movement.unitCost) || movement.unitCost < 0)) {
    throw new Error('Movement unit cost must be a valid non-negative unit cost.');
  }

  if (decreasesStock.has(movement.kind)) {
    if (current.quantity < movement.quantity) {
      throw new Error('Insufficient stock for this movement.');
    }
    return {
      quantity: current.quantity - movement.quantity,
      averageUnitCost: roundCurrency(current.averageUnitCost),
    };
  }

  if (!increasesStock.has(movement.kind)) {
    throw new Error('Unsupported movement kind.');
  }

  const nextQuantity = current.quantity + movement.quantity;
  const shouldRevalue = movement.kind === 'receipt' ||
    movement.kind === 'transfer_in' ||
    (movement.kind === 'adjustment_in' && movement.unitCost !== undefined);
  if (!shouldRevalue || movement.unitCost === undefined) {
    return { quantity: nextQuantity, averageUnitCost: roundCurrency(current.averageUnitCost) };
  }

  const currentValue = current.quantity * current.averageUnitCost;
  const incomingValue = movement.quantity * movement.unitCost;
  return {
    quantity: nextQuantity,
    averageUnitCost: roundCurrency((currentValue + incomingValue) / nextQuantity),
  };
}
