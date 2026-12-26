/**
 * Open patient tabs, kept per user. They survive a refresh, a language switch and an expired
 * session (a card may already have been charged), but not an explicit logout.
 */
export const salesTabsStorageKey = (userId: string) => `pharmacy_sales_tabs_v1:${userId}`;

export function clearStoredSalesTabs(userId: string) {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(salesTabsStorageKey(userId));
}
