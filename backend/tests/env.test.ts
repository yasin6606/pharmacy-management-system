import {buildDatabaseUrl} from '../src/core/config/env';

describe('buildDatabaseUrl', () => {
    it('adds separately supplied credentials, encoded', () => {
        const url = buildDatabaseUrl('postgresql://postgres:5432/db', 'app', 'a/b#c%zz@d');
        expect(url).toBe('postgresql://app:a%2Fb%23c%25zz%40d@postgres:5432/db');
        expect(decodeURIComponent(new URL(url!).password)).toBe('a/b#c%zz@d');
    });

    it('keeps credentials that are already in the URL', () => {
        const url = 'postgresql://u:p@host:5432/db';
        expect(buildDatabaseUrl(url, 'other', 'x')).toBe(url);
    });
});
