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


test('student listing fails closed when branch scope is missing', async () => {
  let query: Record<string, unknown> | undefined;
  const repository = new PrismaSisRepository({
    student: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        query = args.where;
        return [];
      },
    },
  } as never);

  await repository.listStudents();
  assert.deepEqual(query, { branchId: { in: [] } });
});

test('in-memory student listing fails closed when branch scope is missing', async () => {
  const { InMemorySisRepository } = await import('./in-memory-sis.repository');
  const repository = new InMemorySisRepository({
    branches: [],
    students: [{ id: 'student-a', branchId: 'branch-a' } as never],
    guardians: [],
    behaviorRecords: [],
    counselorNotes: [],
    healthProfiles: [],
    vaccinations: [],
    clinicVisits: [],
    documents: [],
    clearances: [],
    transfers: [],
    grades: [],
    invoices: [],
  });

  assert.deepEqual(await repository.listStudents(), []);
  assert.equal((await repository.listStudents('all')).length, 1);
});


test('branch-scoped SIS list queries fail closed when scope is missing', async () => {
  const captured: Record<string, Record<string, unknown>> = {};
  const model = (name: string) => ({
    findMany: async (args: { where: Record<string, unknown> }) => {
      captured[name] = args.where;
      return [];
    },
  });
  const repository = new PrismaSisRepository({
    counselorNote: model('counselorNotes'),
    studentHealthProfile: model('healthProfiles'),
    studentVaccination: model('vaccinations'),
    clinicVisit: model('clinicVisits'),
    studentDocument: model('documents'),
    studentClearance: model('clearances'),
    studentBehaviorRecord: model('behavior'),
    studentTransfer: model('transfers'),
  } as never);

  await repository.listCounselorNotes();
  await repository.listHealthProfiles();
  await repository.listVaccinations();
  await repository.listClinicVisits();
  await repository.listStudentDocuments();
  await repository.listClearances();
  await repository.listBehaviorRecords();
  await repository.listTransfers();

  for (const [name, where] of Object.entries(captured)) {
    if (name === 'transfers') {
      assert.deepEqual(where.OR, [
        { fromBranchId: { in: [] } },
        { toBranchId: { in: [] } },
      ]);
    } else {
      assert.deepEqual(where.branchId, { in: [] });
    }
  }
});

test('explicit all scope remains the only unbounded SIS list scope', async () => {
  let query: Record<string, unknown> | undefined;
  const repository = new PrismaSisRepository({
    studentHealthProfile: {
      findMany: async (args: { where: Record<string, unknown> }) => {
        query = args.where;
        return [];
      },
    },
  } as never);

  await repository.listHealthProfiles('all');
  assert.deepEqual(query, {});
});


test('Prisma student lookup requires a branch scope and applies it in the database query', async () => {
  let query: Record<string, unknown> | undefined;
  const repository = new PrismaSisRepository({
    student: {
      findFirst: async (args: { where: Record<string, unknown> }) => {
        query = args.where;
        return null;
      },
    },
  } as never);

  assert.equal(await repository.findStudentById('student-a'), null);
  assert.equal(query, undefined);
  await repository.findStudentById('student-a', ['branch-a', 'branch-b']);
  assert.deepEqual(query, { id: 'student-a', branchId: { in: ['branch-a', 'branch-b'] } });
});
