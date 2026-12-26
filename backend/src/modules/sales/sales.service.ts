import {AppDataSource} from '../../core/config/database';
import {SaleTransaction, InsuranceProvider} from './entities/SaleTransaction';
import {DrugBatch} from '../inventory/entities/DrugBatch';
import {Drug} from '../inventory/entities/Drug';
import {isExpired} from '../inventory/expiry';
import {AppError} from '../../core/errors/AppError';
import {StockMovement, MovementType} from '../inventory/entities/StockMovement';
import {ControlledDrugLog} from '../inventory/entities/ControlledDrugLog';
import {Settings} from '../settings/entities/Settings';
import {v4 as uuidv4} from 'uuid';
import {paginate} from '../../core/utils/pagination';
import {Branch} from '../branches/entities/Branch';
import {SettingsService} from '../settings/settings.service';
import {nonNegativeInt, positiveInt, requireId} from '../inventory/validators';
import {dayBounds} from './dayBounds';
import {CashShift} from '../shifts/entities/CashShift';
import {EntityManager} from 'typeorm';

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
const PAYMENT_METHODS = ['cash', 'transfer', 'pos', 'credit'];
const INSURANCE_PROVIDERS = ['none', 'tamin', 'salamat', 'mosalah', 'other'];

/** Employee columns safe to return with a sale (never the password hash). */
const EMPLOYEE_COLUMNS = ['employee.id', 'employee.fullName', 'employee.role'];

export type SalePaymentInput = {
    method: 'cash' | 'transfer' | 'pos' | 'credit';
    customerName?: string;
    customerFamily?: string;
    customerPhone?: string;
    posReference?: string;
    /** When set and not 'none', eligible lines get insurer share */
    insuranceProvider?: InsuranceProvider;
    insuranceMemberId?: string;
};

export type SaleOptions = {
    /** Client-generated uuid that becomes the basket id: a retry returns the first sale */
    requestId?: string;
    /** Ids of abandoned attempts at this basket; if one was recorded after all, this sale is refused */
    replacesRequestIds?: string[];
    /** Patient total shown to the cashier (IRR); the sale is refused if it no longer holds */
    expectedPatientShare?: number;
};

const alreadyRecorded = () =>
    new AppError('This basket was already recorded with different contents. Check the sales records.', 409, {
        code: 'SALE_ALREADY_RECORDED',
    });

type SaleLine = {drugBatchId: string; quantity: number};

/** Serialise transactions that use the same key; released on commit or rollback. */
function lockKey(manager: EntityManager, key: string) {
    return manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [key]);
}

/** Units per batch, comparable between a request and the rows of a recorded basket. */
function basketContents(lines: SaleLine[]) {
    const units = new Map<string, number>();
    for (const l of lines) units.set(l.drugBatchId, (units.get(l.drugBatchId) ?? 0) + l.quantity);
    return JSON.stringify([...units].sort(([a], [b]) => (a < b ? -1 : 1)));
}

export class SalesService {
    private saleRepo = AppDataSource.getRepository(SaleTransaction);
    private batchRepo = AppDataSource.getRepository(DrugBatch);
    private movementRepo = AppDataSource.getRepository(StockMovement);
    private settingsService = new SettingsService();

