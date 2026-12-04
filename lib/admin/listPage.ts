import { paginate, DEFAULT_PAGE_SIZE } from "@/lib/admin/pagination";

// ---------------------------------------------------------------------------
// Searching and paging a list the browser already holds.
//
// The admin tables page on the server through the URL.
// Smaller lists, such as the roundtable unassigned lists, arrive whole, so they are searched and paged here instead.
// Pure, so it can be tested without React.
// ---------------------------------------------------------------------------

/** A row that can be searched by name and company. */
export type NamedRow = { name: string; company: string };

/** One page of a searched list. */
export type ListPage<T> = {
    rows: T[];
    /** How many rows match the search. */
    total: number;
    /** The page shown, 1-based, clamped into range. */
    page: number;
    pageCount: number;
};

/**
 * Keeps the rows whose name or company contains the search, case-insensitive, and returns one page of them.
 * The rows keep their order.
 * A page past the end shows the last page, so a list that shrinks never shows an empty page.
 *
 * @param {T[]} rows - Every row.
 * @param {string} query - The search. Blank keeps every row.
 * @param {number} page - The page wanted, 1-based.
 * @param {number} [pageSize] - Rows per page. Defaults to the admin tables' page size.
 * @returns {ListPage<T>} The page.
 */
export function searchAndPage<T extends NamedRow>(
    rows: T[],
    query: string,
    page: number,
    pageSize: number = DEFAULT_PAGE_SIZE,
): ListPage<T> {
    const q = query.trim().toLowerCase();
    const matches = q
        ? rows.filter((r) => r.name.toLowerCase().includes(q) || r.company.toLowerCase().includes(q))
        : rows;
    const p = paginate(matches.length, { page, pageSize });
    return {
        rows: matches.slice(p.offset, p.offset + p.pageSize),
        total: matches.length,
        page: p.page,
        pageCount: p.pageCount,
    };
}
