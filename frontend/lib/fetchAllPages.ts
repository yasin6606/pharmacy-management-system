import {PaginatedResponse} from '@/types';

type Get = <T>(url: string, config?: object) => Promise<T | undefined>;

/** The server caps `limit` at 100. */
const PAGE_SIZE = 100;

/**
 * Load every page of a paginated endpoint.
 * Returns undefined when any page fails, so callers never show a silently truncated list.
 */
export async function fetchAllPages<T extends {id: string}>(
    get: Get,
    url: string,
    params: Record<string, string | number> = {}
): Promise<T[] | undefined> {
    const byId = new Map<string, T>();
    let page = 1;
    let totalPages = 1;
    do {
        const data = await get<PaginatedResponse<T>>(url, {params: {...params, page, limit: PAGE_SIZE}});
        if (!data) return undefined;
        data.items.forEach((item) => byId.set(item.id, item));
        totalPages = data.totalPages;
        page++;
    } while (page <= totalPages);
    return Array.from(byId.values());
}