    async recordBatchSale(
        items: {drugBatchId: string; quantity: number; prescriptionRef?: string}[],
        employeeId: string,
        branchId: string,
        payment: SalePaymentInput = {method: 'cash'},
        options: SaleOptions = {}
    ) {
        if (!branchId) throw new AppError('No branch assigned', 400);
        if (!Array.isArray(items) || !items.length) {
            throw new AppError('Sale must contain at least one item', 400);
        }
        const lines = items.map((item) => ({
            drugBatchId: requireId(item?.drugBatchId, 'drugBatchId'),
            quantity: positiveInt(item.quantity, 'Quantity'),
            prescriptionRef: item.prescriptionRef,
        }));

        const paymentMethod = payment.method ?? 'cash';
        if (!PAYMENT_METHODS.includes(paymentMethod)) {
            throw new AppError('Unknown payment method', 400);
        }

        const insuranceProvider: InsuranceProvider =
            payment.insuranceProvider && payment.insuranceProvider !== 'none'
                ? payment.insuranceProvider
                : 'none';
        if (!INSURANCE_PROVIDERS.includes(insuranceProvider)) {
            throw new AppError('Unknown insurance provider', 400);
        }

        const insuranceMemberId = String(payment.insuranceMemberId ?? '').trim();
        const posReference = String(payment.posReference ?? '').trim();

        if (insuranceProvider !== 'none' && !insuranceMemberId) {
            throw new AppError('Insurance member ID is required when applying insurance', 400);
        }

        if (paymentMethod === 'pos' && !posReference) {
            throw new AppError('POS reference is required for card payments', 400);
        }

        const requestId =
            options.requestId == null ? null : requireId(options.requestId, 'requestId');
        if (requestId && !UUID.test(requestId)) {
            throw new AppError('requestId must be a UUID', 400);
        }
        const replaced = options.replacesRequestIds ?? [];
        if (!Array.isArray(replaced) || replaced.length > 50) {
            throw new AppError('replacesRequestIds must be a list of UUIDs', 400);
        }
        const replacedIds = replaced.map((id) => requireId(id, 'replacesRequestIds'));
        if (replacedIds.some((id) => !UUID.test(id))) {
            throw new AppError('replacesRequestIds must be a list of UUIDs', 400);
        }
        const expectedPatientShare =
            options.expectedPatientShare == null
                ? null
                : nonNegativeInt(options.expectedPatientShare, 'expectedPatientShare');

        const coveragePercent =
            insuranceProvider === 'none'
                ? 0
                : await this.settingsService.getDefaultInsuranceCoveragePercent();

        return AppDataSource.transaction(async (manager) => {
            for (const id of replacedIds) {
                // Waits for an abandoned attempt that is still being saved
                await lockKey(manager, `sale:${id}`);
                if (await manager.findOne(SaleTransaction, {where: {basketId: id}, select: ['id']})) {
                    throw alreadyRecorded();
                }
            }
            if (requestId) {
                await lockKey(manager, `sale:${requestId}`);
                const recorded = await this.findRecordedSale(
                    manager,
                    requestId,
                    branchId,
                    lines,
                    paymentMethod
                );
                if (recorded) return recorded;
            }
            if (paymentMethod === 'pos') {
                await lockKey(manager, `pos:${posReference}`);
                const used = await manager.findOne(SaleTransaction, {
                    where: {posReference, paymentMethod: 'pos'},
                    select: ['id'],
                });
                if (used) {
                    throw new AppError('This card payment was already used for another sale', 409, {
                        code: 'POS_REFERENCE_USED',
                    });
                }
            }
            if (paymentMethod === 'cash') {
                // Makes a closing shift wait for this sale, or this sale wait for the close
                await manager.findOne(CashShift, {
                    where: {branchId, status: 'open'},
                    select: ['id'],
                    lock: {mode: 'pessimistic_read'},
                });
            }

            const franchiseSetting = await manager.findOne(Settings, {
                where: {key: 'franchise_amount'},
            });
            const franchiseAmount = franchiseSetting ? Number(franchiseSetting.value) : 0;

            const branch = await manager.findOne(Branch, {
                where: {id: branchId},
                select: ['hasFranchise'],
            });
            const applyFranchise = branch?.hasFranchise ?? false;

            const basketId = requestId ?? uuidv4();
            let firstSaleId: string | null = null;
            let saleIndex = 0;
            let basketInsuranceCoverage = 0;
            let basketPatientShare = 0;

            // Lock every batch up front in one global order so that baskets sharing
            // the same batches cannot deadlock each other.
            const batches = new Map<string, DrugBatch>();
            for (const id of [...new Set(lines.map((l) => l.drugBatchId))].sort()) {
                const locked = await manager.findOne(DrugBatch, {
                    where: {id},
                    select: ['id', 'count', 'branchId', 'drugId', 'sellingPrice', 'isOffer', 'expirationDate'],
                    lock: {mode: 'pessimistic_write'},
                });
                if (!locked) throw new AppError(`Batch ${id} not found`, 404);
                batches.set(id, locked);
            }

            for (const item of lines) {
                const batch = batches.get(item.drugBatchId)!;
                if (batch.count < item.quantity) {
                    throw new AppError(
                        `Insufficient stock for batch ${item.drugBatchId}. Requested: ${item.quantity}, available: ${batch.count}`,
                        400
                    );
                }
                if (batch.branchId !== branchId) {
                    throw new AppError(`Batch ${item.drugBatchId} does not belong to your branch`, 400);
                }

                if (isExpired(batch)) {
                    throw new AppError(`Batch ${item.drugBatchId} has expired and cannot be sold`, 400, {
                        code: 'BATCH_EXPIRED',
                    });
                }

                if (batch.sellingPrice == null || !Number.isFinite(Number(batch.sellingPrice))) {
                    throw new AppError(
                        `Batch ${item.drugBatchId} has no selling price. Set a price before selling it.`,
                        400
                    );
                }

                const drug = await manager.findOne(Drug, {
                    where: {id: batch.drugId},
                    select: ['id', 'insuranceEligible', 'name', 'isControlled'],
                });

                await manager.decrement(DrugBatch, {id: item.drugBatchId}, 'count', item.quantity);
                // Keep the in-memory row current: a batch may appear on several lines
                batch.count -= item.quantity;

                const unitPrice = Math.round(Number(batch.sellingPrice));
                const lineTotal = unitPrice * item.quantity;

                // Only formulary/eligible drugs share with insurer
                const eligible = Boolean(drug?.insuranceEligible) && insuranceProvider !== 'none';
                const insuranceCoverageAmount = eligible
                    ? Math.round((lineTotal * coveragePercent) / 100)
                    : 0;
                const patientShareAmount = lineTotal - insuranceCoverageAmount;

                basketInsuranceCoverage += insuranceCoverageAmount;
                basketPatientShare += patientShareAmount;

                const saleInsert = await manager.insert(SaleTransaction, {
                    // Not the default now(): that is the transaction start, which can precede
                    // the close of a shift this sale waited for
                    soldDate: () => 'clock_timestamp()',
                    drugBatchId: item.drugBatchId,
                    quantity: item.quantity,
                    unitPrice,
                    totalPrice: lineTotal,
                    employeeId,
                    branchId,
                    isOfferSale: batch.isOffer,
                    prescriptionRef: item.prescriptionRef ?? null,
                    basketId,
                    franchiseFee: 0,
                    paymentMethod,
                    customerName: payment.customerName || null,
                    customerFamily: payment.customerFamily || null,
                    customerPhone: payment.customerPhone || null,
                    posReference: posReference || null,
                    isPaid: paymentMethod !== 'credit',
                    insuranceProvider: eligible ? insuranceProvider : 'none',
                    insuranceMemberId: eligible ? insuranceMemberId : null,
                    insuranceCoverageAmount,
                    patientShareAmount,
                });

                const saleId = saleInsert.identifiers[0]?.id as string;

                await manager.insert(StockMovement, {
                    drugBatchId: item.drugBatchId,
                    type: MovementType.SALE,
                    quantity: item.quantity,
                    fromBranchId: branchId,
                    performedById: employeeId,
                    note: `Basket ${basketId}`,
                });

                if (drug?.isControlled) {
                    await manager.insert(ControlledDrugLog, {
                        drugId: drug.id,
                        branchId,
                        dispensedById: employeeId,
                        quantity: item.quantity,
                        patientName:
                            [payment.customerName, payment.customerFamily].filter(Boolean).join(' ') ||
                            null,
                        prescriptionRef: item.prescriptionRef ?? null,
                        saleId: saleId ?? null,
                        notes: `Auto-logged from sale basket ${basketId}`,
                    });
                }

                if (saleIndex === 0) {
                    firstSaleId = saleId;
                }
                saleIndex++;
            }

            if (firstSaleId && applyFranchise && franchiseAmount > 0) {
                const fee = Math.round(franchiseAmount);
                // Attach franchise to first line and increase patient share accordingly
                const first = await manager.findOne(SaleTransaction, {where: {id: firstSaleId}});
                if (first) {
                    first.franchiseFee = fee;
                    first.patientShareAmount = Number(first.patientShareAmount || 0) + fee;
                    await manager.save(first);
                }
                basketPatientShare += fee;
            }

            if (expectedPatientShare !== null && expectedPatientShare !== basketPatientShare) {
                throw new AppError(
                    `The total changed to ${basketPatientShare} IRR (was ${expectedPatientShare}). Review the basket and try again.`,
                    409,
                    {code: 'SALE_TOTAL_CHANGED'}
                );
            }

            return {
                basketId,
                currency: 'IRR',
                insuranceProvider,
                insuranceCoverageAmount: basketInsuranceCoverage,
                patientShareAmount: basketPatientShare,
                coveragePercent: insuranceProvider === 'none' ? 0 : coveragePercent,
            };
        });
    }

