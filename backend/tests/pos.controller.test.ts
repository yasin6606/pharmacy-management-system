import {PosController} from '../src/modules/integrations/pos/pos.controller';
import {PosService} from '../src/modules/integrations/pos/pos.service';
import {BehMellatAdapter} from '../src/modules/integrations/pos/adapters/BehMellatAdapter';

jest.mock('../src/core/config/database', () => ({AppDataSource: {getRepository: jest.fn()}}));

describe('POS', () => {
    it.each([true, false])('confirm(%p) says when the session is gone', async (approved) => {
        await expect(new PosService().confirm('BM-unknown', approved)).rejects.toMatchObject({
            statusCode: 404,
            code: 'POS_SESSION_NOT_FOUND',
        });
    });

    it.each([['false'], [undefined], [1]])('confirm rejects approved=%p', async (approved) => {
        const service = {confirm: jest.fn()};
        const next = jest.fn();
        await new PosController(service as any).confirm({body: {referenceCode: 'r', approved}} as any, {} as any, next);
        await new Promise(setImmediate);
        expect(next).toHaveBeenCalledWith(expect.objectContaining({statusCode: 400}));
        expect(service.confirm).not.toHaveBeenCalled();
    });

    describe('charges started with a requestId', () => {
        const request = {employeeId: 'e1', requestId: '11111111-2222-4333-8444-555555555555'};
        const other = (requestId: string) => ({...request, requestId});
        let start: jest.SpyInstance;
        beforeEach(() => {
            start = jest.spyOn(BehMellatAdapter.prototype, 'initiatePayment');
        });
        afterEach(() => start.mockRestore());

        it('starts one charge however often it is repeated, and finds it again', async () => {
            const service = new PosService();
            const [a, b] = await Promise.all([
                service.initiate(1000, 'T', request),
                service.initiate(1000, 'T', request),
            ]);
            expect(b.referenceCode).toBe(a.referenceCode);
            expect(start).toHaveBeenCalledTimes(1);
            await expect(service.findRequest('e1', request.requestId)).resolves.toEqual({
                status: 'started',
                referenceCode: a.referenceCode,
                amount: 1000,
            });
            await expect(service.initiate(2000, 'T', request)).rejects.toMatchObject({statusCode: 409});
        });

        it('reports a charge that is still starting, and one the terminal refused', async () => {
            const service = new PosService();
            const slow = other('21111111-2222-4333-8444-555555555555');
            let answer: (r: object) => void = () => {};
            start.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
            const pending = service.initiate(1000, 'T', slow);
            await expect(service.findRequest('e1', slow.requestId)).resolves.toEqual({status: 'starting'});
            answer({success: false, referenceCode: ''});
            await expect(pending).rejects.toMatchObject({code: 'POS_START_REJECTED'});
            await expect(service.findRequest('e1', slow.requestId)).resolves.toEqual({status: 'failed'});
        });

        it.each([['e1', 'unknown'], ['e2', request.requestId]])('finds nothing for %s %s', async (employee, id) => {
            await expect(new PosService().findRequest(employee, id)).rejects.toMatchObject({
                statusCode: 404,
                code: 'POS_REQUEST_NOT_FOUND',
            });
        });
    });

    it('gives concurrent payments different references', async () => {
        const adapter = new BehMellatAdapter();
        const refs = await Promise.all(
            Array.from({length: 200}, () => adapter.initiatePayment({amount: 1000, terminalId: 'T'}))
        );
        expect(new Set(refs.map((r) => r.referenceCode)).size).toBe(200);
    });
});
