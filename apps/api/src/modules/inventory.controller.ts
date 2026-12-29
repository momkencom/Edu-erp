import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Patch, Post, Query, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PrismaService } from '../infrastructure/database/prisma.service';
import { BranchScopeGuard, JwtAuthGuard, PermissionsGuard, type VerifiedRequestUser } from '../common/guards/auth.guards';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { calculateInventoryBalance } from './inventory-invariants';
import { calculateInventoryValuation, calculateReplenishmentProposal } from './inventory-reporting-invariants';

type InventoryRequest = Request & { user: VerifiedRequestUser; activeBranchId?: string; correlationId?: string };
type MovementKind = 'receipt' | 'issue' | 'adjustment_in' | 'adjustment_out';

@ApiTags('Inventory & Warehousing')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@Controller('operations/inventory')
export class InventoryController {
  constructor(private readonly prisma: PrismaService) {}

  private permittedBranchIds(req: InventoryRequest): string[] {
    if (req.activeBranchId) return req.user.branchIds.includes(req.activeBranchId) ? [req.activeBranchId] : [];
    return [...req.user.branchIds];
  }

  private validateKey(key?: string): string | undefined {
    if (key === undefined || key === '') return undefined;
    if (typeof key !== 'string' || key.length > 100 || key.trim() !== key) {
      throw new BadRequestException('idempotencyKey must be a non-empty string up to 100 characters.');
    }
    return key;
  }


  private async tenantOrganization(req: InventoryRequest) {
    const organization = await this.prisma.organization.findFirst({
      where: { tenantId: req.user.tenantId },
      select: { id: true },
    });
    if (!organization) throw new NotFoundException('Organization not found in the active tenant.');
    return organization;
  }

  @Get('items')
  @RequirePermissions('inventory.view')
  async items(@Req() req: InventoryRequest) {
    const organization = await this.tenantOrganization(req);
    const data = await this.prisma.inventoryItem.findMany({
      where: { organizationId: organization.id },
      orderBy: { sku: 'asc' },
    });
    return { success: true, data, correlationId: req.correlationId };
  }

  @Post('items')
  @RequirePermissions('inventory.create')
  async createItem(
    @Body() body: { sku: string; nameEn: string; nameAr: string; category: string; unit: string; reorderLevel?: number },
    @Req() req: InventoryRequest,
  ) {
    if (!body.sku?.trim() || !body.nameEn?.trim() || !body.nameAr?.trim() ||
        !body.category?.trim() || !body.unit?.trim()) {
      throw new BadRequestException('sku, bilingual item names, category and unit are required.');
    }
    const reorderLevel = body.reorderLevel ?? 10;
    if (!Number.isInteger(reorderLevel) || reorderLevel < 0) {
      throw new BadRequestException('reorderLevel must be a non-negative integer.');
    }
    const organization = await this.tenantOrganization(req);
    const item = await this.prisma.$transaction(async (tx) => {
      const created = await tx.inventoryItem.create({
        data: {
          organizationId: organization.id,
          sku: body.sku.trim().toUpperCase(),
          nameEn: body.nameEn.trim(),
          nameAr: body.nameAr.trim(),
          category: body.category.trim(),
          unit: body.unit.trim(),
          reorderLevel,
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user.sub, action: 'CREATE_INVENTORY_ITEM',
          module: 'inventory', entityType: 'InventoryItem', entityId: created.id,
          correlationId: req.correlationId,
          afterJson: { sku: created.sku, nameEn: created.nameEn, nameAr: created.nameAr },
        },
      });
      return created;
    });
    return { success: true, data: item, correlationId: req.correlationId };
  }

