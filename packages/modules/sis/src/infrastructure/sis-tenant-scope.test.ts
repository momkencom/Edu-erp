import test from 'node:test';
import assert from 'node:assert/strict';
import { PrismaSisRepository } from './prisma-sis.repository';
import {
  buildGuardianTenantWhere,
  buildStudentGuardianTenantWhere,
  buildStudentTenantWhere,
} from './sis-tenant-scope';

test('student lookup scopes through branch organization to the active tenant', () => {
  assert.deepEqual(buildStudentTenantWhere('student-a', 'tenant-a'), {
    id: 'student-a',
    branch: { organization: { tenantId: 'tenant-a' } },
  });
});

test('guardian lookup requires and applies the active tenant', () => {
  assert.deepEqual(buildGuardianTenantWhere('guardian-a', 'tenant-a'), {
    id: 'guardian-a',
    tenantId: 'tenant-a',
  });
});

test('student guardian link deletion scopes both related records to the same tenant', () => {
  assert.deepEqual(buildStudentGuardianTenantWhere('student-a', 'guardian-a', 'tenant-a'), {
    studentId: 'student-a',
    guardianId: 'guardian-a',
    student: { branch: { organization: { tenantId: 'tenant-a' } } },
    guardian: { tenantId: 'tenant-a' },
  });
});

test('tenant-scoped student queries reject missing identifiers', () => {
  assert.throws(() => buildStudentTenantWhere('student-a', ' '), /scope are required/);
  assert.throws(() => buildGuardianTenantWhere('', 'tenant-a'), /scope are required/);
  assert.throws(() => buildStudentGuardianTenantWhere('student-a', 'guardian-a', ''), /scope are required/);
});

test('guardian linking rejects a student outside the active tenant before mutations', async () => {
  let mutations = 0;
  const tx = {
    student: { findFirst: async () => null },
    guardian: { findFirst: async () => ({ id: 'guardian-a' }) },
    studentGuardian: {
      updateMany: async () => { mutations += 1; },
      upsert: async () => { mutations += 1; },
    },
  };
  const repository = new PrismaSisRepository({ $transaction: (work: (client: typeof tx) => Promise<void>) => work(tx) } as never);

  await assert.rejects(
    repository.linkStudentGuardian('student-b', {
      guardianId: 'guardian-a',
      relationship: 'father',
      isPrimary: true,
      pickupAuthorized: true,
    }, 'tenant-a'),
    /Student not found in the active tenant/,
  );
  assert.equal(mutations, 0);
});

test('guardian linking rejects a guardian from another tenant before mutations', async () => {
  let mutations = 0;
  const tx = {
    student: { findFirst: async () => ({ id: 'student-a' }) },
    guardian: { findFirst: async () => null },
    studentGuardian: {
      updateMany: async () => { mutations += 1; },
      upsert: async () => { mutations += 1; },
    },
  };
  const repository = new PrismaSisRepository({ $transaction: (work: (client: typeof tx) => Promise<void>) => work(tx) } as never);

  await assert.rejects(
    repository.linkStudentGuardian('student-a', {
      guardianId: 'guardian-b',
      relationship: 'father',
      isPrimary: true,
      pickupAuthorized: true,
    }, 'tenant-a'),
    /Guardian not found in the active tenant/,
  );
  assert.equal(mutations, 0);
});

test('guardian unlink rejects a student from another tenant before deletion', async () => {
  let deletions = 0;
  const tx = {
    student: { findFirst: async () => null },
    studentGuardian: { deleteMany: async () => { deletions += 1; } },
  };
  const repository = new PrismaSisRepository({ $transaction: (work: (client: typeof tx) => Promise<void>) => work(tx) } as never);

  await assert.rejects(
    repository.unlinkStudentGuardian('student-b', 'guardian-b', 'tenant-a'),
    /Student not found in the active tenant/,
  );
  assert.equal(deletions, 0);
});
