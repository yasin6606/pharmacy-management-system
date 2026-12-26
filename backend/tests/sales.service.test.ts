/**
 * Unit tests for SalesService.recordBatchSale critical path.
 *
 * AppDataSource.transaction is mocked so we can assert:
 *  - validation failures (no branch, empty items, bad qty)
 *  - insufficient stock / wrong branch
 *  - successful multi-item sale decrements stock & writes movements
 * without needing a live PostgreSQL instance.
 */
import {SalesService} from '../src/modules/sales/sales.service';
import {dayBounds} from '../src/modules/sales/dayBounds';
import {AppError} from '../src/core/errors/AppError';
import {AppDataSource} from '../src/core/config/database';

jest.mock('../src/core/config/database', () => ({
    AppDataSource: {
        getRepository: jest.fn(),
        transaction: jest.fn(),
    },
}));

describe('SalesService.recordBatchSale', () => {
    let service: SalesService;

    beforeEach(() => {
        jest.clearAllMocks();
        service = new SalesService();
    });

    it('rejects when branchId is missing', async () => {
        await expect(
            service.recordBatchSale([{drugBatchId: 'b1', quantity: 1}], 'emp-1', '')
        ).rejects.toMatchObject({statusCode: 400, message: 'No branch assigned'});
    });

    it('rejects empty item list', async () => {
        await expect(
            service.recordBatchSale([], 'emp-1', 'branch-1')
        ).rejects.toMatchObject({
            statusCode: 400,
            message: 'Sale must contain at least one item',
        });
    });

    it('rejects non-positive quantity inside the transaction', async () => {
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => {
            const manager = {
                findOne: jest.fn()
                    .mockResolvedValueOnce({value: '0'}) // franchise setting
                    .mockResolvedValueOnce({hasFranchise: false}), // branch
            };
            return cb(manager);
        });

        await expect(
            service.recordBatchSale(
                [{drugBatchId: 'b1', quantity: 0}],
                'emp-1',
                'branch-1'
            )
        ).rejects.toBeInstanceOf(AppError);
    });

    it('throws on insufficient stock under pessimistic lock', async () => {
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => {
            const manager = {
                findOne: jest
                    .fn()
                    .mockResolvedValueOnce(null) // no franchise setting
                    .mockResolvedValueOnce({hasFranchise: false})
                    .mockResolvedValueOnce({
                        id: 'batch-1',
                        count: 2,
                        branchId: 'branch-1',
                        drugId: 'drug-1',
                        sellingPrice: 50,
                        isOffer: false,
                    }),
                decrement: jest.fn(),
                insert: jest.fn(),
                update: jest.fn(),
            };
            return cb(manager);
        });

        await expect(
            service.recordBatchSale(
                [{drugBatchId: 'batch-1', quantity: 5}],
                'emp-1',
                'branch-1'
            )
        ).rejects.toMatchObject({statusCode: 400});
    });

    it('rejects sale when batch belongs to another branch', async () => {
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => {
            const manager = {
                findOne: jest
                    .fn()
                    .mockResolvedValueOnce(null)
                    .mockResolvedValueOnce({hasFranchise: false})
                    .mockResolvedValueOnce({
                        id: 'batch-1',
                        count: 10,
                        branchId: 'other-branch',
                        drugId: 'drug-1',
                        sellingPrice: 50,
                        isOffer: false,
                    }),
                decrement: jest.fn(),
                insert: jest.fn(),
                update: jest.fn(),
            };
            return cb(manager);
        });

        await expect(
            service.recordBatchSale(
                [{drugBatchId: 'batch-1', quantity: 1}],
                'emp-1',
                'branch-1'
            )
        ).rejects.toMatchObject({statusCode: 400});
    });

    it('decrements stock and writes sale + movement on success', async () => {
        const decrement = jest.fn();
        const insert = jest.fn()
            .mockResolvedValueOnce({identifiers: [{id: 'sale-1'}]}) // sale
            .mockResolvedValueOnce({}); // movement

        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => {
            const manager = {
                findOne: jest
                    .fn()
                    .mockResolvedValueOnce({value: '10'}) // franchise amount
                    .mockResolvedValueOnce({hasFranchise: true})
                    .mockResolvedValueOnce({
                        id: 'batch-1',
                        count: 10,
                        branchId: 'branch-1',
                        drugId: 'drug-1',
                        sellingPrice: 100,
                        isOffer: false,
                    }),
                decrement,
                insert,
                update: jest.fn().mockResolvedValue({}),
            };
            return cb(manager);
        });

        const ok = await service.recordBatchSale(
            [{drugBatchId: 'batch-1', quantity: 3}],
            'emp-1',
            'branch-1',
            {method: 'cash'}
        );

        expect(ok).toMatchObject({
            currency: 'IRR',
            insuranceProvider: 'none',
            coveragePercent: 0,
        });
        expect(ok.basketId).toBeTruthy();
        expect(decrement).toHaveBeenCalledWith(
            expect.anything(),
            {id: 'batch-1'},
            'count',
            3
        );
        // sale row + stock movement (+ optional controlled-drug log)
        expect(insert.mock.calls.length).toBeGreaterThanOrEqual(2);
    });

    it('locks batches in id order and checks stock across repeated lines', async () => {
        const batch = (id: string, count: number) => ({
            id,
            count,
            branchId: 'branch-1',
            drugId: 'd',
            sellingPrice: 100,
            isOffer: false,
        });
        const findOne = jest
            .fn()
            .mockResolvedValueOnce(null)
            .mockResolvedValueOnce({hasFranchise: false})
            .mockResolvedValueOnce(batch('a', 5))
            .mockResolvedValueOnce(batch('b', 3))
            .mockResolvedValue({id: 'd'});
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) =>
            cb({
                findOne,
                decrement: jest.fn(),
                insert: jest.fn().mockResolvedValue({identifiers: [{id: 's'}]}),
            })
        );

        await expect(
            service.recordBatchSale(
                [
                    {drugBatchId: 'b', quantity: 2},
                    {drugBatchId: 'a', quantity: 1},
                    {drugBatchId: 'b', quantity: 2},
                ],
                'emp-1',
                'branch-1'
            )
        ).rejects.toMatchObject({message: expect.stringContaining('Insufficient stock')});
        expect(findOne.mock.calls[2][1].where).toEqual({id: 'a'});
        expect(findOne.mock.calls[3][1].where).toEqual({id: 'b'});
    });

    it.each([
        [{quantity: 1}, {method: 'cash'}],
        [{drugBatchId: 'b1', quantity: 1.5}, {method: 'cash'}],
        [{drugBatchId: 'b1', quantity: 1}, {method: 'barter'}],
        [
            {drugBatchId: 'b1', quantity: 1},
            {method: 'cash', insuranceProvider: 'bogus', insuranceMemberId: '1'},
        ],
    ])('rejects invalid input %j %j', async (item, payment) => {
        await expect(
            service.recordBatchSale([item as any], 'emp-1', 'branch-1', payment as any)
        ).rejects.toMatchObject({statusCode: 400});
        expect(AppDataSource.transaction).not.toHaveBeenCalled();
    });
});

describe('dayBounds', () => {
    it('covers the whole end day', () => {
        const {from, to} = dayBounds('2026-12-26', '2026-12-26');
        expect(from).toEqual(new Date(2026, 11, 26, 0, 0, 0, 0));
        expect(to).toEqual(new Date(2026, 11, 26, 23, 59, 59, 999));
    });
});
