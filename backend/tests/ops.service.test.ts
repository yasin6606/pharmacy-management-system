import {OpsService} from '../src/modules/ops/ops.service';
import {AppDataSource} from '../src/core/config/database';

jest.mock('../src/core/config/database', () => ({
    AppDataSource: {
        getRepository: jest.fn(),
        transaction: jest.fn(),
    },
}));

const junior = {userId: 'e1', role: 'junior', branchId: 'b1'};

describe('OpsService', () => {
    let service: OpsService;

    beforeEach(() => {
        jest.resetAllMocks();
        service = new OpsService();
    });

    function mockShift(sales: object[]) {
        const auditRepo = {create: jest.fn((x) => x), save: jest.fn()};
        const manager = {
            findOne: jest.fn().mockResolvedValue({
                id: 's1',
                branchId: 'b1',
                status: 'open',
                openingFloat: 1000,
                openedAt: new Date(),
            }),
            find: jest.fn().mockResolvedValue(sales),
            save: jest.fn(async (x) => x),
            getRepository: jest.fn().mockReturnValue(auditRepo),
        };
        (AppDataSource.transaction as jest.Mock).mockImplementation(async (cb) => cb(manager));
        return auditRepo;
    }

    it('counts fully insured cash sales as zero and audits on the same connection', async () => {
        const auditRepo = mockShift([
            {totalPrice: 5000, insuranceCoverageAmount: 5000, franchiseFee: 0},
            {totalPrice: 2000, insuranceCoverageAmount: 500, franchiseFee: 100},
        ]);
        const shift = await service.closeShift('s1', junior, 2600);
        expect(shift).toMatchObject({expectedCash: 2600, variance: 0, status: 'closed'});
        expect(auditRepo.save).toHaveBeenCalled();
        expect(AppDataSource.getRepository).not.toHaveBeenCalled();
    });

    it("refuses to close another branch's shift", async () => {
        mockShift([]);
        await expect(
            service.closeShift('s1', {...junior, branchId: 'b2'}, 0)
        ).rejects.toMatchObject({statusCode: 403});
    });

    it.each([undefined, '', 'abc', -1])('requires a counted amount (%p)', async (amount) => {
        await expect(service.closeShift('s1', junior, amount)).rejects.toMatchObject({
            statusCode: 400,
        });
    });

    it.each([
        {drugId: 'd', quantity: 5, expirationDate: '2027-01-01'},
        {drugId: 'd', quantity: 0, purchasePrice: 1, expirationDate: '2027-01-01'},
        {drugId: 'd', quantity: 5, purchasePrice: -1, expirationDate: '2027-01-01'},
        {drugId: 'd', quantity: 5, purchasePrice: 1, expirationDate: 'soon'},
        {quantity: 5, purchasePrice: 1, expirationDate: '2027-01-01'},
    ])('rejects goods receipt line %j before writing', async (line) => {
        await expect(
            service.receiveGoods({branchId: 'b1', receivedById: 'e1', lines: [line as any]})
        ).rejects.toMatchObject({statusCode: 400});
        expect(AppDataSource.transaction).not.toHaveBeenCalled();
    });

    it('judges low stock per drug and ignores expired units', async () => {
        const drug = (id: string) => ({id, name: id, minStockLevel: 10});
        const batch = (id: string, drugId: string, count: number, expirationDate = '2999-01-01') => ({
            id,
            drugId,
            count,
            expirationDate,
            drug: drug(drugId),
        });
        (AppDataSource.getRepository as jest.Mock).mockReturnValue({
            find: jest.fn().mockResolvedValue([
                batch('1', 'plenty', 8),
                batch('2', 'plenty', 900),
                batch('3', 'empty', 0),
                batch('4', 'expired', 50, '2020-01-01'),
            ]),
        });

        const {lowStock} = await service.stockAlerts('b1');
        expect(lowStock.map((x) => [x.drugId, x.count])).toEqual([
            ['empty', 0],
            ['expired', 0],
        ]);
        const reorder = await service.reorderSuggestions('b1');
        expect(reorder.map((x) => x.drugId)).toEqual(['empty', 'expired']);
    });

    it('requires two different drugs for an interaction', async () => {
        const base = {severity: 'mild' as const, description: 'x'};
        await expect(
            service.upsertInteraction({...base, drugAId: 'a', drugBId: undefined as any})
        ).rejects.toMatchObject({statusCode: 400});
        await expect(
            service.upsertInteraction({...base, drugAId: 'a', drugBId: 'a'})
        ).rejects.toMatchObject({statusCode: 400});
    });
});
