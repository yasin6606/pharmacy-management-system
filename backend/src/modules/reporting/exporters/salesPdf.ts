import fs from 'fs';
import path from 'path';
import PDFDocument from 'pdfkit';
import {visualRuns} from './bidiText';

/** pdfkit's built-in fonts have no Persian letters. */
const FONT_FILE = 'fonts/Vazirmatn-Regular.ttf';
const fontPath = () => {
    // dist/server.js in production, src/modules/reporting/exporters in development and tests
    const candidates = ['../assets', '../../../../assets'].map((dir) => path.join(__dirname, dir, FONT_FILE));
    const found = candidates.find((file) => fs.existsSync(file));
    if (!found) throw new Error(`Report font not found, looked in: ${candidates.join(', ')}`);
    return found;
};

const COLUMNS = [
    {key: 'date', label: 'Date', width: 70},
    {key: 'branch', label: 'Branch', width: 140},
    {key: 'employee', label: 'Employee', width: 140},
    {key: 'drug', label: 'Drug', width: 180},
    {key: 'totalQuantity', label: 'Quantity', width: 70, numeric: true},
    {key: 'totalRevenue', label: 'Revenue (IRR)', width: 110, numeric: true},
];
const MARGIN = 40;
const PADDING = 4;
const FONT_SIZE = 9;
const LINE_HEIGHT = 15;

// Passing features makes pdfkit shape a run as a whole instead of word by word
const RUN: PDFKit.Mixins.TextOptions = {lineBreak: false, features: ['kern']};

export function renderSalesPdf(rows: Record<string, unknown>[]): Promise<Buffer> {
    return new Promise((resolve, reject) => {
        const doc = new PDFDocument({size: 'A4', layout: 'landscape', margin: MARGIN});
        const buffers: Buffer[] = [];
        doc.on('data', (chunk) => buffers.push(chunk));
        doc.on('end', () => resolve(Buffer.concat(buffers)));
        doc.on('error', reject);
        doc.font(fontPath());

        const widthOf = (line: string) =>
            visualRuns(line).reduce((sum, run) => sum + doc.widthOfString(run, RUN), 0);

        /** Break into lines that fit; a single word that is too long is cut. */
        const wrap = (text: string, width: number): string[] => {
            const lines: string[] = [];
            let line = '';
            for (const word of text.split(/\s+/).filter(Boolean)) {
                const joined = line ? `${line} ${word}` : word;
                if (widthOf(joined) <= width) {
                    line = joined;
                    continue;
                }
                if (line) lines.push(line);
                line = '';
                for (const char of Array.from(word)) {
                    if (line && widthOf(line + char) > width) {
                        lines.push(line);
                        line = '';
                    }
                    line += char;
                }
            }
            if (line || !lines.length) lines.push(line);
            return lines;
        };

        const drawLine = (line: string, x: number, y: number) => {
            for (const run of visualRuns(line)) {
                doc.text(run, x, y, RUN);
                x += doc.widthOfString(run, RUN);
            }
        };

        let y = MARGIN;
        const drawRow = (cells: string[]) => {
            const wrapped = cells.map((cell, i) => wrap(cell, COLUMNS[i].width - 2 * PADDING));
            const height = Math.max(...wrapped.map((lines) => lines.length)) * LINE_HEIGHT + PADDING;
            if (y + height > doc.page.height - MARGIN) {
                doc.addPage();
                y = MARGIN;
                drawHeader();
            }
            let x = MARGIN;
            wrapped.forEach((lines, i) => {
                const {width, numeric} = COLUMNS[i];
                lines.forEach((line, n) => {
                    const left = numeric ? x + width - PADDING - widthOf(line) : x + PADDING;
                    drawLine(line, left, y + PADDING / 2 + n * LINE_HEIGHT);
                });
                x += width;
            });
            y += height;
            doc.moveTo(MARGIN, y).lineTo(x, y).lineWidth(0.5).strokeColor('#cccccc').stroke();
        };
        const drawHeader = () => drawRow(COLUMNS.map((c) => c.label));

        doc.fontSize(16);
        const title = 'Sales Report';
        drawLine(title, (doc.page.width - widthOf(title)) / 2, y);
        y += 36;
        doc.fontSize(FONT_SIZE);

        drawHeader();
        for (const row of rows) {
            drawRow(
                COLUMNS.map(({key, numeric}) =>
                    numeric ? Number(row[key] ?? 0).toLocaleString('en-US') : String(row[key] ?? '')
                )
            );
        }
        doc.end();
    });
}
