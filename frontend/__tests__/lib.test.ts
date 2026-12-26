import en from '@/messages/en.json';
import fa from '@/messages/fa.json';
import {parseIRR} from '@/lib/currency';
import {localDateString} from '@/lib/date';
import {fetchAllPages} from '@/lib/fetchAllPages';
import {isValidPassword} from '@/lib/passwordPolicy';

const keys = (node: object, prefix = ''): string[] =>
    Object.entries(node).flatMap(([k, v]) =>
        typeof v === 'string' ? [prefix + k] : keys(v, `${prefix}${k}.`)
    );

it('en and fa catalogs have the same keys', () => {
    expect(keys(fa).sort()).toEqual(keys(en).sort());
});

it('parseIRR reads separators and Persian digits, and refuses blanks', () => {
    expect(parseIRR('1,000,000')).toBe(1000000);
    expect(parseIRR('۱٬۲۵۰')).toBe(1250);
    expect(parseIRR('0')).toBe(0);
    expect([parseIRR(''), parseIRR('  '), parseIRR('-5'), parseIRR('12.5'), parseIRR('abc')]).toEqual(
        Array(5).fill(null)
    );
});

it('localDateString uses the local calendar day', () => {
    expect(localDateString(new Date(2026, 0, 5, 0, 30))).toBe('2026-01-05');
});

it('fetchAllPages joins pages without repeats, and never returns a partial list', async () => {
    const pages: Record<number, unknown> = {
        1: {items: [{id: 'a'}, {id: 'b'}], totalPages: 2},
        2: {items: [{id: 'b'}, {id: 'c'}], totalPages: 2},
    };
    const get = jest.fn(async (_url: string, config: any) => pages[config.params.page]);
    expect(await fetchAllPages(get as any, '/x')).toEqual([{id: 'a'}, {id: 'b'}, {id: 'c'}]);
    delete pages[2];
    expect(await fetchAllPages(get as any, '/x')).toBeUndefined();
});

it('isValidPassword matches the server policy', () => {
    expect(isValidPassword('abcdefg1')).toBe(true);
    expect(['abcdef1', 'abcdefgh', '12345678'].some(isValidPassword)).toBe(false);
});