    /** Summary of the sale already recorded under this request id, or null if there is none. */
    private async findRecordedSale(
        manager: EntityManager,
        basketId: string,
        branchId: string,
        lines: SaleLine[],
        paymentMethod: string
    ) {
        const rows = await manager.find(SaleTransaction, {where: {basketId}});
        if (!rows.length) return null;
        if (
            rows[0].branchId !== branchId ||
            rows[0].paymentMethod !== paymentMethod ||
            basketContents(rows) !== basketContents(lines)
        ) {
            // Reporting success here would hide that the edited basket was never sold
            throw alreadyRecorded();
        }

        const sum = (list: SaleTransaction[], key: 'insuranceCoverageAmount' | 'patientShareAmount' | 'totalPrice') =>
            list.reduce((total, r) => total + Number(r[key] || 0), 0);
        const insured = rows.filter((r) => r.insuranceProvider !== 'none');
        const coverage = sum(rows, 'insuranceCoverageAmount');
        const insuredTotal = sum(insured, 'totalPrice');
        return {
            basketId,
            currency: 'IRR',
            insuranceProvider: insured[0]?.insuranceProvider ?? ('none' as InsuranceProvider),
            insuranceCoverageAmount: coverage,
            patientShareAmount: sum(rows, 'patientShareAmount'),
            coveragePercent: insuredTotal ? Math.round((coverage / insuredTotal) * 100) : 0,
        };
    }

