import {AppError} from '../../core/errors/AppError';

/**
 * Input guards shared by the stock, sales and ops services.
 *
 * TypeORM ignores `undefined` in `where`, so a missing id would silently match an
 * arbitrary row: every id coming from a request must go through `requireId`.
 * Ids are lower-cased because Postgres compares uuids regardless of case but JS does not.
 */
export function requireId(value: unknown, label: string): string {
    if (typeof value !== 'string' || !value.trim()) {
        throw new AppError(`${label} is required`, 400);
    }
    return value.trim().toLowerCase();
}

/** Accept a number or a plain numeric string; anything else is NaN. */
function toNumber(value: unknown): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string' && value.trim() !== '') return Number(value);
    return NaN;
}

export function nonNegativeInt(value: unknown, label: string): number {
    const n = toNumber(value);
    if (!Number.isInteger(n)) throw new AppError(`${label} must be a whole number`, 400);
    if (n < 0) throw new AppError(`${label} cannot be negative`, 400);
    return n;
}

export function positiveInt(value: unknown, label: string): number {
    const n = toNumber(value);
    if (!Number.isInteger(n)) throw new AppError(`${label} must be a whole number`, 400);
    if (n <= 0) throw new AppError(`${label} must be positive`, 400);
    return n;
}

/** Amount in whole IRR. */
export function nonNegativeAmount(value: unknown, label: string): number {
    const n = toNumber(value);
    if (!Number.isFinite(n)) throw new AppError(`${label} must be a number`, 400);
    if (n < 0) throw new AppError(`${label} cannot be negative`, 400);
    return Math.round(n);
}

export function validDate(value: unknown, label: string): Date {
    const d =
        value instanceof Date || (typeof value === 'string' && value.trim())
            ? new Date(value)
            : new Date(NaN);
    if (Number.isNaN(d.getTime())) throw new AppError(`${label} must be a valid date`, 400);
    return d;
}

/** Clamp paging before it reaches the query, using the same bounds as toPaginatedResult. */
export function pageArgs(page: number, limit: number) {
    const safePage = Math.max(1, Math.trunc(page) || 1);
    const safeLimit = Math.min(100, Math.max(1, Math.trunc(limit) || 10));
    return {page: safePage, limit: safeLimit, skip: (safePage - 1) * safeLimit};
}
