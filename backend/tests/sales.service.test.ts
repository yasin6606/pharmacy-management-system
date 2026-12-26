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
                    .mockResolvedValueOnce(null) // open shift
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
                    .mockResolvedValueOnce(null) // open shift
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
                    .mockResolvedValueOnce(null) // open shift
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
                    .mockResolvedValueOnce(null) // open shift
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
            .mockResolvedValueOnce(null) // open shift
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
        expect(findOne.mock.calls[3][1].where).toEqual({id: 'a'});
        expect(findOne.mock.calls[4][1].where).toEqual({id: 'b'});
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

describe('SalesService.recordBatchSale retries and totals', () => {
    const requestId = '11111111-2222-4333-8444-555555555555';
    const line = {drugBatchId: 'batch-1', quantity: 2};

    /** findOne answers by entity, so the tests do not depend on query order. */
    function mockManager(overrides: {batch?: object; recorded?: object[]; usedReference?: object} = {}) {
        const manager = {
            query: jest.fn(),
            find: jest.fn().mockResolvedValue(overrides.recorded ?? []),
            findOne: jest.fn(async (entity: {name: string}) => {
                if (entity.name === 'SaleTransaction') return overrides.usedReference ?? null;
                if (entity.name === 'DrugBatch') {
                    return {id: 'batch-1', count: 10, branchId: 'branch-1', drugId: 'd', sellingPrice: 100, ...overrides.batch};
                }
                return null;
            }),
            decrement: jest.fn(),
            insert: jest.fn().mockResolvedValue({identifiers: [{id: 's'}]}),
        };
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => cb(manager));
        return manager;
    }
    const sell = (options: object, payment: object = {method: 'cash'}, item = line) =>
        new SalesService().recordBatchSale([item], 'emp-1', 'branch-1', payment as any, options);

    const recorded = {
        drugBatchId: 'batch-1',
        quantity: 2,
        branchId: 'branch-1',
        paymentMethod: 'cash',
        insuranceProvider: 'tamin',
        totalPrice: 200,
        insuranceCoverageAmount: 140,
        patientShareAmount: 60,
    };

    it('uses the request id as the basket id', async () => {
        mockManager();
        await expect(sell({requestId, expectedPatientShare: 200})).resolves.toMatchObject({basketId: requestId});
    });

    it('returns the first sale on a retry, even if the price changed since', async () => {
        const manager = mockManager({recorded: [recorded]});
        await expect(sell({requestId, expectedPatientShare: 999})).resolves.toMatchObject({
            basketId: requestId,
            insuranceProvider: 'tamin',
            insuranceCoverageAmount: 140,
            patientShareAmount: 60,
            coveragePercent: 70,
        });
        expect(manager.insert).not.toHaveBeenCalled();
    });

    it('does not report success when the retried basket has other contents', async () => {
        mockManager({recorded: [recorded]});
        await expect(sell({requestId}, undefined, {...line, quantity: 3})).rejects.toMatchObject({
            statusCode: 409,
            code: 'SALE_ALREADY_RECORDED',
        });
    });

    it('refuses an edited basket when the abandoned attempt was saved after all', async () => {
        const manager = mockManager({usedReference: {id: 'first'}});
        await expect(
            sell({requestId, replacesRequestIds: ['11111111-2222-4333-8444-666666666666']})
        ).rejects.toMatchObject({statusCode: 409, code: 'SALE_ALREADY_RECORDED'});
        expect(manager.insert).not.toHaveBeenCalled();
    });

    it('refuses a total other than the one shown', async () => {
        mockManager();
        await expect(sell({expectedPatientShare: 150})).rejects.toMatchObject({
            statusCode: 409,
            code: 'SALE_TOTAL_CHANGED',
        });
    });

    it('refuses a card payment that already paid for a sale', async () => {
        mockManager({usedReference: {id: 'old'}});
        await expect(sell({}, {method: 'pos', posReference: 'R1'})).rejects.toMatchObject({
            statusCode: 409,
            code: 'POS_REFERENCE_USED',
        });
    });

    it('refuses a batch without a selling price', async () => {
        mockManager({batch: {sellingPrice: null}});
        await expect(sell({})).rejects.toMatchObject({statusCode: 400});
    });

    it('refuses an expired batch but sells one on its expiry day', async () => {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, '0');
        const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
        const manager = mockManager({batch: {expirationDate: '2020-01-01'}});
        await expect(sell({})).rejects.toMatchObject({statusCode: 400, code: 'BATCH_EXPIRED'});
        expect(manager.decrement).not.toHaveBeenCalled();
        mockManager({batch: {expirationDate: today}});
        await expect(sell({})).resolves.toBeDefined();
    });

    it('treats differently cased batch ids as one batch', async () => {
        mockManager({batch: {count: 3}});
        await expect(
            new SalesService().recordBatchSale(
                [line, {drugBatchId: 'BATCH-1', quantity: 2}],
                'emp-1',
                'branch-1'
            )
        ).rejects.toMatchObject({message: expect.stringContaining('Insufficient stock')});
    });

    it.each([[{requestId: 'nope'}], [{replacesRequestIds: ['nope']}], [{replacesRequestIds: 'x'}], [{expectedPatientShare: 1.5}]])('rejects option %j', async (options) => {
        mockManager();
        await expect(sell(options)).rejects.toMatchObject({statusCode: 400});
    });
});

describe('dayBounds', () => {
    it('covers the whole end day', () => {
        const {from, to} = dayBounds('2026-12-26', '2026-12-26');
        expect(from).toEqual(new Date(2026, 11, 26, 0, 0, 0, 0));
        expect(to).toEqual(new Date(2026, 11, 26, 23, 59, 59, 999));
    });
});
