/** Calendar date (YYYY-MM-DD) in the user's own time zone, unlike toISOString() which is UTC. */
export function localDateString(date: Date = new Date()): string {
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
}
