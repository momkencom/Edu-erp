import { randomUUID } from 'node:crypto';
import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, NotFoundException, Param, Post, Req, UseGuards } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import type { Request } from 'express';
import { PrismaService } from '../infrastructure/database/prisma.service';
import { BranchScopeGuard, JwtAuthGuard, PermissionsGuard, type VerifiedRequestUser } from '../common/guards/auth.guards';
import { RequirePermissions } from '../common/decorators/permissions.decorator';
import { calculateInventoryBalance } from './inventory-invariants';
import { allocateSupplierReturn } from './supplier-return-invariants';

type ProcurementRequest = Request & { user: VerifiedRequestUser; activeBranchId?: string; correlationId?: string };

@ApiTags('Procurement & Receiving')
@ApiBearerAuth()
@UseGuards(JwtAuthGuard, PermissionsGuard, BranchScopeGuard)
@Controller('operations/procurement')
export class ProcurementController {
  constructor(private readonly prisma: PrismaService) {}

  private permittedBranchIds(req: ProcurementRequest): string[] {
    if (req.activeBranchId) return req.user.branchIds.includes(req.activeBranchId) ? [req.activeBranchId] : [];
    return [...req.user.branchIds];
  }

  private async tenantOrganization(req: ProcurementRequest) {
    const organization = await this.prisma.organization.findFirst({
      where: { tenantId: req.user.tenantId },
      select: { id: true },
    });
    if (!organization) throw new NotFoundException('Organization not found in the active tenant.');
    return organization;
  }

  private validateIdempotencyKey(key?: string): string | undefined {
    if (key === undefined || key === '') return undefined;
    if (typeof key !== 'string' || key.trim() !== key || key.length > 100) {
      throw new BadRequestException('idempotencyKey must be a non-empty string up to 100 characters.');
    }
    return key;
  }

  @Get('suppliers')
  @RequirePermissions('procurement.view')
  async suppliers(@Req() req: ProcurementRequest) {
    const organization = await this.tenantOrganization(req);
    const data = await this.prisma.supplier.findMany({
      where: { organizationId: organization.id },
      orderBy: { code: 'asc' },
    });
    return { success: true, data, correlationId: req.correlationId };
  }

