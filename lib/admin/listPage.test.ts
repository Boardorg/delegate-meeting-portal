import { describe, test, expect } from "vitest";
import { searchAndPage } from "./listPage";

// ---------------------------------------------------------------------------
// Searching and paging a list the browser already holds.
// ---------------------------------------------------------------------------

/**
 * Builds rows named "Person 1" to "Person n", at "Acme" for even numbers and "Beta" for odd.
 *
 * @param {number} n - How many rows.
 * @returns {{ name: string; company: string }[]} The rows.
 */
function people(n: number) {
    return Array.from({ length: n }, (_, i) => ({
        name: `Person ${i + 1}`,
        company: (i + 1) % 2 === 0 ? "Acme" : "Beta",
    }));
}

describe("searchAndPage", () => {
    test("returns one page of the rows in their order", () => {
        const out = searchAndPage(people(60), "", 2, 25);
        expect(out.total).toBe(60);
        expect(out.pageCount).toBe(3);
        expect(out.page).toBe(2);
        expect(out.rows[0].name).toBe("Person 26");
        expect(out.rows).toHaveLength(25);
    });

    test("matches the name or company, ignoring case and outer spaces", () => {
        expect(searchAndPage(people(10), "  person 1 ", 1).rows.map((r) => r.name)).toEqual([
            "Person 1",
            "Person 10",
        ]);
        expect(searchAndPage(people(10), "ACME", 1).total).toBe(5);
    });

    test("shows the last page when the page asked for is past the end", () => {
        // Seating someone from the last page can leave it empty, so the page before it is shown.
        const out = searchAndPage(people(26), "", 3, 25);
        expect(out.page).toBe(2);
        expect(out.rows.map((r) => r.name)).toEqual(["Person 26"]);
    });

    test("returns no rows and one page when nothing matches", () => {
        const out = searchAndPage(people(5), "zzz", 1);
        expect(out).toEqual({ rows: [], total: 0, page: 1, pageCount: 1 });
    });
});
