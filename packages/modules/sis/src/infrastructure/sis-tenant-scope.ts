export function buildStudentTenantWhere(studentId: string, tenantId: string) {
  if (!studentId.trim() || !tenantId.trim()) {
    throw new Error('Student and tenant scope are required.');
  }

  return {
    id: studentId,
    branch: { organization: { tenantId } },
  };
}

export function buildGuardianTenantWhere(guardianId: string, tenantId: string) {
  if (!guardianId.trim() || !tenantId.trim()) {
    throw new Error('Guardian and tenant scope are required.');
  }

  return { id: guardianId, tenantId };
}

export function buildStudentGuardianTenantWhere(studentId: string, guardianId: string, tenantId: string) {
  if (!studentId.trim() || !guardianId.trim() || !tenantId.trim()) {
    throw new Error('Student, guardian, and tenant scope are required.');
  }

  return {
    studentId,
    guardianId,
    student: { branch: { organization: { tenantId } } },
    guardian: { tenantId },
  };
}
