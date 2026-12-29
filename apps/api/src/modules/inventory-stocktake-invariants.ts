export interface StocktakeVariance {
  variance: number;
  movementKind: 'adjustment_in' | 'adjustment_out' | null;
  movementQuantity: number;
}

export function calculateStocktakeVariance(systemQuantity: number, countedQuantity: number): StocktakeVariance {
  if (!Number.isInteger(systemQuantity) || systemQuantity < 0) {
    throw new Error('System quantity must be a non-negative integer.');
  }
  if (!Number.isInteger(countedQuantity) || countedQuantity < 0) {
    throw new Error('Counted quantity must be a non-negative integer.');
  }
  const variance = countedQuantity - systemQuantity;
  return {
    variance,
    movementKind: variance > 0 ? 'adjustment_in' : variance < 0 ? 'adjustment_out' : null,
    movementQuantity: Math.abs(variance),
  };
}
