INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" AS role
JOIN "Permission" AS permission
  ON permission."code" IN (
    'procurement.view',
    'procurement.create',
    'procurement.update',
    'procurement.approve',
    'procurement.export'
  )
WHERE role."code" = 'branch_admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" AS role
JOIN "Permission" AS permission
  ON permission."code" IN (
    'procurement.view',
    'procurement.create',
    'procurement.approve',
    'procurement.export'
  )
WHERE role."code" = 'accountant'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
