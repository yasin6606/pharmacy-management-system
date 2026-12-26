import {AppDataSource} from '../../core/config/database';
import {Branch} from './entities/Branch';
import {AppError} from '../../core/errors/AppError';
import {paginate} from '../../core/utils/pagination';
import {isForeignKeyViolation} from '../../core/errors/dbErrors';

export class BranchesService {
    private repo = AppDataSource.getRepository(Branch);

    async create(data: Partial<Branch>) {
        const branch = this.repo.create(data);
        return this.repo.save(branch);
    }

    /** Original unpaginated method kept for internal use or backward compatibility */
    async findAll() {
        return this.repo.find();
    }

    /** Paginated method for the list endpoint */
    async findAllPaginated(paginationOptions: { page?: number; limit?: number }) {
        const query = this.repo.createQueryBuilder('branch')
            .orderBy('branch.name', 'ASC')
            .addOrderBy('branch.id', 'ASC');
        return paginate(query, paginationOptions);
    }

    async findById(id: string) {
        const branch = await this.repo.findOneBy({id});
        if (!branch) throw new AppError('Branch not found', 404);
        return branch;
    }

    async update(id: string, data: Partial<Branch>) {
        const branch = await this.findById(id);
        Object.assign(branch, data);
        return this.repo.save(branch);
    }

    async delete(id: string) {
        try {
            const result = await this.repo.delete(id);
            if (result.affected === 0) throw new AppError('Branch not found', 404);
        } catch (err) {
            if (isForeignKeyViolation(err)) {
                throw new AppError('Branch is in use by staff, stock or sales and cannot be deleted', 409);
            }
            throw err;
        }
    }

    async getWarehouse() {
        return this.repo.findOne({where: {isWarehouse: true}});
    }

    async toggleFranchise(branchId: string) {
        const branch = await this.findById(branchId);
        branch.hasFranchise = !branch.hasFranchise;
        return this.repo.save(branch);
    }
}
