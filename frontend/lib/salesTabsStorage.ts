/** Open patient tabs survive a refresh or language switch, but never a logout. */
export const SALES_TABS_STORAGE_KEY = 'pharmacy_sales_tabs_v1';

export function clearStoredSalesTabs() {
    if (typeof sessionStorage !== 'undefined') sessionStorage.removeItem(SALES_TABS_STORAGE_KEY);
}
