import {Between, EntityManager, In, Repository} from 'typeorm';
import {AppDataSource} from '../../core/config/database';
import {AppError} from '../../core/errors/AppError';
import {CashShift} from '../shifts/entities/CashShift';
import {AuditLog} from '../audit/entities/AuditLog';
import {InvoiceSequence} from '../invoicing/entities/InvoiceSequence';
import {DrugInteraction} from '../clinical/entities/DrugInteraction';
import {Prescription} from '../prescriptions/entities/Prescription';
import {NotificationOutbox} from '../notifications/entities/NotificationOutbox';
import {GoodsReceipt} from '../purchasing/entities/GoodsReceipt';
import {Drug} from '../inventory/entities/Drug';
import {DrugBatch} from '../inventory/entities/DrugBatch';
import {StockMovement, MovementType} from '../inventory/entities/StockMovement';
import {ControlledDrugLog} from '../inventory/entities/ControlledDrugLog';
import {SaleTransaction} from '../sales/entities/SaleTransaction';
import {toPaginatedResult} from '../../core/utils/pagination';
import {logger} from '../../core/logger/logger';
import {Branch} from '../branches/entities/Branch';
import {
    nonNegativeAmount,
    pageArgs,
    positiveInt,
    requireId,
    validDate,
} from '../inventory/validators';

const SEVERITIES = ['mild', 'moderate', 'severe'];

/** Expired units cannot replenish stock; the expiry day itself still counts as usable. */
function isExpired(batch: DrugBatch): boolean {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const expiry = new Date(batch.expirationDate);
    expiry.setHours(0, 0, 0, 0);
    return expiry < today;
}

/** Usable units per drug across all batches of a branch. */
function usableStockByDrug(batches: DrugBatch[]) {
    const byDrug = new Map<string, {drug: Drug; batchId: string; total: number}>();
    for (const b of batches) {
        if (!b.drug) continue;
        const cur = byDrug.get(b.drugId) ?? {drug: b.drug, batchId: b.id, total: 0};
        if (!isExpired(b)) cur.total += b.count;
        byDrug.set(b.drugId, cur);
    }
    return [...byDrug.values()];
}

function requireBranchId(branchId?: string | null): string {
    if (!branchId?.trim()) {
        throw AppError.badRequest('Branch is required. Assign a branch to your account or pass branchId.');
    }
    return branchId.trim().toLowerCase();
}

export class OpsService {
    private shifts(): Repository<CashShift> {
        return AppDataSource.getRepository(CashShift);
    }
    private audit(): Repository<AuditLog> {
        return AppDataSource.getRepository(AuditLog);
    }
    private invoices(): Repository<InvoiceSequence> {
        return AppDataSource.getRepository(InvoiceSequence);
    }
    private interactions(): Repository<DrugInteraction> {
        return AppDataSource.getRepository(DrugInteraction);
    }
    private prescriptions(): Repository<Prescription> {
        return AppDataSource.getRepository(Prescription);
    }
    private outbox(): Repository<NotificationOutbox> {
        return AppDataSource.getRepository(NotificationOutbox);
    }
    private receipts(): Repository<GoodsReceipt> {
        return AppDataSource.getRepository(GoodsReceipt);
    }

    // ---- Audit ----
    /** Pass the transaction's manager when auditing inside one: a second connection
     *  taken while holding the first can exhaust the pool and hang the API. */
    async writeAudit(input: {
        actorId?: string | null;
        actorEmail?: string | null;
        action: string;
        entityType?: string;
        entityId?: string;
        metadata?: Record<string, unknown>;
        ipAddress?: string;
    }, manager?: EntityManager) {
        const repo = manager ? manager.getRepository(AuditLog) : this.audit();
        const row = repo.create({
            actorId: input.actorId ?? null,
            actorEmail: input.actorEmail ?? null,
            action: input.action,
            entityType: input.entityType ?? null,
            entityId: input.entityId ?? null,
            metadata: input.metadata ?? null,
            ipAddress: input.ipAddress ?? null,
        });
        return repo.save(row);
    }

    async listAudit(page = 1, limit = 50, action?: string) {
        const where = action ? {action} : {};
        const paging = pageArgs(page, limit);
        const [items, total] = await this.audit().findAndCount({
            where,
            order: {createdAt: 'DESC'},
            skip: paging.skip,
            take: paging.limit,
        });
        return toPaginatedResult(items, total, paging.page, paging.limit);
    }

