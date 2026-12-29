import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PrismaService } from '../infrastructure/database/prisma.service';
import { BranchScopeGuard, JwtAuthGuard, PermissionsGuard, type VerifiedRequestUser } from '../common/guards/auth.guards';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { calculateStocktakeVariance } from './inventory-stocktake-invariants';

type StocktakeRequest = Request & { user: VerifiedRequestUser; activeBranchId?: string; correlationId?: string };
type CountLineInput = { itemId: string; countedQuantity: number };

@ApiTags('Inventory Stocktakes')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@Controller('operations/inventory/stocktakes')
export class InventoryStocktakeController {
  constructor(private readonly prisma: PrismaService) {}

  private permittedBranchIds(req: StocktakeRequest): string[] {
    if (req.activeBranchId) return req.user.branchIds.includes(req.activeBranchId) ? [req.activeBranchId] : [];
    return [...req.user.branchIds];
  }

  @Get()
  @RequirePermissions('inventory.view')
  async list(@Req() req: StocktakeRequest) {
    const data = await this.prisma.stocktakeSession.findMany({
      where: { warehouse: { branchId: { in: this.permittedBranchIds(req) } } },
      include: { warehouse: true, lines: { include: { item: true } } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data, correlationId: req.correlationId };
  }

  @Post()
  @RequirePermissions('inventory.create')
  async create(@Body() body: { warehouseId: string; reference?: string; lines: CountLineInput[] }, @Req() req: StocktakeRequest) {
    if (!body.warehouseId || !Array.isArray(body.lines) || body.lines.length === 0) {
      throw new BadRequestException('warehouseId and at least one count line are required.');
    }
    const seen = new Set<string>();
    for (const line of body.lines) {
      if (!line.itemId || !Number.isInteger(line.countedQuantity) || line.countedQuantity < 0 || seen.has(line.itemId)) {
        throw new BadRequestException('Each item must appear once with a non-negative integer countedQuantity.');
      }
      seen.add(line.itemId);
    }
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: body.warehouseId, branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } },
      select: { id: true, branchId: true },
    });
    if (!warehouse) throw new NotFoundException('Warehouse not found in the permitted tenant branches.');
    const organization = await this.prisma.organization.findFirst({ where: { tenantId: req.user.tenantId }, select: { id: true } });
    if (!organization) throw new NotFoundException('Organization not found in the active tenant.');
    const items = await this.prisma.inventoryItem.findMany({
      where: { id: { in: [...seen] }, organizationId: organization.id }, select: { id: true },
    });
    if (items.length !== seen.size) throw new NotFoundException('One or more inventory items were not found in the active tenant.');
    const balances = await this.prisma.warehouseInventoryBalance.findMany({
      where: { warehouseId: warehouse.id, itemId: { in: [...seen] } }, select: { itemId: true, quantity: true },
    });
    const quantityByItem = new Map(balances.map((balance) => [balance.itemId, balance.quantity]));
    const reference = (body.reference ?? '').trim().slice(0, 120);
    const session = await this.prisma.$transaction(async (tx) => {
      const created = await tx.stocktakeSession.create({
        data: {
          warehouseId: warehouse.id, reference, createdByUserId: req.user.sub,
          lines: { create: body.lines.map((line) => {
            const systemQuantity = quantityByItem.get(line.itemId) ?? 0;
            return { itemId: line.itemId, systemQuantity, countedQuantity: line.countedQuantity, variance: line.countedQuantity - systemQuantity };
          }) },
        },
        include: { warehouse: true, lines: { include: { item: true } } },
      });
      await tx.auditLog.create({ data: {
        actorUserId: req.user.sub, branchId: warehouse.branchId, action: 'CREATE_STOCKTAKE',
        module: 'inventory', entityType: 'StocktakeSession', entityId: created.id,
        correlationId: req.correlationId, afterJson: { reference, lineCount: body.lines.length },
      } });
      return created;
    });
    return { success: true, data: session, correlationId: req.correlationId };
  }

  @Post(':id/submit')
  @RequirePermissions('inventory.create')
  async submit(@Param('id') id: string, @Req() req: StocktakeRequest) {
    const session = await this.prisma.stocktakeSession.findFirst({
      where: { id, warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } } },
      include: { lines: true, warehouse: true },
    });
    if (!session) throw new NotFoundException('Stocktake not found in the permitted branches.');
    if (session.status !== 'draft' || session.lines.length === 0) throw new ConflictException('Only non-empty draft stocktakes can be submitted.');
    const changed = await this.prisma.stocktakeSession.updateMany({ where: { id, status: 'draft' }, data: { status: 'submitted', submittedAt: new Date() } });
    if (changed.count !== 1) throw new ConflictException('Stocktake status changed concurrently.');
    await this.prisma.auditLog.create({ data: {
      actorUserId: req.user.sub, branchId: session.warehouse.branchId, action: 'SUBMIT_STOCKTAKE',
      module: 'inventory', entityType: 'StocktakeSession', entityId: id, correlationId: req.correlationId,
    } });
    return { success: true, data: { id, status: 'submitted' }, correlationId: req.correlationId };
  }

  @Post(':id/approve')
  @RequirePermissions('inventory.approve')
  async approve(@Param('id') id: string, @Req() req: StocktakeRequest) {
    const result = await this.prisma.$transaction(async (tx) => {
      const session = await tx.stocktakeSession.findFirst({
        where: { id, status: 'submitted', warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } } },
        include: { lines: { include: { item: true } }, warehouse: true },
      });
      if (!session) {
        const visible = await tx.stocktakeSession.findFirst({ where: { id, warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } } }, select: { id: true } });
        if (!visible) throw new NotFoundException('Stocktake not found in the permitted branches.');
        throw new ConflictException('Only submitted stocktakes can be approved.');
      }
      const locked = await tx.stocktakeSession.updateMany({ where: { id, status: 'submitted' }, data: { status: 'approved', approvedByUserId: req.user.sub, approvedAt: new Date() } });
      if (locked.count !== 1) throw new ConflictException('Stocktake status changed concurrently.');
      const movements = [];
      for (const line of session.lines) {
        const balanceRef = await tx.warehouseInventoryBalance.upsert({
          where: { warehouseId_itemId: { warehouseId: session.warehouseId, itemId: line.itemId } },
          create: { warehouseId: session.warehouseId, itemId: line.itemId, quantity: 0, averageUnitCost: 0 },
          update: {}, select: { id: true },
        });
        const current = await tx.warehouseInventoryBalance.findUniqueOrThrow({ where: { id: balanceRef.id } });
        if (current.quantity !== line.systemQuantity) {
          throw new ConflictException('Stock changed after the count snapshot. Recount this item before approval.');
        }
        const variance = calculateStocktakeVariance(line.systemQuantity, line.countedQuantity);
        if (variance.variance === 0) continue;
        const updated = await tx.warehouseInventoryBalance.updateMany({
          where: { id: current.id, quantity: current.quantity, updatedAt: current.updatedAt },
          data: { quantity: line.countedQuantity },
        });
        if (updated.count !== 1) throw new ConflictException('Stock balance changed concurrently. Retry stocktake approval.');
        const movement = await tx.stockMovement.create({
          data: {
            warehouseId: session.warehouseId, itemId: line.itemId,
            kind: variance.movementKind!, quantity: variance.movementQuantity,
            unitCost: current.averageUnitCost, reference: 'STK-' + session.id,
          },
        });
        movements.push(movement);
      }
      await tx.auditLog.create({ data: {
        actorUserId: req.user.sub, branchId: session.warehouse.branchId, action: 'APPROVE_STOCKTAKE',
        module: 'inventory', entityType: 'StocktakeSession', entityId: session.id,
        correlationId: req.correlationId,
        afterJson: { movementCount: movements.length, varianceLineCount: session.lines.filter((line) => line.variance !== 0).length },
      } });
      return { sessionId: session.id, status: 'approved', movements };
    });
    return { success: true, data: result, correlationId: req.correlationId };
  }
}
