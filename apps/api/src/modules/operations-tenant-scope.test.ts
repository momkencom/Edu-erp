import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildInventoryBalanceBranchScope,
  buildLibraryBookBranchScope,
  buildTransportRouteBranchScope,
} from './operations-tenant-scope';

test('library book lookup is restricted to membership branches', () => {
  assert.deepEqual(buildLibraryBookBranchScope(['branch-a', 'branch-b']), {
    copies: { some: { branchId: { in: ['branch-a', 'branch-b'] } } },
  });
});

test('active branch narrows library copies', () => {
  assert.deepEqual(buildLibraryBookBranchScope(['branch-a', 'branch-b'], 'branch-b'), {
    copies: { some: { branchId: 'branch-b' } },
  });
});

test('inventory balances are restricted to membership branches', () => {
  assert.deepEqual(buildInventoryBalanceBranchScope(['branch-a']), {
    warehouse: { branchId: { in: ['branch-a'] } },
  });
});

test('active branch narrows inventory balances to one warehouse branch', () => {
  assert.deepEqual(buildInventoryBalanceBranchScope(['branch-a', 'branch-b'], 'branch-a'), {
    warehouse: { branchId: 'branch-a' },
  });
});

test('inventory balances fail closed when active branch is outside membership', () => {
  assert.deepEqual(buildInventoryBalanceBranchScope(['branch-a'], 'branch-outsider'), {
    warehouse: { branchId: { in: [] } },
  });
});

test('inventory balances fail closed when membership has no branches', () => {
  assert.deepEqual(buildInventoryBalanceBranchScope([]), {
    warehouse: { branchId: { in: [] } },
  });
});

test('payroll lines are restricted to employees in permitted branches', async () => {
  const { buildPayrollLineBranchScope } = await import('./operations-tenant-scope');
  assert.deepEqual(buildPayrollLineBranchScope(['branch-a', 'branch-b']), {
    employee: { branchId: { in: ['branch-a', 'branch-b'] } },
  });
});

test('active branch narrows payroll lines to its employees', async () => {
  const { buildPayrollLineBranchScope } = await import('./operations-tenant-scope');
  assert.deepEqual(buildPayrollLineBranchScope(['branch-a', 'branch-b'], 'branch-b'), {
    employee: { branchId: 'branch-b' },
  });
});

test('announcements include global and permitted-branch records only', async () => {
  const { buildAnnouncementBranchScope } = await import('./operations-tenant-scope');
  assert.deepEqual(buildAnnouncementBranchScope(['branch-a', 'branch-b']), {
    OR: [{ branchId: null }, { branchId: { in: ['branch-a', 'branch-b'] } }],
  });
});

test('active branch limits branch announcements while retaining global announcements', async () => {
  const { buildAnnouncementBranchScope } = await import('./operations-tenant-scope');
  assert.deepEqual(buildAnnouncementBranchScope(['branch-a', 'branch-b'], 'branch-a'), {
    OR: [{ branchId: null }, { branchId: 'branch-a' }],
  });
});

test('facility maintenance records are restricted to facility branch', async () => {
  const { buildMaintenanceBranchScope } = await import('./operations-tenant-scope');
  assert.deepEqual(buildMaintenanceBranchScope(['branch-a', 'branch-b'], 'branch-b'), {
    branchId: 'branch-b',
  });
});


test('transport routes cannot expose vehicles from branches outside membership', () => {
  assert.deepEqual(buildTransportRouteBranchScope(['branch-a', 'branch-b']), {
    branchId: { in: ['branch-a', 'branch-b'] },
    OR: [
      { vehicleId: null },
      { vehicle: { is: { branchId: { in: ['branch-a', 'branch-b'] } } } },
    ],
  });
});

test('active branch constrains both transport routes and assigned vehicles', () => {
  assert.deepEqual(buildTransportRouteBranchScope(['branch-a', 'branch-b'], 'branch-b'), {
    branchId: 'branch-b',
    OR: [
      { vehicleId: null },
      { vehicle: { is: { branchId: 'branch-b' } } },
    ],
  });
});
