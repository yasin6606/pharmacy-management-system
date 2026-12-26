import {LossReportsService} from '../src/modules/loss-reports/loss-reports.service';
import {AppDataSource} from '../src/core/config/database';
import {AppError} from '../src/core/errors/AppError';

jest.mock('../src/core/config/database', () => ({
    AppDataSource: {
        getRepository: jest.fn(),
        transaction: jest.fn(),
    },
}));

// Mirror enum values used in service
const PENDING = 'pending';
const APPROVED = 'approved';
const REJECTED = 'rejected';

describe('LossReportsService.review', () => {
    let service: LossReportsService;

    beforeEach(() => {
        (AppDataSource.getRepository as jest.Mock).mockReturnValue({});
        service = new LossReportsService();
    });

    it('404 when report missing', async () => {
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => {
            const manager = {
                findOne: jest.fn().mockResolvedValue(null),
                save: jest.fn(),
            };
            return cb(manager);
        });

        await expect(
            service.review('r1', APPROVED as any, 'reviewer-1')
        ).rejects.toMatchObject({statusCode: 404});
    });

    it('rejects already reviewed reports', async () => {
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => {
            const manager = {
                findOne: jest.fn().mockResolvedValue({
                    id: 'r1',
                    status: APPROVED,
                }),
                save: jest.fn(),
            };
            return cb(manager);
        });

        await expect(
            service.review('r1', REJECTED as any, 'reviewer-1')
        ).rejects.toMatchObject({message: 'Report already reviewed'});
    });

    it('approves across batches, earliest expiry first', async () => {
        const later = {id: 'a', count: 10, expirationDate: '2028-01-01'};
        const earlier = {id: 'b', count: 2, expirationDate: '2027-01-01'};
        const save = jest.fn(async (...args: any[]) => args[args.length - 1]);

        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) =>
            cb({
                findOne: jest.fn().mockResolvedValue({
                    id: 'r1',
                    status: PENDING,
                    drugId: 'd1',
                    branchId: 'b1',
                    quantity: 5,
                }),
                find: jest.fn().mockResolvedValue([later, earlier]),
                save,
            })
        );

        const report = await service.review('r1', APPROVED as any, 'rev-1');
        expect(earlier.count).toBe(0);
        expect(later.count).toBe(7);
        expect(report.status).toBe(APPROVED);
        const movements = save.mock.calls.filter((c) => c.length === 2).map((c) => c[1].quantity);
        expect(movements).toEqual([-2, -3]);
    });

    it.each([PENDING, undefined, 'bogus'])('rejects review status %p', async (status) => {
        await expect(service.review('r1', status as any, 'rev-1')).rejects.toMatchObject({
            statusCode: 400,
        });
    });
});

describe('LossReportsService.create', () => {
    const create = jest.fn((x) => x);
    const save = jest.fn(async (x) => x);
    let service: LossReportsService;

    beforeEach(() => {
        (AppDataSource.getRepository as jest.Mock).mockReturnValue({create, save});
        service = new LossReportsService();
    });

    it('ignores id, status and review fields from the request', async () => {
        const saved = await service.create({
            id: 'x',
            status: APPROVED,
            reviewedById: 'me',
            drugId: 'd1',
            quantity: 2,
            reason: 'broken',
            branchId: 'b1',
            reportedById: 'e1',
        } as any);
        expect(saved).toEqual({
            drugId: 'd1',
            quantity: 2,
            reason: 'broken',
            branchId: 'b1',
            reportedById: 'e1',
        });
    });

    it('rejects a negative quantity', async () => {
        await expect(
            service.create({drugId: 'd1', quantity: -50, reason: 'x', branchId: 'b1'})
        ).rejects.toMatchObject({statusCode: 400});
    });
});
