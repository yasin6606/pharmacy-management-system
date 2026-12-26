/** Calendar date (YYYY-MM-DD) in the user's own time zone, unlike toISOString() which is UTC. */
export function localDateString(date: Date = new Date()): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}

type DateInput = string | number | Date;

const intlLocale = (locale: string) => (locale === 'fa' ? 'fa-IR' : 'en-US');

/** A bare YYYY-MM-DD is a calendar day, not midnight UTC. */
function toDate(value: DateInput): Date {
    const day = typeof value === 'string' ? /^(\d{4})-(\d{2})-(\d{2})$/.exec(value) : null;
    return day ? new Date(Number(day[1]), Number(day[2]) - 1, Number(day[3])) : new Date(value);
}

export function formatDate(value: DateInput, locale: string, options?: Intl.DateTimeFormatOptions): string {
    return toDate(value).toLocaleDateString(intlLocale(locale), options);
}

export function formatDateTime(value: DateInput, locale: string): string {
    return toDate(value).toLocaleString(intlLocale(locale));
}

export function formatTime(value: DateInput, locale: string): string {
    return toDate(value).toLocaleTimeString(intlLocale(locale), {hour: '2-digit', minute: '2-digit'});
}

/** Matches the server: a batch can still be sold on its expiry day. */
export function isExpired(expirationDate: string | null | undefined): boolean {
    return Boolean(expirationDate) && String(expirationDate).slice(0, 10) < localDateString();
}
