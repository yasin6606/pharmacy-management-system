import {uuid} from '@/lib/uuid';

it('works without crypto.randomUUID, as on plain http', () => {
    const original = crypto.randomUUID;
    Object.defineProperty(crypto, 'randomUUID', {value: undefined, configurable: true});
    const ids = new Set(Array.from({length: 50}, uuid));
    Object.defineProperty(crypto, 'randomUUID', {value: original, configurable: true});
    expect(ids.size).toBe(50);
    for (const id of ids) {
        expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
    }
});
