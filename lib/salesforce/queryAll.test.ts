import { describe, test, expect, vi } from "vitest";
import { fetchAllRecords, type QueryBatch } from "./queryAll";

/** One test row. Only its position matters. */
type Row = { n: number };

/**
 * Builds the rows numbered from `start` up to but not including `end`.
 *
 * @param {number} start - The first row number.
 * @param {number} end - One past the last row number.
 * @returns {Row[]} The rows, in order.
 */
function rows(start: number, end: number): Row[] {
    return Array.from({ length: end - start }, (_, i) => ({ n: start + i }));
}

/**
 * Splits rows into batches the way Salesforce does.
 * Every batch but the last links to the next one.
 *
 * @param {Row[]} all - Every row of the result.
 * @param {number} batchSize - The most rows one batch holds.
 * @returns {QueryBatch<Row>[]} The batches, in order.
 */
function batches(all: Row[], batchSize: number): QueryBatch<Row>[] {
    const out: QueryBatch<Row>[] = [];
    for (let i = 0; i < all.length; i += batchSize) {
        const last = i + batchSize >= all.length;
        out.push({
            done: last,
            totalSize: all.length,
            records: all.slice(i, i + batchSize),
            ...(last ? {} : { nextRecordsUrl: `/query/01g-${i + batchSize}` }),
        });
    }
    return out;
}

/**
 * Builds a fetchNext that serves the given batches by their link.
 *
 * @param {QueryBatch<Row>[]} all - The batches, in order.
 * @returns {(url: string) => Promise<QueryBatch<Row>>} A mock fetchNext.
 */
function serve(all: QueryBatch<Row>[]) {
    return vi.fn(async (url: string) => {
        const i = all.findIndex((b) => b.nextRecordsUrl === url);
        return all[i + 1];
    });
}

describe("fetchAllRecords", () => {
    test("returns a single-batch result as is, without fetching more", async () => {
        const [only] = batches(rows(0, 40), 250);
        const fetchNext = serve([only]);

        expect(await fetchAllRecords(only, fetchNext)).toEqual(rows(0, 40));
        expect(fetchNext).not.toHaveBeenCalled();
    });

    // NALES27 had 520 delegate rows, and Salesforce sent them 250 at a time.
    // Reading only the first batch showed sponsors 171 delegates instead of 380.
    test("follows every batch link so no row is dropped", async () => {
        const all = batches(rows(0, 520), 250);
        const fetchNext = serve(all);

        const result = await fetchAllRecords(all[0], fetchNext);

        expect(result).toEqual(rows(0, 520));
        expect(fetchNext).toHaveBeenCalledTimes(2);
        expect(fetchNext).toHaveBeenNthCalledWith(1, "/query/01g-250");
        expect(fetchNext).toHaveBeenNthCalledWith(2, "/query/01g-500");
    });

    test("returns an empty result as empty", async () => {
        const empty: QueryBatch<Row> = { done: true, totalSize: 0, records: [] };

        expect(await fetchAllRecords(empty, serve([empty]))).toEqual([]);
    });

    test("throws rather than return part of the result", async () => {
        const broken: QueryBatch<Row> = {
            done: false,
            totalSize: 520,
            records: rows(0, 250),
        };

        await expect(fetchAllRecords(broken, serve([broken]))).rejects.toThrow(
            "Salesforce returned 250 of 520 rows",
        );
    });

    test("does not change the first batch's records", async () => {
        const all = batches(rows(0, 300), 250);

        await fetchAllRecords(all[0], serve(all));

        expect(all[0].records).toEqual(rows(0, 250));
    });
});
