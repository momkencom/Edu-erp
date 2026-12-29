export interface SupplierReturnAllocation {
  returnedQuantity: number;
  outstandingQuantity: number;
}

export function allocateSupplierReturn(receivedQuantity: number, previouslyReturnedQuantity: number, requestedQuantity: number): SupplierReturnAllocation {
  if (!Number.isInteger(receivedQuantity) || receivedQuantity <= 0) throw new Error('Received quantity must be a positive integer.');
  if (!Number.isInteger(previouslyReturnedQuantity) || previouslyReturnedQuantity < 0 || previouslyReturnedQuantity > receivedQuantity) {
    throw new Error('Previously returned quantity must be between zero and received quantity.');
  }
  if (!Number.isInteger(requestedQuantity) || requestedQuantity <= 0) throw new Error('Return quantity must be a positive integer.');
  const outstandingQuantity = receivedQuantity - previouslyReturnedQuantity;
  if (requestedQuantity > outstandingQuantity) throw new Error('Return quantity exceeds the outstanding received quantity.');
  return { returnedQuantity: previouslyReturnedQuantity + requestedQuantity, outstandingQuantity: outstandingQuantity - requestedQuantity };
}
