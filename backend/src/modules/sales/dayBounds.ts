/** Parse a filter value; date-only strings are taken as a local calendar day. */
function parseDay(value: string): Date {
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : new Date(value);
}

/** Turn start/end filter dates into an inclusive range covering both whole days. */
export function dayBounds(startDate?: string, endDate?: string): {from?: Date; to?: Date} {
    const out: {from?: Date; to?: Date} = {};
    if (startDate) {
        const d = parseDay(startDate);
        if (!Number.isNaN(d.getTime())) {
            d.setHours(0, 0, 0, 0);
            out.from = d;
        }
    }
    if (endDate) {
        const d = parseDay(endDate);
        if (!Number.isNaN(d.getTime())) {
            d.setHours(23, 59, 59, 999);
            out.to = d;
        }
    }
    return out;
}
