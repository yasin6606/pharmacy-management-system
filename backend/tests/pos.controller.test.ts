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

    it('gives concurrent payments different references', async () => {
        const adapter = new BehMellatAdapter();
        const refs = await Promise.all(
            Array.from({length: 200}, () => adapter.initiatePayment({amount: 1000, terminalId: 'T'}))
        );
        expect(new Set(refs.map((r) => r.referenceCode)).size).toBe(200);
    });
});
