"use client";

import { useState } from "react";
import { searchAndPage, type ListPage, type NamedRow } from "@/lib/admin/listPage";

// ---------------------------------------------------------------------------
// Search and paging for a list the browser already holds, such as the roundtable unassigned lists.
// The admin tables that page on the server use TablePagination instead.
// ---------------------------------------------------------------------------

/**
 * Holds a list's search and page, and returns the page to show.
 * A new search goes back to page 1.
 *
 * @param {T[]} rows - Every row.
 * @returns {ListPage<T> & { query: string; setQuery: (q: string) => void; setPage: (p: number) => void }} The page and its controls.
 */
export function useSearchedList<T extends NamedRow>(rows: T[]) {
    const [query, setQueryState] = useState("");
    const [page, setPage] = useState(1);
    const result = searchAndPage(rows, query, page);

    /**
     * Sets the search and goes back to page 1.
     *
     * @param {string} q - The new search.
     */
    function setQuery(q: string) {
        setQueryState(q);
        setPage(1);
    }

    return { ...result, query, setQuery, setPage };
}

/**
 * The search box above a searched list.
 *
 * @param {{ query: string; setQuery: (q: string) => void; placeholder?: string }} props - The search and its setter.
 * @returns {JSX.Element} The search box.
 */
export function ListSearch({
    query,
    setQuery,
    placeholder = "Search by name or company…",
}: {
    query: string;
    setQuery: (q: string) => void;
    placeholder?: string;
}) {
    return (
        <div className="adm-toolbar adm-list-search">
            <input
                type="search"
                className="adm-input adm-search"
                placeholder={placeholder}
                value={query}
                onChange={(e) => setQuery(e.target.value)}
            />
        </div>
    );
}

/**
 * The footer under a searched list: the count, the page and Prev and Next.
 * It matches TablePagination's look.
 *
 * @param {{ list: ListPage<unknown>; setPage: (p: number) => void; noun: string; busy?: boolean }} props - The page shown and its setter.
 * @returns {JSX.Element} The footer.
 */
export function ListPagination({
    list,
    setPage,
    noun,
    busy,
}: {
    list: ListPage<unknown>;
    setPage: (p: number) => void;
    noun: string;
    busy?: boolean;
}) {
    return (
        <div className="adm-pagination">
            <span className="adm-page-info">
                {list.total} {noun}
                {list.total !== 1 ? "s" : ""} · Page {list.page} of {list.pageCount}
            </span>
            <div className="adm-page-btns">
                <button
                    type="button"
                    className="adm-btn"
                    onClick={() => setPage(list.page - 1)}
                    disabled={list.page <= 1 || busy}
                >
                    ← Prev
                </button>
                <button
                    type="button"
                    className="adm-btn"
                    onClick={() => setPage(list.page + 1)}
                    disabled={list.page >= list.pageCount || busy}
                >
                    Next →
                </button>
            </div>
        </div>
    );
}