    // ---- Shifts ----
    async openShift(branchId: string, employeeId: string, openingFloat: unknown = 0) {
        const bid = requireBranchId(branchId);
        if (!employeeId) throw AppError.unauthorized();
        const float = nonNegativeAmount(openingFloat ?? 0, 'openingFloat');

        return AppDataSource.transaction(async (manager) => {
            // The branch row is the mutex: two parallel opens must not both succeed.
            // NO KEY: a full lock would deadlock with foreign-key checks on the branch.
            const branch = await manager.findOne(Branch, {
                where: {id: bid},
                lock: {mode: 'for_no_key_update'},
            });
            if (!branch) throw AppError.notFound('Branch not found');

            const open = await manager.findOne(CashShift, {where: {branchId: bid, status: 'open'}});
            if (open) throw AppError.conflict('An open shift already exists for this branch');

            const saved = await manager.save(
                manager.create(CashShift, {
                    branchId: bid,
                    openedById: employeeId,
                    openingFloat: float,
                    status: 'open',
                })
            );
            await this.writeAudit(
                {
                    actorId: employeeId,
                    action: 'shift.open',
                    entityType: 'CashShift',
                    entityId: saved.id,
                    metadata: {branchId: bid, openingFloat: float},
                },
                manager
            );
            return saved;
        });
    }

    async closeShift(
        shiftId: string,
        actor: {userId: string; role: string; branchId?: string},
        closingCashCounted: unknown,
        notes?: string
    ) {
        const id = requireId(shiftId, 'id');
        const counted = nonNegativeAmount(closingCashCounted, 'closingCashCounted');

        return AppDataSource.transaction(async (manager) => {
            const shift = await manager.findOne(CashShift, {
                where: {id},
                lock: {mode: 'pessimistic_write'},
            });
            if (!shift) throw AppError.notFound('Shift not found');
            const crossBranch = actor.role === 'manager' || actor.role === 'accountant';
            if (!crossBranch && shift.branchId !== actor.branchId) {
                throw AppError.forbidden('This shift belongs to another branch');
            }
            if (shift.status !== 'open') throw AppError.badRequest('Shift is already closed');

            const end = new Date();
            const sales = await manager.find(SaleTransaction, {
                where: {
                    branchId: shift.branchId,
                    paymentMethod: 'cash',
                    soldDate: Between(shift.openedAt, end) as any,
                },
            });
            // Derived rather than read from patientShareAmount: a share of 0 is valid for
            // fully insured lines, but is also the column default on older rows.
            const cashSales = sales.reduce(
                (sum, r) =>
                    sum +
                    Number(r.totalPrice || 0) -
                    Number(r.insuranceCoverageAmount || 0) +
                    Number(r.franchiseFee || 0),
                0
            );
            const expected = Math.round(Number(shift.openingFloat) + cashSales);
            shift.closedAt = end;
            shift.closedById = actor.userId;
            shift.closingCashCounted = counted;
            shift.expectedCash = expected;
            shift.variance = counted - expected;
            shift.notes = notes ?? null;
            shift.status = 'closed';
            const saved = await manager.save(shift);
            await this.writeAudit(
                {
                    actorId: actor.userId,
                    action: 'shift.close',
                    entityType: 'CashShift',
                    entityId: saved.id,
                    metadata: {expected, counted, variance: saved.variance},
                },
                manager
            );
            return saved;
        });
    }

    async currentShift(branchId: string) {
        const bid = requireBranchId(branchId);
        return this.shifts().findOne({where: {branchId: bid, status: 'open'}});
    }

    async listShifts(branchId: string, page = 1, limit = 20) {
        const bid = requireBranchId(branchId);
        const paging = pageArgs(page, limit);
        const [items, total] = await this.shifts().findAndCount({
            where: {branchId: bid},
            order: {openedAt: 'DESC'},
            skip: paging.skip,
            take: paging.limit,
        });
        return toPaginatedResult(items, total, paging.page, paging.limit);
    }

