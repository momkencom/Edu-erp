export function buildLibraryBookBranchScope(
  branchIds: readonly string[],
  activeBranchId?: string,
) {
  return {
    copies: {
      some: {
        branchId: activeBranchId ? activeBranchId : { in: [...branchIds] },
      },
    },
  };
}

export function buildInventoryBalanceBranchScope(branchIds: readonly string[], activeBranchId?: string) {
  const permittedBranchIds = activeBranchId
    ? branchIds.includes(activeBranchId) ? [activeBranchId] : []
    : [...branchIds];
  return { warehouse: { branchId: { in: permittedBranchIds } } };
}

export function buildPayrollLineBranchScope(
  branchIds: readonly string[],
  activeBranchId?: string,
) {
  return {
    employee: {
      branchId: activeBranchId ? activeBranchId : { in: [...branchIds] },
    },
  };
}

export function buildAnnouncementBranchScope(
  branchIds: readonly string[],
  activeBranchId?: string,
) {
  return {
    OR: [
      { branchId: null },
      { branchId: activeBranchId ? activeBranchId : { in: [...branchIds] } },
    ],
  };
}

export function buildMaintenanceBranchScope(
  branchIds: readonly string[],
  activeBranchId?: string,
) {
  return {
    branchId: activeBranchId ? activeBranchId : { in: [...branchIds] },
  };
}

export function buildTransportRouteBranchScope(
  branchIds: readonly string[],
  activeBranchId?: string,
) {
  const branchScope = activeBranchId ? activeBranchId : { in: [...branchIds] };
  return {
    branchId: branchScope,
    OR: [
      { vehicleId: null },
      { vehicle: { is: { branchId: branchScope } } },
    ],
  };
}
