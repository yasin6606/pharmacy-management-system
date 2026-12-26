/** Iranian Rial formatting helpers (no decimals in everyday retail). */

const irrFormatter = new Intl.NumberFormat('fa-IR', {
    style: 'decimal',
    maximumFractionDigits: 0,
});

const irrFormatterEn = new Intl.NumberFormat('en-US', {
    style: 'decimal',
    maximumFractionDigits: 0,
});

export function formatIRR(amount: number | string | null | undefined, locale: 'fa' | 'en' = 'en'): string {
    const n = Number(amount ?? 0);
    if (!Number.isFinite(n)) return locale === 'fa' ? '۰ ریال' : '0 IRR';
    const body = locale === 'fa' ? irrFormatter.format(n) : irrFormatterEn.format(n);
    return locale === 'fa' ? `${body} ریال` : `${body} IRR`;
}

export function formatIRRCompact(amount: number | string | null | undefined): string {
    const n = Number(amount ?? 0);
    if (!Number.isFinite(n)) return '0';
    return irrFormatterEn.format(n);
}

/**
 * Parse a whole-rial amount typed by a cashier. Accepts thousands separators and
 * Persian/Arabic digits; returns null when the text is blank or not a whole amount.
 */
export function parseIRR(input: string): number | null {
    const normalized = input
        .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
        .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
        .replace(/[\s,٬،]/g, '');
    return /^\d+$/.test(normalized) ? Number(normalized) : null;
}
