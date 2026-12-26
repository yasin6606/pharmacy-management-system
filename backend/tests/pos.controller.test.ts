import {PosController} from '../src/modules/integrations/pos/pos.controller';
import {BehMellatAdapter} from '../src/modules/integrations/pos/adapters/BehMellatAdapter';

describe('POS', () => {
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