  @Patch('items/:id')
  @RequirePermissions('inventory.update')
  async updateItem(
    @Param('id') id: string,
    @Body() body: { nameEn?: string; nameAr?: string; category?: string; unit?: string; reorderLevel?: number },
    @Req() req: InventoryRequest,
  ) {
    const organization = await this.tenantOrganization(req);
    if (body.reorderLevel !== undefined && (!Number.isInteger(body.reorderLevel) || body.reorderLevel < 0)) {
      throw new BadRequestException('reorderLevel must be a non-negative integer.');
    }
    const data = {
      ...(body.nameEn === undefined ? {} : { nameEn: body.nameEn.trim() }),
      ...(body.nameAr === undefined ? {} : { nameAr: body.nameAr.trim() }),
      ...(body.category === undefined ? {} : { category: body.category.trim() }),
      ...(body.unit === undefined ? {} : { unit: body.unit.trim() }),
      ...(body.reorderLevel === undefined ? {} : { reorderLevel: body.reorderLevel }),
    };
    if (Object.keys(data).length === 0) throw new BadRequestException('At least one item field must be provided.');
    const updated = await this.prisma.$transaction(async (tx) => {
      const result = await tx.inventoryItem.updateMany({
        where: { id, organizationId: organization.id },
        data,
      });
      if (result.count !== 1) throw new NotFoundException('Inventory item not found in the active tenant.');
      const item = await tx.inventoryItem.findUniqueOrThrow({ where: { id } });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user.sub, action: 'UPDATE_INVENTORY_ITEM',
          module: 'inventory', entityType: 'InventoryItem', entityId: id,
          correlationId: req.correlationId, afterJson: data,
        },
      });
      return item;
    });
    return { success: true, data: updated, correlationId: req.correlationId };
  }

  @Get('warehouses')
  @RequirePermissions('inventory.view')
  async warehouses(@Req() req: InventoryRequest) {
    const data = await this.prisma.warehouse.findMany({
      where: { branchId: { in: this.permittedBranchIds(req) } },
      include: { branch: true },
      orderBy: [{ branch: { code: 'asc' } }, { code: 'asc' }],
    });
    return { success: true, data, correlationId: req.correlationId };
  }

  @Post('warehouses')
  @RequirePermissions('inventory.create')
  async createWarehouse(@Body() body: { branchId: string; code: string; name: string }, @Req() req: InventoryRequest) {
    if (!body.branchId || !body.code?.trim() || !body.name?.trim()) {
      throw new BadRequestException('branchId, code and name are required.');
    }
    if (!this.permittedBranchIds(req).includes(body.branchId)) {
      throw new ForbiddenException('Warehouse branch is outside the permitted scope.');
    }
    const branch = await this.prisma.branch.findFirst({
      where: { id: body.branchId, organization: { tenantId: req.user.tenantId } },
      select: { id: true },
    });
    if (!branch) throw new NotFoundException('Branch not found in the active tenant.');
    const warehouse = await this.prisma.$transaction(async (tx) => {
      const created = await tx.warehouse.create({
        data: { branchId: branch.id, code: body.code.trim(), name: body.name.trim() },
      });
      await tx.auditLog.create({
        data: { actorUserId: req.user.sub, branchId: branch.id, action: 'CREATE_WAREHOUSE', module: 'inventory', entityType: 'Warehouse', entityId: created.id, correlationId: req.correlationId },
      });
      return created;
    });
    return { success: true, data: warehouse, correlationId: req.correlationId };
  }

  @Get('movements')
  @RequirePermissions('inventory.view')
  async movements(@Query() query: Record<string, unknown>, @Req() req: InventoryRequest) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 25));
    const where = {
      warehouse: { branchId: { in: this.permittedBranchIds(req) } },
      ...(typeof query.warehouseId === 'string' ? { warehouseId: query.warehouseId } : {}),
      ...(typeof query.itemId === 'string' ? { itemId: query.itemId } : {}),
      ...(typeof query.kind === 'string' ? { kind: query.kind } : {}),
    };
    const [data, totalItems] = await Promise.all([
      this.prisma.stockMovement.findMany({
        where, include: { item: true, warehouse: true },
        orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize,
      }),
      this.prisma.stockMovement.count({ where }),
    ]);
    return {
      success: true, data,
      meta: { page, pageSize, totalItems, totalPages: Math.ceil(totalItems / pageSize) },
      correlationId: req.correlationId,
    };
  }

  @Get('summary')
  @RequirePermissions('inventory.view')
  async summary(@Req() req: InventoryRequest) {
    const balances = await this.prisma.warehouseInventoryBalance.findMany({
      where: { warehouse: { branchId: { in: this.permittedBranchIds(req) } } },
      include: { item: true, warehouse: true },
    });
    const lowStock = balances.filter((balance) => balance.quantity <= balance.item.reorderLevel);
    const totalValue = balances.reduce((sum, balance) => sum + balance.quantity * Number(balance.averageUnitCost), 0);
    return {
      success: true,
      data: {
        warehouseCount: new Set(balances.map((balance) => balance.warehouseId)).size,
        itemBalanceCount: balances.length,
        totalQuantity: balances.reduce((sum, balance) => sum + balance.quantity, 0),
        totalValue: Math.round((totalValue + Number.EPSILON) * 100) / 100,
        lowStockCount: lowStock.length,
        lowStock: lowStock.map((balance) => ({
          warehouseId: balance.warehouseId, warehouseCode: balance.warehouse.code,
          itemId: balance.itemId, sku: balance.item.sku,
          nameEn: balance.item.nameEn, nameAr: balance.item.nameAr,
          quantity: balance.quantity, reorderLevel: balance.item.reorderLevel,
        })),
      },
      correlationId: req.correlationId,
    };
  }

  @Post('movements')
  @RequirePermissions('inventory.create')
  async createMovement(
    @Body() body: { warehouseId: string; itemId: string; kind: MovementKind; quantity: number; unitCost?: number; reference?: string; idempotencyKey?: string },
    @Req() req: InventoryRequest,
  ) {
    if (!['receipt', 'issue', 'adjustment_in', 'adjustment_out'].includes(body.kind)) {
      throw new BadRequestException('Unsupported movement kind.');
    }
    if (!Number.isInteger(body.quantity) || body.quantity <= 0) {
      throw new BadRequestException('quantity must be a positive integer.');
    }
    if (body.kind === 'receipt' && body.unitCost === undefined) {
      throw new BadRequestException('unitCost is required for receipts.');
    }
    if (body.unitCost !== undefined && (!Number.isFinite(Number(body.unitCost)) || Number(body.unitCost) < 0)) {
      throw new BadRequestException('unitCost must be a valid non-negative amount.');
    }
    const idempotencyKey = this.validateKey(body.idempotencyKey);
    const reference = (body.reference ?? '').trim().slice(0, 120);
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: body.warehouseId, branchId: { in: this.permittedBranchIds(req) } },
      select: { id: true, branchId: true },
    });
    if (!warehouse) throw new NotFoundException('Warehouse not found in the permitted branches.');
    const organization = await this.tenantOrganization(req);
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: body.itemId, organizationId: organization.id }, select: { id: true } });
    if (!item) throw new NotFoundException('Inventory item not found.');

    if (idempotencyKey) {
      const existing = await this.prisma.stockMovement.findUnique({ where: { idempotencyKey } });
      if (existing) {
        const same = existing.warehouseId === body.warehouseId && existing.itemId === body.itemId &&
          existing.kind === body.kind && existing.quantity === body.quantity && existing.reference === reference &&
          (body.unitCost === undefined || Number(existing.unitCost ?? 0) === Number(body.unitCost));
        if (!same) throw new ConflictException('idempotencyKey was already used for a different movement.');
        return { success: true, data: existing, replayed: true, correlationId: req.correlationId };
      }
    }

    try {
      const movement = await this.prisma.$transaction(async (tx) => {
        const ref = await tx.warehouseInventoryBalance.upsert({
          where: { warehouseId_itemId: { warehouseId: warehouse.id, itemId: item.id } },
          create: { warehouseId: warehouse.id, itemId: item.id, quantity: 0, averageUnitCost: 0 },
          update: {},
          select: { id: true },
        });
        const current = await tx.warehouseInventoryBalance.findUniqueOrThrow({ where: { id: ref.id } });
        const next = calculateInventoryBalance(
          { quantity: current.quantity, averageUnitCost: Number(current.averageUnitCost) },
          { kind: body.kind, quantity: body.quantity, ...(body.unitCost === undefined ? {} : { unitCost: Number(body.unitCost) }) },
        );
        const changed = await tx.warehouseInventoryBalance.updateMany({
          where: { id: current.id, quantity: current.quantity, updatedAt: current.updatedAt },
          data: { quantity: next.quantity, averageUnitCost: next.averageUnitCost },
        });
        if (changed.count !== 1) throw new ConflictException('Stock balance changed concurrently. Retry the movement.');
        const created = await tx.stockMovement.create({
          data: {
            warehouseId: warehouse.id, itemId: item.id, kind: body.kind,
            quantity: body.quantity, unitCost: body.unitCost ?? Number(current.averageUnitCost), reference, ...(idempotencyKey ? { idempotencyKey } : {}),
          },
          include: { item: true, warehouse: true },
        });
        await tx.auditLog.create({
          data: {
            actorUserId: req.user.sub, branchId: warehouse.branchId,
            action: 'POST_STOCK_MOVEMENT', module: 'inventory',
            entityType: 'StockMovement', entityId: created.id,
            correlationId: req.correlationId,
            afterJson: { kind: body.kind, quantity: body.quantity, warehouseId: warehouse.id, itemId: item.id },
          },
        });
        return created;
      });
      return { success: true, data: movement, correlationId: req.correlationId };
    } catch (error) {
      if (idempotencyKey && typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const existing = await this.prisma.stockMovement.findUnique({ where: { idempotencyKey } });
        if (existing && existing.warehouseId === body.warehouseId && existing.itemId === body.itemId &&
            existing.kind === body.kind && existing.quantity === body.quantity && existing.reference === reference &&
            (body.unitCost === undefined || Number(existing.unitCost ?? 0) === Number(body.unitCost))) {
          return { success: true, data: existing, replayed: true, correlationId: req.correlationId };
        }
      }
      throw error;
    }
  }


  @Get('valuation')
  @RequirePermissions('inventory.view')
  async valuation(@Req() req: InventoryRequest) {
    const organization = await this.tenantOrganization(req);
    const balances = await this.prisma.warehouseInventoryBalance.findMany({
      where: {
        warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } },
        item: { organizationId: organization.id },
      },
      include: { item: true, warehouse: { include: { branch: true } } },
      orderBy: [{ warehouse: { code: 'asc' } }, { item: { sku: 'asc' } }],
    });
    const valuation = calculateInventoryValuation(balances.map((balance) => ({
      warehouseId: balance.warehouseId,
      warehouseCode: balance.warehouse.code,
      branchId: balance.warehouse.branchId,
      branchCode: balance.warehouse.branch.code,
      itemId: balance.itemId,
      sku: balance.item.sku,
      itemNameEn: balance.item.nameEn,
      quantity: balance.quantity,
      averageUnitCost: Number(balance.averageUnitCost),
    })));
    return { success: true, data: valuation, correlationId: req.correlationId };
  }

  @Get('replenishment/proposals')
  @RequirePermissions('inventory.view')
  async replenishmentProposals(@Req() req: InventoryRequest) {
    const organization = await this.tenantOrganization(req);
    const balances = await this.prisma.warehouseInventoryBalance.findMany({
      where: {
        warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } },
        item: { organizationId: organization.id },
      },
      include: { item: true, warehouse: { include: { branch: true } } },
      orderBy: [{ warehouse: { code: 'asc' } }, { item: { sku: 'asc' } }],
    });
    const proposals = balances
      .map((balance) => {
        const proposal = calculateReplenishmentProposal(balance.quantity, balance.item.reorderLevel);
        return proposal ? {
          warehouseId: balance.warehouseId,
          warehouseCode: balance.warehouse.code,
          branchId: balance.warehouse.branchId,
          branchCode: balance.warehouse.branch.code,
          itemId: balance.itemId,
          sku: balance.item.sku,
          itemNameEn: balance.item.nameEn,
          ...proposal,
        } : null;
      })
      .filter((proposal) => proposal !== null);
    return { success: true, data: proposals, meta: { totalItems: proposals.length }, correlationId: req.correlationId };
  }

  @Post('transfers')
  @RequirePermissions('inventory.create')
  async transfer(
    @Body() body: { sourceWarehouseId: string; destinationWarehouseId: string; itemId: string; quantity: number; reference?: string; idempotencyKey?: string },
    @Req() req: InventoryRequest,
  ) {
    if (!body.sourceWarehouseId || !body.destinationWarehouseId || body.sourceWarehouseId === body.destinationWarehouseId) {
      throw new BadRequestException('Distinct source and destination warehouses are required.');
    }
    if (!Number.isInteger(body.quantity) || body.quantity <= 0) {
      throw new BadRequestException('quantity must be a positive integer.');
    }
    const idempotencyKey = this.validateKey(body.idempotencyKey);
    const reference = (body.reference ?? '').trim().slice(0, 120);
    const warehouses = await this.prisma.warehouse.findMany({
      where: { id: { in: [body.sourceWarehouseId, body.destinationWarehouseId] }, branchId: { in: this.permittedBranchIds(req) } },
      select: { id: true, branchId: true },
    });
    if (warehouses.length !== 2) throw new NotFoundException('Both warehouses must be in the permitted branches.');
    const sourceWarehouse = warehouses.find((w) => w.id === body.sourceWarehouseId)!;
    const destinationWarehouse = warehouses.find((w) => w.id === body.destinationWarehouseId)!;
    const organization = await this.tenantOrganization(req);
    const item = await this.prisma.inventoryItem.findFirst({ where: { id: body.itemId, organizationId: organization.id }, select: { id: true } });
    if (!item) throw new NotFoundException('Inventory item not found.');
    const keyOut = idempotencyKey ? idempotencyKey + ':out' : undefined;
    const keyIn = idempotencyKey ? idempotencyKey + ':in' : undefined;
    if (keyOut) {
      const prior = await this.prisma.stockMovement.findMany({ where: { idempotencyKey: { in: [keyOut, keyIn!] } } });
      if (prior.length === 2) {
        const out = prior.find((m) => m.kind === 'transfer_out');
        const into = prior.find((m) => m.kind === 'transfer_in');
        if (out?.warehouseId === sourceWarehouse.id && into?.warehouseId === destinationWarehouse.id &&
            out.itemId === item.id && into.itemId === item.id && out.quantity === body.quantity && into.quantity === body.quantity) {
          return { success: true, data: { outgoing: out, incoming: into }, replayed: true, correlationId: req.correlationId };
        }
        throw new ConflictException('idempotencyKey was already used for a different transfer.');
      }
      if (prior.length) throw new ConflictException('An incomplete transfer idempotency record exists.');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      const sourceRef = await tx.warehouseInventoryBalance.upsert({
        where: { warehouseId_itemId: { warehouseId: sourceWarehouse.id, itemId: item.id } },
        create: { warehouseId: sourceWarehouse.id, itemId: item.id, quantity: 0, averageUnitCost: 0 },
        update: {}, select: { id: true },
      });
      const destinationRef = await tx.warehouseInventoryBalance.upsert({
        where: { warehouseId_itemId: { warehouseId: destinationWarehouse.id, itemId: item.id } },
        create: { warehouseId: destinationWarehouse.id, itemId: item.id, quantity: 0, averageUnitCost: 0 },
        update: {}, select: { id: true },
      });
      const [source, destination] = await Promise.all([
        tx.warehouseInventoryBalance.findUniqueOrThrow({ where: { id: sourceRef.id } }),
        tx.warehouseInventoryBalance.findUniqueOrThrow({ where: { id: destinationRef.id } }),
      ]);
      const sourceNext = calculateInventoryBalance(
        { quantity: source.quantity, averageUnitCost: Number(source.averageUnitCost) },
        { kind: 'transfer_out', quantity: body.quantity },
      );
      const destinationNext = calculateInventoryBalance(
        { quantity: destination.quantity, averageUnitCost: Number(destination.averageUnitCost) },
        { kind: 'transfer_in', quantity: body.quantity, unitCost: Number(source.averageUnitCost) },
      );
      const changes = [
        { current: source, next: sourceNext },
        { current: destination, next: destinationNext },
      ].sort((a, b) => a.current.id.localeCompare(b.current.id));
      for (const change of changes) {
        const updated = await tx.warehouseInventoryBalance.updateMany({
          where: { id: change.current.id, quantity: change.current.quantity, updatedAt: change.current.updatedAt },
          data: { quantity: change.next.quantity, averageUnitCost: change.next.averageUnitCost },
        });
        if (updated.count !== 1) throw new ConflictException('A warehouse balance changed concurrently. Retry the transfer.');
      }
      const transferReference = reference || 'TRF-' + Date.now();
      const [outgoing, incoming] = await Promise.all([
        tx.stockMovement.create({
          data: { warehouseId: sourceWarehouse.id, itemId: item.id, kind: 'transfer_out', quantity: body.quantity, unitCost: Number(source.averageUnitCost), reference: transferReference, ...(keyOut ? { idempotencyKey: keyOut } : {}) },
          include: { item: true, warehouse: true },
        }),
        tx.stockMovement.create({
          data: { warehouseId: destinationWarehouse.id, itemId: item.id, kind: 'transfer_in', quantity: body.quantity, unitCost: Number(source.averageUnitCost), reference: transferReference, ...(keyIn ? { idempotencyKey: keyIn } : {}) },
          include: { item: true, warehouse: true },
        }),
      ]);
      await tx.auditLog.create({
        data: {
          actorUserId: req.user.sub, branchId: sourceWarehouse.branchId,
          action: 'TRANSFER_STOCK', module: 'inventory', entityType: 'StockMovement',
          entityId: outgoing.id, correlationId: req.correlationId,
          afterJson: { sourceWarehouseId: sourceWarehouse.id, destinationWarehouseId: destinationWarehouse.id, itemId: item.id, quantity: body.quantity, incomingMovementId: incoming.id },
        },
      });
      return { outgoing, incoming };
    });
    return { success: true, data: result, correlationId: req.correlationId };
  }
}
