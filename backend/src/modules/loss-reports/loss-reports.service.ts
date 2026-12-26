import {AppDataSource} from '../../core/config/database';
import {LossReport, LossReportStatus} from './entities/LossReport';
import {AppError} from '../../core/errors/AppError';
import {DrugBatch} from '../inventory/entities/DrugBatch';
import {StockMovement, MovementType} from '../inventory/entities/StockMovement';
import {MoreThan} from 'typeorm';
import {paginate} from "../../core/utils/pagination";
import {positiveInt, requireId} from '../inventory/validators';

export class LossReportsService {
    private reportRepo = AppDataSource.getRepository(LossReport);
    private batchRepo = AppDataSource.getRepository(DrugBatch);
    private movementRepo = AppDataSource.getRepository(StockMovement);

    async create(data: Partial<LossReport>) {
        if (!data.branchId) throw new AppError('No branch assigned', 400);
        const reason = String(data.reason ?? '').trim();
        if (!reason) throw new AppError('Reason is required', 400);

        // Copy known fields only: status and review fields are set by review()
        const report = this.reportRepo.create({
            drugId: requireId(data.drugId, 'drugId'),
            quantity: positiveInt(data.quantity, 'Quantity'),
            reason,
            branchId: data.branchId,
            reportedById: data.reportedById,
        });
        return this.reportRepo.save(report);
    }

    async review(reportId: string, status: LossReportStatus, reviewedById: string) {
        if (status !== LossReportStatus.APPROVED && status !== LossReportStatus.REJECTED) {
            throw new AppError('Status must be approved or rejected', 400);
        }

        return AppDataSource.transaction(async (manager) => {
            // Locked so parallel reviews of one report cannot both deduct stock
            const report = await manager.findOne(LossReport, {
                where: {id: requireId(reportId, 'id')},
                lock: {mode: 'pessimistic_write'},
            });
            if (!report) throw new AppError('Report not found', 404);
            if (report.status !== LossReportStatus.PENDING) {
                throw new AppError('Report already reviewed', 400);
            }

            if (status === LossReportStatus.APPROVED) {
                // Lock in id order (as sales do), then consume earliest expiry first
                const batches = await manager.find(DrugBatch, {
                    where: {
                        drugId: report.drugId,
                        branchId: report.branchId,
                        count: MoreThan(0),
                    },
                    order: {id: 'ASC'},
                    lock: {mode: 'pessimistic_write'},
                });
                const available = batches.reduce((sum, b) => sum + b.count, 0);
                if (available < report.quantity) {
                    throw new AppError(
                        `Insufficient stock. Requested: ${report.quantity}, available: ${available}`,
                        400
                    );
                }
                batches.sort(
                    (a, b) =>
                        new Date(a.expirationDate).getTime() - new Date(b.expirationDate).getTime()
                );

                let remaining = report.quantity;
                for (const batch of batches) {
                    if (remaining === 0) break;
                    const taken = Math.min(batch.count, remaining);
                    remaining -= taken;
                    batch.count -= taken;
                    await manager.save(batch);

                    await manager.save(StockMovement, {
                        drugBatchId: batch.id,
                        type: MovementType.ADJUSTMENT,
                        quantity: -taken,
                        fromBranchId: report.branchId,
                        performedById: reviewedById,
                        note: `Loss report ${report.id} approved`,
                    });
                }
            }

            report.status = status;
            report.reviewedById = reviewedById;
            report.reviewedAt = new Date();
            return manager.save(report);
        });
    }

    // src/modules/loss-reports/loss-reports.service.ts

    async findAllPaginated(
        filters?: { branchId?: string; status?: LossReportStatus },
        pagination?: { page?: number; limit?: number }
    ) {
        const query = this.reportRepo.createQueryBuilder('report')
            .leftJoin('report.reportedBy', 'reporter')
            // Never select whole employees here: that would expose password hashes
            .addSelect(['reporter.id', 'reporter.fullName', 'reporter.role'])
            .leftJoinAndSelect('report.drug', 'drug')
            .leftJoinAndSelect('report.branch', 'branch')
            .leftJoin('report.reviewedBy', 'reviewer')
            .addSelect(['reviewer.id', 'reviewer.fullName', 'reviewer.role']);

        if (filters?.branchId) query.andWhere('report.branchId = :branchId', {branchId: filters.branchId});
        if (filters?.status) query.andWhere('report.status = :status', {status: filters.status});

        const paginatedResult = await paginate(query.orderBy('report.createdAt', 'DESC').addOrderBy('report.id', 'ASC'), pagination);

        // For each report, fetch the available stock (all batches in the branch)
        const itemsWithStock = await Promise.all(
            paginatedResult.items.map(async (report) => {
                const stock = await this.batchRepo.sum('count', {
                    drugId: report.drugId,
                    branchId: report.branchId,
                });
                return {
                    ...report,
                    availableStock: Number(stock ?? 0),
                };
            })
        );

        return {...paginatedResult, items: itemsWithStock};
    }

}
