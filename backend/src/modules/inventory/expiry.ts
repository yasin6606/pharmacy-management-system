import {DrugBatch} from './entities/DrugBatch';

/** Expired units cannot be sold or replenish stock; the expiry day itself still counts as usable. */
export function isExpired(batch: Pick<DrugBatch, 'expirationDate'>, now = new Date()): boolean {
    const pad = (n: number) => String(n).padStart(2, '0');
    const day = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
    // Postgres `date` columns arrive as YYYY-MM-DD strings although the entity says Date
    const value: unknown = batch.expirationDate;
    const expiry = value instanceof Date ? day(value) : String(value).slice(0, 10);
    return expiry < day(now);
}