    private applySaleFilters(
        query: ReturnType<typeof this.saleRepo.createQueryBuilder>,
        filters: {
            branchId?: string;
            employeeId?: string;
            startDate?: string;
            endDate?: string;
            paymentMethod?: string;
            search?: string;
        }
    ) {
        const {from, to} = dayBounds(filters.startDate, filters.endDate);

        if (filters.branchId) query.andWhere('sale.branchId = :branchId', {branchId: filters.branchId});
        if (filters.employeeId) query.andWhere('sale.employeeId = :employeeId', {employeeId: filters.employeeId});
        if (from) query.andWhere('sale.soldDate >= :from', {from});
        if (to) query.andWhere('sale.soldDate <= :to', {to});
        if (filters.paymentMethod) {
            query.andWhere('sale.paymentMethod = :paymentMethod', {paymentMethod: filters.paymentMethod});
        }
        if (filters.search) {
            query.andWhere(
                '(sale.customerName ILIKE :search OR sale.customerFamily ILIKE :search OR sale.customerPhone ILIKE :search)',
                {search: `%${filters.search}%`}
            );
        }
        return query;
    }

    async getSales(filters: any) {
        const query = this.saleRepo
            .createQueryBuilder('sale')
            .leftJoinAndSelect('sale.drugBatch', 'batch')
            .leftJoinAndSelect('batch.drug', 'drug')
            .leftJoin('sale.employee', 'employee')
            .addSelect(EMPLOYEE_COLUMNS)
            .leftJoinAndSelect('sale.branch', 'branch');

        this.applySaleFilters(query, filters);
        return query.orderBy('sale.soldDate', 'DESC').addOrderBy('sale.id', 'ASC').getMany();
    }

    async getSalesPaginated(
        filters: {
            branchId?: string;
            employeeId?: string;
            startDate?: string;
            endDate?: string;
            paymentMethod?: string;
            search?: string;
        },
        pagination: {page?: number; limit?: number}
    ) {
        const query = this.saleRepo
            .createQueryBuilder('sale')
            .leftJoinAndSelect('sale.drugBatch', 'batch')
            .leftJoinAndSelect('batch.drug', 'drug')
            .leftJoin('sale.employee', 'employee')
            .addSelect(EMPLOYEE_COLUMNS)
            .leftJoinAndSelect('sale.branch', 'branch');

        this.applySaleFilters(query, filters);

        return paginate(query.orderBy('sale.soldDate', 'DESC').addOrderBy('sale.id', 'ASC'), {
            page: pagination.page || 1,
            limit: pagination.limit || 10,
        });
    }

    async getSalesSummary(filters: {
        branchId?: string;
        employeeId?: string;
        startDate?: string;
        endDate?: string;
    }) {
        const query = this.saleRepo
            .createQueryBuilder('sale')
            .select('COALESCE(SUM(sale.totalPrice), 0)', 'totalRevenue')
            .addSelect('COUNT(sale.id)', 'transactionCount');

        this.applySaleFilters(query, filters);

        const raw = await query.getRawOne<{totalRevenue: string; transactionCount: string}>();
        return {
            totalRevenue: Number(raw?.totalRevenue ?? 0),
            transactionCount: parseInt(String(raw?.transactionCount ?? '0'), 10) || 0,
            currency: 'IRR',
        };
    }

    /** Managers and accountants settle credits for every branch, so this is not branch-scoped. */
    async markBasketAsPaid(basketId: string) {
        const id = requireId(basketId, 'basketId');
        return AppDataSource.transaction(async (manager) => {
            const result = await manager.update(
                SaleTransaction,
                {basketId: id, paymentMethod: 'credit', isPaid: false},
                {isPaid: true}
            );
            if (result.affected === 0) {
                throw new AppError('No matching credit sales found', 404);
            }
            return {basketId: id, isPaid: true};
        });
    }
}