    // ---- Invoice numbers ----
    async nextInvoiceNumber(branchId: string, year = new Date().getFullYear()) {
        const bid = requireBranchId(branchId);
        return AppDataSource.transaction(async (manager) => {
            // branch_id has no foreign key here, so an unknown branch must be refused
            if (!(await manager.findOne(Branch, {where: {id: bid}}))) {
                throw AppError.notFound('Branch not found');
            }
            // Create the row if needed without failing when a parallel request wins
            await manager
                .createQueryBuilder()
                .insert()
                .into(InvoiceSequence)
                .values({branchId: bid, year, lastNumber: 0, prefix: `INV-${year}-`})
                .orIgnore()
                .execute();
            const seq = await manager.findOneOrFail(InvoiceSequence, {
                where: {branchId: bid, year},
                lock: {mode: 'pessimistic_write'},
            });
            seq.lastNumber += 1;
            await manager.save(seq);
            const number = `${seq.prefix ?? ''}${String(seq.lastNumber).padStart(6, '0')}`;
            return {invoiceNumber: number, year, sequence: seq.lastNumber};
        });
    }

    // ---- Clinical interactions & allergy check ----
    async checkInteractions(drugIds: string[]) {
        if (!Array.isArray(drugIds)) throw AppError.badRequest('drugIds must be an array');
        const unique = [
            ...new Set(drugIds.filter(Boolean).map((id) => requireId(id, 'drugId').toLowerCase())),
        ];
        if (unique.length < 2) return [];
        const pairs = await this.interactions().find({
            where: [{drugAId: In(unique)}, {drugBId: In(unique)}] as any,
        });
        return pairs.filter(
            (p) => unique.includes(p.drugAId) && unique.includes(p.drugBId)
        );
    }

    async upsertInteraction(data: {
        drugAId: string;
        drugBId: string;
        severity: 'mild' | 'moderate' | 'severe';
        description: string;
    }) {
        const [a, b] = [
            requireId(data.drugAId, 'drugAId').toLowerCase(),
            requireId(data.drugBId, 'drugBId').toLowerCase(),
        ].sort();
        if (a === b) throw AppError.badRequest('An interaction needs two different drugs');
        if (!SEVERITIES.includes(data.severity)) {
            throw AppError.badRequest('severity must be mild, moderate or severe');
        }
        const description = String(data.description ?? '').trim();
        if (!description) throw AppError.badRequest('description is required');

        let row = await this.interactions().findOne({where: {drugAId: a, drugBId: b}});
        if (!row) {
            row = this.interactions().create({
                drugAId: a,
                drugBId: b,
                severity: data.severity,
                description,
            });
        } else {
            row.severity = data.severity;
            row.description = description;
        }
        return this.interactions().save(row);
    }

    // ---- Prescriptions ----
    async createPrescription(
        input: Partial<Prescription> & {branchId: string; recordedById: string}
    ) {
        const branchId = requireBranchId(input.branchId);
        const lines = input.lines ?? [];
        if (!Array.isArray(lines)) throw AppError.badRequest('lines must be an array');
        // Copy known fields only: an `id` in the body would overwrite that prescription
        const row = this.prescriptions().create({
            externalRef: input.externalRef,
            doctorName: input.doctorName,
            doctorLicense: input.doctorLicense,
            issuedAt: input.issuedAt,
            customerId: input.customerId,
            notes: input.notes,
            recordedById: input.recordedById,
            branchId,
            lines,
        });
        return this.prescriptions().save(row);
    }

    async listPrescriptions(branchId: string, page = 1, limit = 20) {
        const bid = requireBranchId(branchId);
        const paging = pageArgs(page, limit);
        const [items, total] = await this.prescriptions().findAndCount({
            where: {branchId: bid},
            order: {createdAt: 'DESC'},
            skip: paging.skip,
            take: paging.limit,
        });
        return toPaginatedResult(items, total, paging.page, paging.limit);
    }

    // ---- Barcode lookup ----
    async findByBarcode(barcode: string, branchId?: string) {
        if (!barcode?.trim()) throw AppError.badRequest('Barcode is required');
        const drug = await AppDataSource.getRepository(Drug).findOne({
            where: {barcode: barcode.trim()},
        });
        if (!drug) throw AppError.notFound('No drug with this barcode');
        let batches: DrugBatch[] = [];
        if (branchId) {
            batches = await AppDataSource.getRepository(DrugBatch).find({
                where: {drugId: drug.id, branchId},
                order: {expirationDate: 'ASC'},
            });
        }
        return {drug, batches};
    }

