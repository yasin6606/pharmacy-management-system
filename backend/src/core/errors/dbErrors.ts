/** True when Postgres refused a statement because other rows reference the record (SQLSTATE 23503). */
export function isForeignKeyViolation(err: unknown): boolean {
    return (err as {code?: unknown} | null)?.code === '23503';
}
