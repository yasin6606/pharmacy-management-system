import {AppDataSource} from '../../core/config/database';
import {Drug} from './entities/Drug';
import {DrugBatch} from './entities/DrugBatch';
import {StockMovement, MovementType} from './entities/StockMovement';
import {AppError} from '../../core/errors/AppError';
import {isForeignKeyViolation} from '../../core/errors/dbErrors';
import {ILike, In} from 'typeorm';
import {
    nonNegativeAmount,
    nonNegativeInt,
    positiveInt,
    requireId,
    validDate,
} from './validators';

/** Optional price: blank clears it, anything else must be a valid amount. */
function optionalPrice(value: unknown, label: string): number | null {
    return value === undefined || value === null || value === ''
        ? null
        : nonNegativeAmount(value, label);
}

export class InventoryService {
    private drugRepo = AppDataSource.getRepository(Drug);
    private batchRepo = AppDataSource.getRepository(DrugBatch);
    private movementRepo = AppDataSource.getRepository(StockMovement);

    async createDrug(data: Partial<Drug>) {
        if (!data.name?.trim()) throw new AppError('Drug name is required', 400);
        if (!data.company?.trim()) throw new AppError('Company is required', 400);

        const brand = data.brand?.trim() ? data.brand.trim() : null;
        const enteringDate = data.enteringDate
            ? validDate(data.enteringDate, 'enteringDate')
            : new Date();

        const drug = this.drugRepo.create({
            name: data.name.trim(),
            company: data.company.trim(),
            brand,
            enteringDate,
            titakCode: data.titakCode?.trim() || null,
            insuranceEligible: Boolean(data.insuranceEligible),
            insuranceCode: data.insuranceCode?.trim() || null,
            barcode: data.barcode?.trim() || null,
            isControlled: Boolean(data.isControlled),
            minStockLevel: Math.max(0, Number(data.minStockLevel) || 0),
            notes: data.notes?.trim() || null,
        });
        return this.drugRepo.save(drug);
    }

    async getAllDrugs() {
        return this.drugRepo.find({relations: ['batches'], order: {name: 'ASC'}});
    }

    async getDrugById(id: string) {
        const drug = await this.drugRepo.findOne({
            where: {id},
            relations: ['batches', 'batches.branch'],
        });
        if (!drug) throw new AppError('Drug not found', 404);
        return drug;
    }

    async updateDrug(id: string, data: Partial<Drug>) {
        const drug = await this.drugRepo.findOne({where: {id}});
        if (!drug) throw new AppError('Drug not found', 404);

        if (data.name !== undefined) {
            drug.name = String(data.name ?? '').trim();
            if (!drug.name) throw new AppError('Drug name is required', 400);
        }
        if (data.company !== undefined) {
            drug.company = String(data.company ?? '').trim();
            if (!drug.company) throw new AppError('Company is required', 400);
        }
        if (data.brand !== undefined) {
            drug.brand = data.brand ? String(data.brand).trim() : null;
        }
        if (data.enteringDate !== undefined) {
            drug.enteringDate = validDate(data.enteringDate, 'enteringDate');
        }
        if (data.lastPriceUpdateDate !== undefined) {
            drug.lastPriceUpdateDate = data.lastPriceUpdateDate
                ? validDate(data.lastPriceUpdateDate, 'lastPriceUpdateDate')
                : null;
        }
        if (data.titakCode !== undefined) {
            drug.titakCode = data.titakCode ? String(data.titakCode).trim() : null;
        }
        if (data.insuranceEligible !== undefined) {
            drug.insuranceEligible = Boolean(data.insuranceEligible);
        }
        if (data.insuranceCode !== undefined) {
            drug.insuranceCode = data.insuranceCode ? String(data.insuranceCode).trim() : null;
        }
        if (data.barcode !== undefined) {
            drug.barcode = data.barcode ? String(data.barcode).trim() : null;
        }
        if (data.isControlled !== undefined) {
            drug.isControlled = Boolean(data.isControlled);
        }
        if (data.minStockLevel !== undefined) {
            drug.minStockLevel = Math.max(0, Number(data.minStockLevel) || 0);
        }
        if (data.notes !== undefined) {
            drug.notes = data.notes ? String(data.notes).trim() : null;
        }

        return this.drugRepo.save(drug);
    }