    // ---- Min stock / near expiry alerts (query) ----
    async stockAlerts(branchId: string, days = 30) {
        const bid = requireBranchId(branchId);
        const batches = await AppDataSource.getRepository(DrugBatch).find({
            where: {branchId: bid},
            relations: ['drug'],
        });
        const soon = new Date();
        soon.setDate(soon.getDate() + days);
        const lowStock = usableStockByDrug(batches).filter(
            ({drug, total}) => drug.minStockLevel > 0 && total <= drug.minStockLevel
        );
        const nearExpiry = batches.filter(
            (b) => b.count > 0 && new Date(b.expirationDate) <= soon
        );
        return {
            lowStock: lowStock.map(({drug, batchId, total}) => ({
                batchId,
                drugId: drug.id,
                drugName: drug.name,
                count: total,
                minStockLevel: drug.minStockLevel,
            })),
            nearExpiry: nearExpiry.map((b) => ({
                batchId: b.id,
                drugId: b.drugId,
                drugName: b.drug?.name,
                count: b.count,
                expirationDate: b.expirationDate,
            })),
        };
    }

    // ---- Notifications (SMS outbox — provider via settings later) ----
    async enqueueSms(
        recipient: string,
        body: string,
        purpose?: string,
        metadata?: Record<string, unknown>
    ) {
        const row = this.outbox().create({
            channel: 'sms',
            recipient,
            body,
            purpose: purpose ?? null,
            metadata: metadata ?? null,
            status: 'pending',
        });
        const saved = await this.outbox().save(row);
        const hasGateway = process.env.SMS_GATEWAY_URL;
        if (!hasGateway) {
            saved.status = 'skipped';
            saved.errorMessage = 'SMS_GATEWAY_URL not configured — message queued as skipped';
            await this.outbox().save(saved);
            logger.info('SMS skipped (no gateway)', {id: saved.id, recipient});
        }
        return saved;
    }

    async remindCredit(phone: string, customerName: string, amountIrr: number) {
        const body = `یادآوری بدهی داروخانه: ${customerName} مبلغ ${amountIrr} ریال. لطفاً تسویه فرمایید.`;
        return this.enqueueSms(phone, body, 'credit_reminder', {amountIrr, customerName});
    }

    // ---- Goods receipt → create batches ----
    async receiveGoods(input: {
        branchId: string;
        receivedById: string;
        purchaseOrderId?: string;
        notes?: string;
        lines: Array<{
            drugId: string;
            quantity: number;
            purchasePrice: number;
            sellingPrice?: number;
            expirationDate: string;
            batchNote?: string;
        }>;
    }) {
        const branchId = requireBranchId(input.branchId);
        if (!Array.isArray(input.lines) || !input.lines.length) {
            throw AppError.badRequest('At least one receipt line required');
        }
        // Validate every line before writing anything
        const lines = input.lines.map((line, i) => {
            const at = `Line ${i + 1}`;
            const purchasePrice = nonNegativeAmount(line?.purchasePrice, `${at}: purchasePrice`);
            validDate(line.expirationDate, `${at}: expirationDate`);
            return {
                drugId: requireId(line.drugId, `${at}: drugId`),
                quantity: positiveInt(line.quantity, `${at}: quantity`),
                purchasePrice,
                sellingPrice: nonNegativeAmount(
                    line.sellingPrice ?? purchasePrice,
                    `${at}: sellingPrice`
                ),
                expirationDate: line.expirationDate,
                batchNote: line.batchNote,
            };
        });

        return AppDataSource.transaction(async (manager) => {
            const drugIds = [...new Set(lines.map((l) => l.drugId))];
            if ((await manager.count(Drug, {where: {id: In(drugIds)}})) !== drugIds.length) {
                throw AppError.notFound('Drug not found');
            }

            const receipt = manager.create(GoodsReceipt, {
                branchId,
                receivedById: input.receivedById,
                purchaseOrderId: input.purchaseOrderId ?? null,
                notes: input.notes ?? null,
                lines,
            });
            await manager.save(receipt);

            for (const line of lines) {
                const batch = manager.create(DrugBatch, {
                    drugId: line.drugId,
                    branchId,
                    count: line.quantity,
                    purchasePrice: line.purchasePrice,
                    sellingPrice: line.sellingPrice,
                    expirationDate: new Date(line.expirationDate),
                    isOffer: false,
                });
                const savedBatch = await manager.save(batch);
                const movement = manager.create(StockMovement, {
                    drugBatchId: savedBatch.id,
                    type: MovementType.PURCHASE,
                    quantity: line.quantity,
                    toBranchId: branchId,
                    performedById: input.receivedById,
                    note: line.batchNote || 'Goods receipt',
                });
                await manager.save(movement);
            }

            await this.writeAudit(
                {
                    actorId: input.receivedById,
                    action: 'purchasing.goods_receipt',
                    entityType: 'GoodsReceipt',
                    entityId: receipt.id,
                    metadata: {lines: lines.length, branchId},
                },
                manager
            );

            return receipt;
        });
    }

