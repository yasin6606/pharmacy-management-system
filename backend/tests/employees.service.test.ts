import {EmployeesService} from '../src/modules/employees/employees.service';
import {AppDataSource} from '../src/core/config/database';
import {AppError} from '../src/core/errors/AppError';

jest.mock('../src/core/config/database', () => ({
    AppDataSource: {getRepository: jest.fn(), transaction: jest.fn()},
}));

describe('EmployeesService', () => {
    let service: EmployeesService;
    let employeeRepo: any;
    let manager: any;
    let sessionRepo: any;

    beforeEach(() => {
        employeeRepo = {
            findOne: jest.fn(),
            create: jest.fn((d) => d),
            save: jest.fn(async (d) => ({id: 'e1', ...d})),
            find: jest.fn(),
            delete: jest.fn(),
            createQueryBuilder: jest.fn(),
        };
        sessionRepo = {find: jest.fn()};
        manager = {
            getRepository: () => employeeRepo,
            find: jest.fn(async () => [{id: 'boss'}]), // active managers
            findOne: jest.fn(async () => ({id: 'e1', passwordHash: 'h'})),
            update: jest.fn(),
            delete: jest.fn(async () => ({affected: 1})),
        };

        (AppDataSource.getRepository as jest.Mock)
            .mockReturnValueOnce(employeeRepo)
            .mockReturnValueOnce(sessionRepo);
        (AppDataSource.transaction as jest.Mock).mockImplementation((fn) => fn(manager));

        service = new EmployeesService();
    });

    it('create rejects duplicate email', async () => {
        employeeRepo.findOne.mockResolvedValue({id: 'existing'});
        await expect(
            service.create({email: 'a@b.com', password: 'secret12', fullName: 'A', role: 'junior' as any})
        ).rejects.toMatchObject({statusCode: 400});
    });

    it('create requires password', async () => {
        employeeRepo.findOne.mockResolvedValue(null);
        await expect(
            service.create({email: 'a@b.com', fullName: 'A', role: 'junior' as any})
        ).rejects.toMatchObject({message: 'Password is required'});
    });

    it('create hashes password and strips it from response', async () => {
        employeeRepo.findOne.mockResolvedValue(null);
        const result = await service.create({
            email: 'a@b.com',
            password: 'secret12',
            fullName: 'A',
            role: 'junior' as any,
        });
        expect((result as any).passwordHash).toBeUndefined();
        expect((result as any).password).toBeUndefined();
        expect(employeeRepo.save).toHaveBeenCalled();
    });

    it('findById 404', async () => {
        employeeRepo.findOne.mockResolvedValue(null);
        await expect(service.findById('x')).rejects.toMatchObject({statusCode: 404});
    });

    it('delete 404 when not found', async () => {
        manager.delete.mockResolvedValue({affected: 0});
        await expect(service.delete('x')).rejects.toBeInstanceOf(AppError);
    });

    it('delete keeps staff with history and suggests deactivation', async () => {
        manager.delete.mockRejectedValue(Object.assign(new Error('fk'), {code: '23503'}));
        await expect(service.delete('e1')).rejects.toMatchObject({
            statusCode: 409,
            message: expect.stringContaining('Deactivate'),
        });
    });

    it('update keeps the branch and normalises the email', async () => {
        employeeRepo.findOne
            .mockResolvedValueOnce({id: 'e1', role: 'junior', currentBranchId: 'b1'})
            .mockResolvedValueOnce(null);
        await service.update('e1', {email: ' JR@X.io ', currentBranchId: 'b1'});
        const saved = employeeRepo.save.mock.calls[0][0];
        expect(saved).toMatchObject({email: 'jr@x.io', currentBranchId: 'b1'});
        expect(saved).not.toHaveProperty('currentBranch');
    });

    it('protects the last manager whatever the case of the id', async () => {
        employeeRepo.findOne.mockResolvedValue({id: 'boss', role: 'manager'});
        await expect(service.update('BOSS', {isActive: false})).rejects.toMatchObject({statusCode: 409});
        await expect(service.delete('BOSS')).rejects.toMatchObject({statusCode: 409});
    });

    it.each([[{role: 'junior' as any}], [{isActive: false}]])(
        'the last active manager cannot be changed to %p',
        async (change) => {
            employeeRepo.findOne.mockResolvedValue({id: 'boss', role: 'manager'});
            await expect(service.update('boss', change)).rejects.toMatchObject({statusCode: 409});
            expect(employeeRepo.save).not.toHaveBeenCalled();
        }
    );
});
