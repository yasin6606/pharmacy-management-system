import {AppDataSource} from '../../core/config/database';
import {Employee} from '../employees/entities/Employee';
import {EmployeeSession} from './entities/EmployeeSession';
import bcrypt from 'bcryptjs';
import {signToken} from '../../core/utils/jwt';
import {AppError} from '../../core/errors/AppError';
import {BCRYPT_ROUNDS} from '../../core/utils/passwordPolicy';
import {IsNull, Not} from 'typeorm';

/**
 * Strip sensitive fields before any employee object leaves the service layer.
 */
function sanitizeEmployee(employee: Employee | null) {
    if (!employee) return null;
    const {passwordHash, ...safe} = employee as Employee & {passwordHash?: string};
    return safe;
}

export class AuthService {
    private employeeRepo = AppDataSource.getRepository(Employee);
    private sessionRepo = AppDataSource.getRepository(EmployeeSession);

    async login(email: string, password: string, ipAddress: string) {
        const employee = await this.employeeRepo.findOne({
            where: {email: email.trim().toLowerCase()},
            relations: ['currentBranch'],
        });

        // Constant-ish failure message to avoid user-enumeration side channels
        if (!employee || !(await bcrypt.compare(password, employee.passwordHash))) {
            throw new AppError('Invalid credentials', 401);
        }

        if (employee.isActive === false) {
            throw new AppError('Account disabled', 403);
        }

        const session = this.sessionRepo.create({
            employeeId: employee.id,
            ipAddress: ipAddress || null,
        });
        await this.sessionRepo.save(session);

        const token = signToken({
            userId: employee.id,
            role: employee.role,
            branchId: employee.currentBranchId,
            sessionId: session.id,
        });

        return {
            token,
            employee: sanitizeEmployee(employee),
        };
    }

    async logout(sessionId: string) {
        if (!sessionId) {
            throw new AppError('Session not found', 400);
        }
        await this.sessionRepo.update(sessionId, {logoutTime: new Date()});
    }

    /** Close all open sessions for an employee (password change / disable / role change). */
    async invalidateAllSessions(employeeId: string) {
        await this.sessionRepo
            .createQueryBuilder()
            .update(EmployeeSession)
            .set({logoutTime: new Date()})
            .where('employee_id = :employeeId', {employeeId})
            .andWhere('logout_time IS NULL')
            .execute();
    }

    /** Change own password. Keeps the calling session and closes all others. */
    async changePassword(
        userId: string,
        sessionId: string,
        currentPassword: string,
        newPassword: string
    ) {
        const employee = await this.employeeRepo.findOne({where: {id: userId}});
        if (!employee) throw new AppError('User not found', 404);

        // 400, not 401: the session is valid, and clients sign out on 401
        if (!(await bcrypt.compare(currentPassword, employee.passwordHash))) {
            throw new AppError('Current password is incorrect', 400);
        }

        const passwordHash = await bcrypt.hash(newPassword, BCRYPT_ROUNDS);
        await AppDataSource.transaction(async (manager) => {
            await manager.update(Employee, userId, {passwordHash});
            await manager.update(
                EmployeeSession,
                {employeeId: userId, id: Not(sessionId), logoutTime: IsNull()},
                {logoutTime: new Date()}
            );
        });
    }

    async getProfile(userId: string) {
        const employee = await this.employeeRepo.findOne({
            where: {id: userId},
            relations: ['currentBranch'],
        });
        if (!employee) {
            throw new AppError('User not found', 404);
        }
        if (employee.isActive === false) {
            throw new AppError('Account disabled', 403);
        }
        return sanitizeEmployee(employee);
    }
}