    // ---- Controlled drug log ----
    async logControlledDispense(input: {
        drugId: string;
        branchId: string;
        dispensedById: string;
        quantity: number;
        patientName?: string;
        prescriptionRef?: string;
        saleId?: string;
        notes?: string;
    }) {
        const branchId = requireBranchId(input.branchId);
        const repo = AppDataSource.getRepository(ControlledDrugLog);
        // Copy known fields only: an `id` in the body would rewrite that log entry
        const row = repo.create({
            drugId: requireId(input.drugId, 'drugId'),
            quantity: positiveInt(input.quantity, 'Quantity'),
            dispensedById: input.dispensedById,
            branchId,
            patientName: input.patientName ?? null,
            prescriptionRef: input.prescriptionRef ?? null,
            saleId: input.saleId ?? null,
            notes: input.notes ?? null,
        });
        return repo.save(row);
    }

    async listControlledLogs(branchId: string, page = 1, limit = 50) {
        const bid = requireBranchId(branchId);
        const paging = pageArgs(page, limit);
        const repo = AppDataSource.getRepository(ControlledDrugLog);
        const [items, total] = await repo.findAndCount({
            where: {branchId: bid},
            order: {createdAt: 'DESC'},
            skip: paging.skip,
            take: paging.limit,
            relations: ['drug'],
        });
        return toPaginatedResult(items, total, paging.page, paging.limit);
    }

    // ---- Accounting export (simple CSV rows) ----
    async accountingExport(branchId: string, from: Date, to: Date) {
        const bid = requireBranchId(branchId);
        const sales = await AppDataSource.getRepository(SaleTransaction).find({
            where: {branchId: bid, soldDate: Between(from, to) as any},
            order: {soldDate: 'ASC'},
        });
        return sales.map((s) => ({
            date: s.soldDate,
            basketId: s.basketId,
            paymentMethod: s.paymentMethod,
            totalPrice: s.totalPrice,
            patientShare: s.patientShareAmount,
            insuranceCoverage: s.insuranceCoverageAmount,
            insuranceProvider: s.insuranceProvider,
            isPaid: s.isPaid,
            debitAccount: s.paymentMethod === 'credit' ? '1200-AR' : '1100-CASH',
            creditAccount: '4100-SALES',
        }));
    }

    // ---- Admin backup metadata ----
    async backupInfo() {
        return {
            message:
                'Logical backup: use pg_dump on the postgres service. This endpoint only reports guidance.',
            recommendedCommand:
                'docker compose exec -T postgres pg_dump -U $POSTGRES_USER $POSTGRES_DB > backup.sql',
            timestamp: new Date().toISOString(),
        };
    }

    // ---- Reorder suggestions ----
    async reorderSuggestions(branchId: string) {
        const bid = requireBranchId(branchId);
        const batches = await AppDataSource.getRepository(DrugBatch).find({
            where: {branchId: bid},
            relations: ['drug'],
        });
        const suggestions: Array<{
            drugId: string;
            name: string;
            onHand: number;
            minStockLevel: number;
            suggestedOrderQty: number;
        }> = [];
        for (const {drug, total} of usableStockByDrug(batches)) {
            const min = drug.minStockLevel || 0;
            if (min > 0 && total < min) {
                suggestions.push({
                    drugId: drug.id,
                    name: drug.name,
                    onHand: total,
                    minStockLevel: min,
                    suggestedOrderQty: Math.max(min * 2 - total, min),
                });
            }
        }
        return suggestions;
    }
}