  @Post('suppliers')
  @RequirePermissions('procurement.create')
  async createSupplier(
    @Body() body: { code: string; nameEn: string; nameAr: string; email?: string; phone?: string },
    @Req() req: ProcurementRequest,
  ) {
    if (typeof body.code !== 'string' || !body.code.trim() ||
        typeof body.nameEn !== 'string' || !body.nameEn.trim() ||
        typeof body.nameAr !== 'string' || !body.nameAr.trim()) {
      throw new BadRequestException('Supplier code and bilingual names are required.');
    }
    const organization = await this.tenantOrganization(req);
    const supplier = await this.prisma.$transaction(async (tx) => {
      const created = await tx.supplier.create({
        data: {
          organizationId: organization.id,
          code: body.code.trim().toUpperCase(),
          nameEn: body.nameEn.trim(),
          nameAr: body.nameAr.trim(),
          email: body.email?.trim() ?? '',
          phone: body.phone?.trim() ?? '',
        },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user.sub, action: 'CREATE_SUPPLIER',
          module: 'procurement', entityType: 'Supplier', entityId: created.id,
          correlationId: req.correlationId,
        },
      });
      return created;
    });
    return { success: true, data: supplier, correlationId: req.correlationId };
  }

  @Post('orders')
  @RequirePermissions('procurement.create')
  async createOrder(
    @Body() body: {
      branchId: string;
      supplierId: string;
      category: string;
      lines: Array<{ itemId: string; quantity: number; unitCost: number }>;
    },
    @Req() req: ProcurementRequest,
  ) {
    if (!Array.isArray(body.lines) || body.lines.length === 0) {
      throw new BadRequestException('A purchase order requires at least one item line.');
    }
    if (body.lines.some((line) =>
      !line.itemId || !Number.isInteger(line.quantity) || line.quantity <= 0 ||
      !Number.isFinite(Number(line.unitCost)) || Number(line.unitCost) < 0
    )) {
      throw new BadRequestException('Each purchase line requires an item, positive integer quantity and non-negative unit cost.');
    }
    const itemIds = body.lines.map((line) => line.itemId);
    if (new Set(itemIds).size !== itemIds.length) {
      throw new BadRequestException('An item may appear only once in a purchase order.');
    }
    const permittedBranchIds = this.permittedBranchIds(req);
    if (!permittedBranchIds.includes(body.branchId)) {
      throw new ForbiddenException('Purchase order branch is outside the permitted scope.');
    }
    const organization = await this.tenantOrganization(req);
    const [branch, supplier, items] = await Promise.all([
      this.prisma.branch.findFirst({
        where: { id: body.branchId, organization: { tenantId: req.user.tenantId } },
        select: { id: true },
      }),
      this.prisma.supplier.findFirst({
        where: { id: body.supplierId, organizationId: organization.id },
        select: { id: true },
      }),
      this.prisma.inventoryItem.findMany({
        where: { id: { in: itemIds }, organizationId: organization.id },
        select: { id: true },
      }),
    ]);
    if (!branch) throw new NotFoundException('Branch not found in the active tenant.');
    if (!supplier) throw new NotFoundException('Supplier not found in the active tenant.');
    if (items.length !== itemIds.length) throw new NotFoundException('One or more inventory items were not found in the active tenant.');
    const totalAmount = Math.round(body.lines.reduce((sum, line) => sum + line.quantity * Number(line.unitCost), 0) * 100) / 100;
    const order = await this.prisma.$transaction(async (tx) => {
      const created = await tx.purchaseOrder.create({
        data: {
          poNo: 'PO-' + Date.now() + '-' + randomUUID().slice(0, 8).toUpperCase(),
          branchId: branch.id,
          supplierId: supplier.id,
          category: (body.category || 'general').trim(),
          totalAmount,
          status: 'draft',
          lines: {
            create: body.lines.map((line) => ({
              itemId: line.itemId,
              quantity: line.quantity,
              unitCost: Number(line.unitCost),
            })),
          },
        },
        include: { supplier: true, lines: { include: { item: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user.sub, branchId: branch.id,
          action: 'CREATE_PURCHASE_ORDER', module: 'procurement',
          entityType: 'PurchaseOrder', entityId: created.id,
          correlationId: req.correlationId,
          afterJson: { poNo: created.poNo, totalAmount, lineCount: created.lines.length },
        },
      });
      return created;
    });
    return { success: true, data: order, correlationId: req.correlationId };
  }

  @Post('orders/:id/approve')
  @RequirePermissions('procurement.approve')
  async approveOrder(@Param('id') id: string, @Req() req: ProcurementRequest) {
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, branchId: { in: this.permittedBranchIds(req) } },
      select: { id: true, branchId: true, status: true },
    });
    if (!order) throw new NotFoundException('Purchase order not found.');
    if (order.status !== 'draft') throw new ConflictException('Only draft purchase orders can be approved.');
    const approved = await this.prisma.$transaction(async (tx) => {
      const changed = await tx.purchaseOrder.updateMany({
        where: { id: order.id, status: 'draft' },
        data: { status: 'approved' },
      });
      if (changed.count !== 1) throw new ConflictException('Purchase order status changed concurrently.');
      const updated = await tx.purchaseOrder.findUniqueOrThrow({
        where: { id: order.id },
        include: { supplier: true, lines: { include: { item: true } } },
      });
      await tx.auditLog.create({
        data: {
          actorUserId: req.user.sub, branchId: order.branchId,
          action: 'APPROVE_PURCHASE_ORDER', module: 'procurement',
          entityType: 'PurchaseOrder', entityId: order.id,
          correlationId: req.correlationId,
        },
      });
      return updated;
    });
    return { success: true, data: approved, correlationId: req.correlationId };
  }

  @Post('orders/:id/receipts')
  @RequirePermissions('inventory.create')
  async receiveOrder(
    @Param('id') id: string,
    @Body() body: {
      warehouseId: string;
      notes?: string;
      idempotencyKey?: string;
      lines: Array<{ orderLineId: string; quantity: number }>;
    },
    @Req() req: ProcurementRequest,
  ) {
    if (!body.warehouseId || !Array.isArray(body.lines) || body.lines.length === 0) {
      throw new BadRequestException('warehouseId and at least one receipt line are required.');
    }
    if (body.lines.some((line) => !line.orderLineId || !Number.isInteger(line.quantity) || line.quantity <= 0)) {
      throw new BadRequestException('Each receipt line requires an orderLineId and positive integer quantity.');
    }
    const lineIds = body.lines.map((line) => line.orderLineId);
    if (new Set(lineIds).size !== lineIds.length) {
      throw new BadRequestException('A purchase order line may appear only once in a receipt.');
    }
    const idempotencyKey = this.validateIdempotencyKey(body.idempotencyKey);
    const order = await this.prisma.purchaseOrder.findFirst({
      where: { id, branchId: { in: this.permittedBranchIds(req) } },
      include: { lines: { include: { item: true } } },
    });
    if (!order) throw new NotFoundException('Purchase order not found in the permitted branches.');
    if (order.status !== 'approved' && order.status !== 'partially_received') {
      throw new ConflictException('Only approved or partially received purchase orders can be received.');
    }
    const warehouse = await this.prisma.warehouse.findFirst({
      where: { id: body.warehouseId, branchId: order.branchId },
      select: { id: true, branchId: true },
    });
    if (!warehouse) throw new NotFoundException('Receiving warehouse must belong to the purchase order branch.');
    const lineById = new Map(order.lines.map((line) => [line.id, line]));
    for (const requested of body.lines) {
      const orderLine = lineById.get(requested.orderLineId);
      if (!orderLine) throw new BadRequestException('Receipt contains a line outside this purchase order.');
      if (orderLine.receivedQuantity + requested.quantity > orderLine.quantity) {
        throw new ConflictException('Receipt quantity exceeds the outstanding purchase order quantity.');
      }
    }

    const replay = idempotencyKey
      ? await this.prisma.purchaseReceipt.findUnique({
          where: { idempotencyKey },
          include: { lines: true, warehouse: true },
        })
      : null;
    if (replay) {
      const sameLines = replay.lines.length === body.lines.length && body.lines.every((line) =>
        replay.lines.some((saved) => saved.orderLineId === line.orderLineId && saved.quantity === line.quantity)
      );
      if (replay.orderId !== order.id || replay.warehouseId !== warehouse.id || !sameLines) {
        throw new ConflictException('idempotencyKey was already used for a different receipt.');
      }
      return { success: true, data: replay, replayed: true, correlationId: req.correlationId };
    }

    try {
      const receipt = await this.prisma.$transaction(async (tx) => {
        const createdReceipt = await tx.purchaseReceipt.create({
          data: {
            orderId: order.id,
            warehouseId: warehouse.id,
            notes: body.notes?.trim() ?? '',
            ...(idempotencyKey ? { idempotencyKey } : {}),
          },
        });
        const receivedByLine = new Map<string, number>();
        for (const requested of body.lines) {
          const orderLine = lineById.get(requested.orderLineId)!;
          const newReceived = orderLine.receivedQuantity + requested.quantity;
          const lineUpdate = await tx.purchaseOrderLine.updateMany({
            where: {
              id: orderLine.id,
              receivedQuantity: orderLine.receivedQuantity,
              quantity: { gte: newReceived },
            },
            data: { receivedQuantity: { increment: requested.quantity } },
          });
          if (lineUpdate.count !== 1) {
            throw new ConflictException('Purchase order line changed concurrently or would be over-received.');
          }

          const balanceRef = await tx.warehouseInventoryBalance.upsert({
            where: { warehouseId_itemId: { warehouseId: warehouse.id, itemId: orderLine.itemId } },
            create: { warehouseId: warehouse.id, itemId: orderLine.itemId, quantity: 0, averageUnitCost: 0 },
            update: {},
            select: { id: true },
          });
          const current = await tx.warehouseInventoryBalance.findUniqueOrThrow({ where: { id: balanceRef.id } });
          const next = calculateInventoryBalance(
            { quantity: current.quantity, averageUnitCost: Number(current.averageUnitCost) },
            { kind: 'receipt', quantity: requested.quantity, unitCost: Number(orderLine.unitCost) },
          );
          const balanceUpdate = await tx.warehouseInventoryBalance.updateMany({
            where: { id: current.id, quantity: current.quantity, updatedAt: current.updatedAt },
            data: { quantity: next.quantity, averageUnitCost: next.averageUnitCost },
          });
          if (balanceUpdate.count !== 1) {
            throw new ConflictException('Warehouse balance changed concurrently. Retry the receipt.');
          }

          const receiptLine = await tx.purchaseReceiptLine.create({
            data: {
              receiptId: createdReceipt.id,
              orderLineId: orderLine.id,
              quantity: requested.quantity,
              unitCost: orderLine.unitCost,
            },
          });
          await tx.stockMovement.create({
            data: {
              warehouseId: warehouse.id,
              itemId: orderLine.itemId,
              kind: 'receipt',
              quantity: requested.quantity,
              unitCost: orderLine.unitCost,
              reference: createdReceipt.id,
              idempotencyKey: createdReceipt.id + ':' + orderLine.id,
            },
          });
          receivedByLine.set(orderLine.id, requested.quantity);
          void receiptLine;
        }
        const fullyReceived = order.lines.every((line) =>
          line.receivedQuantity + (receivedByLine.get(line.id) ?? 0) >= line.quantity
        );
        const nextStatus = fullyReceived ? 'received' : 'partially_received';
        const orderUpdate = await tx.purchaseOrder.updateMany({
          where: { id: order.id, status: order.status },
          data: { status: nextStatus },
        });
        if (orderUpdate.count !== 1) throw new ConflictException('Purchase order status changed concurrently.');
        await tx.auditLog.create({
          data: {
            actorUserId: req.user.sub, branchId: order.branchId,
            action: 'RECEIVE_PURCHASE_ORDER', module: 'procurement',
            entityType: 'PurchaseReceipt', entityId: createdReceipt.id,
            correlationId: req.correlationId,
            afterJson: { orderId: order.id, warehouseId: warehouse.id, lines: body.lines },
          },
        });
        return tx.purchaseReceipt.findUniqueOrThrow({
          where: { id: createdReceipt.id },
          include: { warehouse: true, lines: { include: { orderLine: { include: { item: true } } } } },
        });
      });
      return { success: true, data: receipt, correlationId: req.correlationId };
    } catch (error) {
      if (idempotencyKey && typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const existing = await this.prisma.purchaseReceipt.findUnique({
          where: { idempotencyKey },
          include: { lines: true, warehouse: true },
        });
        if (existing && existing.orderId === order.id && existing.warehouseId === warehouse.id) {
          return { success: true, data: existing, replayed: true, correlationId: req.correlationId };
        }
      }
      throw error;
    }
  }

  @Get('returns')
  @RequirePermissions('procurement.view')
  async supplierReturns(@Req() req: ProcurementRequest) {
    const data = await this.prisma.supplierReturn.findMany({
      where: { warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } } },
      include: { receipt: { include: { order: { include: { supplier: true } } } }, warehouse: true, lines: { include: { receiptLine: { include: { orderLine: { include: { item: true } } } } } } },
      orderBy: { createdAt: 'desc' },
    });
    return { success: true, data, correlationId: req.correlationId };
  }

  @Post('returns')
  @RequirePermissions('inventory.approve')
  async createSupplierReturn(
    @Body() body: { receiptId: string; lines: Array<{ receiptLineId: string; quantity: number }>; notes?: string; idempotencyKey?: string },
    @Req() req: ProcurementRequest,
  ) {
    if (!body.receiptId || !Array.isArray(body.lines) || body.lines.length === 0) {
      throw new BadRequestException('receiptId and at least one return line are required.');
    }
    const idempotencyKey = this.validateIdempotencyKey(body.idempotencyKey);
    const seen = new Set<string>();
    for (const line of body.lines) {
      if (!line.receiptLineId || !Number.isInteger(line.quantity) || line.quantity <= 0 || seen.has(line.receiptLineId)) {
        throw new BadRequestException('Each receipt line must appear once with a positive integer return quantity.');
      }
      seen.add(line.receiptLineId);
    }
    const receipt = await this.prisma.purchaseReceipt.findFirst({
      where: {
        id: body.receiptId,
        warehouse: { branchId: { in: this.permittedBranchIds(req) }, branch: { organization: { tenantId: req.user.tenantId } } },
      },
      include: { warehouse: true, lines: { include: { orderLine: { include: { item: true } } } }, order: { include: { supplier: true } } },
    });
    if (!receipt || !receipt.warehouse) throw new NotFoundException('Purchase receipt not found in the permitted tenant branches.');
    const lineById = new Map(receipt.lines.map((line) => [line.id, line]));
    for (const requested of body.lines) {
      const source = lineById.get(requested.receiptLineId);
      if (!source) throw new BadRequestException('Return line does not belong to this receipt.');
      try {
        allocateSupplierReturn(source.quantity, source.returnedQuantity, requested.quantity);
      } catch (error) {
        throw new ConflictException(error instanceof Error ? error.message : 'Invalid supplier return quantity.');
      }
    }
    const sameLines = (saved: Array<{ receiptLineId: string; quantity: number }>) =>
      saved.length === body.lines.length && body.lines.every((line) =>
        saved.some((prior) => prior.receiptLineId === line.receiptLineId && prior.quantity === line.quantity)
      );
    if (idempotencyKey) {
      const prior = await this.prisma.supplierReturn.findUnique({
        where: { idempotencyKey }, include: { lines: true, warehouse: true },
      });
      if (prior) {
        if (prior.receiptId !== receipt.id || prior.warehouseId !== receipt.warehouseId || !sameLines(prior.lines)) {
          throw new ConflictException('idempotencyKey was already used for a different supplier return.');
        }
        return { success: true, data: prior, replayed: true, correlationId: req.correlationId };
      }
    }
    try {
      const result = await this.prisma.$transaction(async (tx) => {
        const created = await tx.supplierReturn.create({
          data: {
            receiptId: receipt.id, warehouseId: receipt.warehouseId!, notes: body.notes?.trim().slice(0, 500) ?? '',
            createdByUserId: req.user.sub, ...(idempotencyKey ? { idempotencyKey } : {}),
          },
        });
        const returnedLines = [];
        for (const requested of body.lines) {
          const source = lineById.get(requested.receiptLineId)!;
          const allocation = allocateSupplierReturn(source.quantity, source.returnedQuantity, requested.quantity);
          const lineUpdate = await tx.purchaseReceiptLine.updateMany({
            where: { id: source.id, returnedQuantity: source.returnedQuantity, quantity: { gte: allocation.returnedQuantity } },
            data: { returnedQuantity: allocation.returnedQuantity },
          });
          if (lineUpdate.count !== 1) throw new ConflictException('Receipt returnable quantity changed concurrently.');
          const balanceRef = await tx.warehouseInventoryBalance.upsert({
            where: { warehouseId_itemId: { warehouseId: receipt.warehouseId!, itemId: source.orderLine.itemId } },
            create: { warehouseId: receipt.warehouseId!, itemId: source.orderLine.itemId, quantity: 0, averageUnitCost: 0 },
            update: {}, select: { id: true },
          });
          const current = await tx.warehouseInventoryBalance.findUniqueOrThrow({ where: { id: balanceRef.id } });
          const next = calculateInventoryBalance(
            { quantity: current.quantity, averageUnitCost: Number(current.averageUnitCost) },
            { kind: 'issue', quantity: requested.quantity },
          );
          const balanceUpdate = await tx.warehouseInventoryBalance.updateMany({
            where: { id: current.id, quantity: current.quantity, updatedAt: current.updatedAt },
            data: { quantity: next.quantity, averageUnitCost: next.averageUnitCost },
          });
          if (balanceUpdate.count !== 1) throw new ConflictException('Warehouse balance changed concurrently. Retry the supplier return.');
          const returnLine = await tx.supplierReturnLine.create({
            data: { supplierReturnId: created.id, receiptLineId: source.id, quantity: requested.quantity, unitCost: source.unitCost },
          });
          await tx.stockMovement.create({
            data: {
              warehouseId: receipt.warehouseId!, itemId: source.orderLine.itemId, kind: 'supplier_return',
              quantity: requested.quantity, unitCost: source.unitCost, reference: created.id,
              idempotencyKey: created.id + ':' + source.id,
            },
          });
          returnedLines.push(returnLine);
        }
        await tx.auditLog.create({ data: {
          actorUserId: req.user.sub, branchId: receipt.warehouse!.branchId,
          action: 'CREATE_SUPPLIER_RETURN', module: 'procurement',
          entityType: 'SupplierReturn', entityId: created.id, correlationId: req.correlationId,
          afterJson: { receiptId: receipt.id, supplierId: receipt.order.supplierId, lines: body.lines },
        } });
        return tx.supplierReturn.findUniqueOrThrow({
          where: { id: created.id },
          include: { receipt: { include: { order: { include: { supplier: true } } } }, warehouse: true, lines: { include: { receiptLine: { include: { orderLine: { include: { item: true } } } } } } },
        });
      });
      return { success: true, data: result, correlationId: req.correlationId };
    } catch (error) {
      if (idempotencyKey && typeof error === 'object' && error !== null && 'code' in error && error.code === 'P2002') {
        const existing = await this.prisma.supplierReturn.findUnique({ where: { idempotencyKey }, include: { lines: true, warehouse: true } });
        if (existing && existing.receiptId === receipt.id && existing.warehouseId === receipt.warehouseId && sameLines(existing.lines)) {
          return { success: true, data: existing, replayed: true, correlationId: req.correlationId };
        }
      }
      throw error;
    }
  }

}
