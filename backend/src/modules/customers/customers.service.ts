import {Repository, ILike} from 'typeorm';
import {AppDataSource} from '../../core/config/database';
import {Customer} from './entities/Customer';
import {AppError} from '../../core/errors/AppError';
import {toPaginatedResult} from '../../core/utils/pagination';
import {pageArgs} from '../inventory/validators';

const OPTIONAL_FIELDS = [
    'phone',
    'nationalId',
    'allergies',
    'defaultInsuranceProvider',
    'defaultInsuranceMemberId',
    'notes',
] as const;

/** Copy editable fields only, so a request can never set id or timestamps. */
function editableFields(data: Partial<Customer>): Partial<Customer> {
    const out: Partial<Customer> = {};
    if (data.firstName !== undefined) out.firstName = String(data.firstName ?? '').trim();
    if (data.lastName !== undefined) out.lastName = String(data.lastName ?? '').trim();
    for (const key of OPTIONAL_FIELDS) {
        if (data[key] !== undefined) out[key] = data[key];
    }
    return out;
}

export class CustomersService {
    private repo(): Repository<Customer> {
        return AppDataSource.getRepository(Customer);
    }

    async list(page = 1, limit = 20, search?: string) {
        const paging = pageArgs(page, limit);
        const where = search
            ? [
                  {firstName: ILike(`%${search}%`)},
                  {lastName: ILike(`%${search}%`)},
                  {phone: ILike(`%${search}%`)},
                  {nationalId: ILike(`%${search}%`)},
              ]
            : {};
        const [items, total] = await this.repo().findAndCount({
            where: where as any,
            order: {updatedAt: 'DESC', id: 'ASC'},
            skip: paging.skip,
            take: paging.limit,
        });
        return toPaginatedResult(items, total, paging.page, paging.limit);
    }

    async get(id: string) {
        const c = await this.repo().findOne({where: {id}});
        if (!c) throw AppError.notFound('Customer not found');
        return c;
    }

    async create(data: Partial<Customer>) {
        const fields = editableFields(data);
        if (!fields.firstName || !fields.lastName) {
            throw AppError.badRequest('firstName and lastName are required');
        }
        return this.repo().save(this.repo().create(fields));
    }

    async update(id: string, data: Partial<Customer>) {
        const c = await this.get(id);
        Object.assign(c, editableFields(data));
        if (!c.firstName || !c.lastName) {
            throw AppError.badRequest('firstName and lastName are required');
        }
        return this.repo().save(c);
    }
}