    async deleteDrug(id: string) {
        try {
            return await AppDataSource.transaction(async (manager) => {
                const drug = await manager.findOne(Drug, {where: {id: requireId(id, 'id')}});
                if (!drug) throw new AppError('Drug not found', 404);

                const batches = await manager.find(DrugBatch, {
                    where: {drugId: drug.id},
                    order: {id: 'ASC'},
                    lock: {mode: 'pessimistic_write'},
                });
                const stockLeft = batches.reduce((sum, b) => sum + Number(b.count || 0), 0);
                if (stockLeft > 0) {
                    throw new AppError(
                        `Cannot delete drug with remaining stock (${stockLeft} units). Zero out or transfer batches first.`,
                        400
                    );
                }

                await manager.delete(DrugBatch, {drugId: drug.id});
                await manager.delete(Drug, {id: drug.id});
                return true;
            });
        } catch (err) {
            if (isForeignKeyViolation(err)) {
                throw new AppError(
                    'Cannot delete drug: it has recorded sales, stock movements or reports',
                    409
                );
            }
            throw err;
        }
    }

    async addBatch(data: Partial<DrugBatch>) {
        if (!data.drugId || !data.branchId) {
            throw new AppError('drugId and branchId are required', 400);
        }
        const drugId = requireId(data.drugId, 'drugId');
        const branchId = requireId(data.branchId, 'branchId');
        validDate(data.expirationDate, 'expirationDate');

        // Copy known fields only: an `id` in the body would overwrite that batch
        const batch = this.batchRepo.create({
            drugId,
            branchId,
            expirationDate: data.expirationDate,
            count: nonNegativeInt(data.count === undefined ? 0 : data.count, 'Batch count'),
            isOffer: data.isOffer ?? false,
            exchangedQuantity: nonNegativeInt(data.exchangedQuantity ?? 0, 'exchangedQuantity'),
            purchasePrice: optionalPrice(data.purchasePrice, 'purchasePrice'),
            sellingPrice: optionalPrice(data.sellingPrice, 'sellingPrice'),
        });

        const drug = await this.drugRepo.findOne({where: {id: drugId}});
        if (!drug) throw new AppError('Drug not found', 404);

        return this.batchRepo.save(batch);
    }

    async getBatchesByBranch(branchId: string) {
        return this.batchRepo.find({
            where: {branchId},
            relations: ['drug'],
            order: {expirationDate: 'ASC'},
        });
    }

    async updateBatch(id: string, data: Partial<DrugBatch>) {
        const batchId = requireId(id, 'id');

        return AppDataSource.transaction(async (manager) => {
            // Locked so a concurrent sale cannot be undone by writing back a stale count
            const batch = await manager.findOne(DrugBatch, {
                where: {id: batchId},
                lock: {mode: 'pessimistic_write'},
            });
            if (!batch) throw new AppError('Batch not found', 404);

            if (data.expirationDate !== undefined) {
                batch.expirationDate = validDate(data.expirationDate, 'expirationDate');
            }
            if (data.count !== undefined) batch.count = nonNegativeInt(data.count, 'Batch count');
            if (data.isOffer !== undefined) batch.isOffer = data.isOffer;
            if (data.purchasePrice !== undefined) {
                batch.purchasePrice = optionalPrice(data.purchasePrice, 'purchasePrice');
            }
            if (data.sellingPrice !== undefined) {
                batch.sellingPrice = optionalPrice(data.sellingPrice, 'sellingPrice');
            }
            return manager.save(batch);
        });
    }

