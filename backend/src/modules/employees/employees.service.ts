import {AppDataSource} from '../../core/config/database';
import {Employee, EmployeeRole} from './entities/Employee';
import {EmployeeBranchHistory} from './entities/EmployeeBranchHistory';
import {Branch} from '../branches/entities/Branch';
import {AppError} from '../../core/errors/AppError';
import {isForeignKeyViolation} from '../../core/errors/dbErrors';
import {paginate} from '../../core/utils/pagination';
import bcrypt from 'bcryptjs';
import {EntityManager, IsNull, Not} from 'typeorm';
import {EmployeeSession} from '../auth/entities/EmployeeSession';
import {BCRYPT_ROUNDS} from '../../core/utils/passwordPolicy';

/** Remove passwordHash from any employee payload */
function sanitizeEmployee<T extends Partial<Employee> | null>(employee: T): T {
    if (!employee) return employee;
    const {passwordHash, ...safe} = employee as any;
    return safe as T;
}

function sanitizeEmployees(employees: Employee[]) {
    return employees.map((e) => sanitizeEmployee(e));
}

export class EmployeesService {
    private employeeRepo = AppDataSource.getRepository(Employee);
    private sessionRepo = AppDataSource.getRepository(EmployeeSession);

    private async invalidateSessions(manager: EntityManager, employeeId: string) {
        await manager.update(
            EmployeeSession,
            {employeeId, logoutTime: IsNull()},
            {logoutTime: new Date()}
        );
    }

    /** Locks the active managers so that concurrent changes cannot remove them all. */
    private lockActiveManagers(manager: EntityManager) {
        return manager.find(Employee, {
            select: {id: true},
            where: {role: EmployeeRole.MANAGER, isActive: true},
            order: {id: 'ASC'},
            lock: {mode: 'pessimistic_write'},
        });
    }

    private assertNotLastManager(activeManagers: Employee[], employeeId: string) {
        if (activeManagers.length === 1 && activeManagers[0].id === employeeId) {
            throw new AppError('At least one active manager is required', 409);
        }
    }

    private async reload(manager: EntityManager, id: string) {
        const employee = await manager.findOne(Employee, {where: {id}, relations: ['currentBranch']});
        return sanitizeEmployee(employee);
    }

    async create(data: Partial<Employee> & {password?: string}) {
        if (data.email) data.email = data.email.trim().toLowerCase();
        const existing = await this.employeeRepo.findOne({where: {email: data.email}});
        if (existing) throw new AppError('Email already in use', 400);

        if (data.password) {
            data.passwordHash = await bcrypt.hash(data.password, BCRYPT_ROUNDS);
            delete (data as any).password;
        }

        if (!data.passwordHash) {
            throw new AppError('Password is required', 400);
        }

        const employee = this.employeeRepo.create(data);
        const saved = await this.employeeRepo.save(employee);
        return sanitizeEmployee(saved);
    }

    async findAll() {
        const employees = await this.employeeRepo.find({relations: ['currentBranch']});
        return sanitizeEmployees(employees);
    }

    async findById(id: string) {
        const employee = await this.employeeRepo.findOne({
            where: {id},
            relations: ['currentBranch'],
        });
        if (!employee) throw new AppError('Employee not found', 404);
        return sanitizeEmployee(employee);
    }

    async findAllPaginated(pagination: {page?: number; limit?: number}) {
        const query = this.employeeRepo
            .createQueryBuilder('employee')
            .leftJoinAndSelect('employee.currentBranch', 'branch')
            .orderBy('employee.fullName', 'ASC')
            .addOrderBy('employee.id', 'ASC');

        const result = await paginate(query, pagination);
        return {
            ...result,
            items: sanitizeEmployees(result.items),
        };
    }

    async update(employeeId: string, data: Partial<Employee> & {password?: string; isActive?: boolean}) {
        const id = employeeId.toLowerCase(); // compared with ids from the database
        const {password, email, ...rest} = data;
        delete (rest as any).passwordHash;
        const newHash = password ? await bcrypt.hash(password, BCRYPT_ROUNDS) : null;

        return AppDataSource.transaction(async (manager) => {
            const repo = manager.getRepository(Employee);

            const mayRemoveManager =
                rest.isActive === false || (rest.role !== undefined && rest.role !== EmployeeRole.MANAGER);
            const activeManagers = mayRemoveManager ? await this.lockActiveManagers(manager) : [];

            // Without the currentBranch relation: a loaded relation overrides currentBranchId on save
            const employee = await repo.findOne({where: {id}, lock: {mode: 'pessimistic_write'}});
            if (!employee) throw new AppError('Employee not found', 404);
            if (mayRemoveManager) this.assertNotLastManager(activeManagers, id);

            const mustInvalidate =
                newHash !== null ||
                rest.isActive === false ||
                (rest.role !== undefined && rest.role !== employee.role);

            if (email !== undefined) {
                const normalized = email.trim().toLowerCase();
                const taken = await repo.findOne({where: {email: normalized, id: Not(id)}});
                if (taken) throw new AppError('Email already in use', 400);
                employee.email = normalized;
            }
            if (newHash) employee.passwordHash = newHash;
            Object.assign(employee, rest);

            await repo.save(employee);
            if (mustInvalidate) await this.invalidateSessions(manager, id);
            return this.reload(manager, id);
        });
    }

    /** Hard delete, only for staff without business history; others should be deactivated. */
    async delete(employeeId: string) {
        const id = employeeId.toLowerCase();
        try {
            await AppDataSource.transaction(async (manager) => {
                const activeManagers = await this.lockActiveManagers(manager);
                this.assertNotLastManager(activeManagers, id);

                await manager.delete(EmployeeSession, {employeeId: id});
                await manager.delete(EmployeeBranchHistory, {employeeId: id});
                const result = await manager.delete(Employee, {id});
                if (result.affected === 0) throw new AppError('Employee not found', 404);
            });
        } catch (err) {
            if (isForeignKeyViolation(err)) {
                throw new AppError(
                    'Employee has recorded activity and cannot be deleted. Deactivate the account instead.',
                    409
                );
            }
            throw err;
        }
    }

    async changeBranch(employeeId: string, newBranchId: string) {
        return AppDataSource.transaction(async (manager) => {
            const employee = await manager.findOne(Employee, {
                where: {id: employeeId},
                lock: {mode: 'pessimistic_write'},
            });
            if (!employee) throw new AppError('Employee not found', 404);

            const branch = await manager.findOne(Branch, {where: {id: newBranchId}});
            if (!branch) throw new AppError('Branch not found', 404);

            if (employee.currentBranchId && employee.currentBranchId !== branch.id) {
                await manager.insert(EmployeeBranchHistory, {
                    employeeId,
                    branchId: employee.currentBranchId,
                });
            }

            await manager.update(Employee, {id: employeeId}, {currentBranchId: newBranchId});
            return this.reload(manager, employeeId);
        });
    }

    async getSessions(employeeId: string) {
        return this.sessionRepo.find({
            where: {employeeId},
            order: {loginTime: 'DESC'},
        });
    }
}
