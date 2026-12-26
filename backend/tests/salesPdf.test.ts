import {visualRuns} from '../src/modules/reporting/exporters/bidiText';
import {renderSalesPdf} from '../src/modules/reporting/exporters/salesPdf';

describe('visualRuns', () => {
    it('leaves Latin text alone', () => {
        expect(visualRuns('Aspirin 500 (box)')).toEqual(['Aspirin 500 (box)']);
    });

    it('keeps a Persian phrase whole so its letters can join', () => {
        expect(visualRuns('داروخانه مرکزی')).toEqual(['داروخانه مرکزی']);
    });

    it('draws a number after Persian text on its left', () => {
        expect(visualRuns('آسپرین 500')).toEqual(['500', 'آسپرین ']);
    });

    it('mirrors brackets inside Persian text', () => {
        expect(visualRuns('قرص (جدید)').join('')).toBe('قرص )جدید(');
    });

    it('hands Persian digits over reversed, because the font engine flips them back', () => {
        expect(visualRuns('قرص ۱۲۳')).toEqual(['۳۲۱', 'قرص ']);
        expect(visualRuns('۱۰%')).toEqual(['۰۱', '%']);
    });

    it('handles empty text', () => {
        expect(visualRuns('')).toEqual([]);
    });
});

describe('renderSalesPdf', () => {
    const row = {
        date: '2026-12-26',
        branch: 'شعبه مرکزی',
        employee: 'سارا احمدی',
        drug: 'آسپرین 500 (Bayer)',
        totalQuantity: '3',
        totalRevenue: '1234567',
    };

    it('embeds the Persian font and starts new pages for long reports', async () => {
        const pdf = (await renderSalesPdf(Array(80).fill(row))).toString('latin1');
        expect(pdf.startsWith('%PDF')).toBe(true);
        expect(pdf).toContain('Vazirmatn');
        expect(pdf.match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(1);
    });

    it('handles no rows, missing names and words wider than a column', async () => {
        await expect(renderSalesPdf([])).resolves.toBeInstanceOf(Buffer);
        await expect(
            renderSalesPdf([{...row, branch: null, drug: 'x'.repeat(200)}])
        ).resolves.toBeInstanceOf(Buffer);
    });
});