    async transferStock(
        batchId: string,
        toBranchId: string,
        requestedQuantity: number,
        performedById: string
    ) {
        const sourceId = requireId(batchId, 'batchId');
        const targetBranchId = requireId(toBranchId, 'toBranchId');
        const quantity = positiveInt(requestedQuantity, 'Quantity');

        return AppDataSource.transaction(async (manager) => {
            const source = await manager.findOne(DrugBatch, {where: {id: sourceId}});
            if (!source) throw new AppError('Batch not found', 404);
            if (source.branchId === targetBranchId) {
                throw new AppError('Cannot transfer to the same branch', 400);
            }

            // One transfer per drug at a time: a waiting transfer must see the destination
            // batch an earlier one created instead of adding a duplicate.
            await manager.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 0))', [
                `transfer:${source.drugId}`,
            ]);

            // Lock source and destination together in id order (the same order sales use)
            // so that opposite transfers and sales cannot deadlock.
            const locked = await manager.find(DrugBatch, {
                where: {
                    drugId: source.drugId,
                    branchId: In([source.branchId, targetBranchId]),
                    expirationDate: source.expirationDate,
                },
                order: {id: 'ASC'},
                lock: {mode: 'pessimistic_write'},
            });
            const batch = locked.find((b) => b.id === sourceId);
            if (!batch) throw new AppError('Batch was changed meanwhile, please retry', 409);
            if (batch.count < quantity) throw new AppError('Insufficient stock', 400);

            batch.count -= quantity;
            await manager.save(batch);

            let destBatch = locked.find((b) => b.branchId === targetBranchId);

            if (destBatch) {
                destBatch.count += quantity;
            } else {
                destBatch = manager.create(DrugBatch, {
                    drugId: batch.drugId,
                    branchId: targetBranchId,
                    expirationDate: batch.expirationDate,
                    count: quantity,
                    isOffer: batch.isOffer,
                    purchasePrice: batch.purchasePrice,
                    sellingPrice: batch.sellingPrice,
                });
            }
            await manager.save(destBatch);

            await manager.save(StockMovement, {
                drugBatchId: batch.id,
                type: MovementType.TRANSFER,
                quantity,
                fromBranchId: batch.branchId,
                toBranchId: targetBranchId,
                performedById,
            });

            return destBatch;
        });
    }

    async getExpiringBatches(daysThreshold: number = 30) {
        const today = new Date();
        today.setHours(0, 0, 0, 0);

        const thresholdDate = new Date(today);
        thresholdDate.setDate(thresholdDate.getDate() + daysThreshold);

        return this.batchRepo
            .createQueryBuilder('batch')
            .leftJoinAndSelect('batch.drug', 'drug')
            .leftJoinAndSelect('batch.branch', 'branch')
            .where('batch.expirationDate <= :thresholdDate', {thresholdDate})
            .andWhere('batch.expirationDate >= :today', {today})
            .andWhere('batch.count > 0')
            .orderBy('batch.expirationDate', 'ASC')
            .getMany();
    }

    async getDrugsPaginated(pagination: {page?: number; limit?: number; search?: string}) {
        const page = Math.max(1, pagination.page || 1);
        const limit = Math.min(100, Math.max(1, pagination.limit || 10));
        const skip = (page - 1) * limit;

        const where = pagination.search
            ? [
                  {name: ILike(`%${pagination.search}%`)},
                  {brand: ILike(`%${pagination.search}%`)},
                  {company: ILike(`%${pagination.search}%`)},
              ]
            : undefined;

        const [entities, total] = await this.drugRepo.findAndCount({
            where,
            order: {enteringDate: 'DESC', name: 'ASC', id: 'ASC'},
            skip,
            take: limit,
        });

        if (entities.length === 0) {
            return {items: [], total, page, limit, totalPages: Math.ceil(total / limit) || 0};
        }

        const ids = entities.map((d) => d.id);
        const stockRows = await this.batchRepo
            .createQueryBuilder('batch')
            .select('batch.drugId', 'drugId')
            .addSelect('COALESCE(SUM(batch.count), 0)', 'totalStock')
            .where('batch.drugId IN (:...ids)', {ids})
            .groupBy('batch.drugId')
            .getRawMany<{drugId: string; totalStock: string}>();

        const stockMap = new Map(stockRows.map((r) => [r.drugId, parseInt(r.totalStock, 10) || 0]));

        const items = entities.map((entity) => ({
            ...entity,
            totalStock: stockMap.get(entity.id) ?? 0,
        }));

        return {
            items,
            total,
            page,
            limit,
            totalPages: Math.ceil(total / limit) || 0,
        };
    }

    async getCatalogStats() {
        const totalDrugs = await this.drugRepo.count();
        const batchAgg = await this.batchRepo
            .createQueryBuilder('batch')
            .select('COALESCE(SUM(batch.count), 0)', 'units')
            .addSelect('COUNT(batch.id)', 'batches')
            .getRawOne<{units: string; batches: string}>();

        return {
            totalDrugs,
            totalBatches: parseInt(String(batchAgg?.batches ?? '0'), 10) || 0,
            totalUnits: Number(batchAgg?.units ?? 0),
        };
    }
}
