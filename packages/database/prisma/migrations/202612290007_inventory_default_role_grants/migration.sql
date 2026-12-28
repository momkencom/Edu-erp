-- Extend existing baseline roles with the inventory module's action-level permissions.
-- On a fresh database these rows may not exist yet; the repeatable seed applies the same matrix.
INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" AS role
JOIN "Permission" AS permission
  ON permission."code" IN (
    'inventory.view',
    'inventory.create',
    'inventory.update',
    'inventory.approve',
    'inventory.export'
  )
WHERE role."code" = 'branch_admin'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;

INSERT INTO "RolePermission" ("roleId", "permissionId")
SELECT role."id", permission."id"
FROM "Role" AS role
JOIN "Permission" AS permission
  ON permission."code" IN (
    'inventory.view',
    'inventory.approve',
    'inventory.export'
  )
WHERE role."code" = 'accountant'
ON CONFLICT ("roleId", "permissionId") DO NOTHING;
