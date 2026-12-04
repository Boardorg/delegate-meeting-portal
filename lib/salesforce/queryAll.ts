// ---------------------------------------------------------------------------
// Paging for Salesforce SOQL results.
//
// Salesforce returns a large result in batches.
// A query with many fields or long text fields gets smaller batches, sometimes only a few hundred rows.
// Each batch says whether it is the last one with `done`.
// When it isn't, `nextRecordsUrl` points at the next batch.
// Kept apart from client.ts so it can be tested without Salesforce or the database.
// ---------------------------------------------------------------------------

/** One batch of a SOQL result, as Salesforce returns it. */
export type QueryBatch<T> = {
    /** True when this is the last batch. */
    done: boolean;
    /** The number of rows in the whole result, across every batch. */
    totalSize: number;
    /** This batch's rows. */
    records: T[];
    /** Where to fetch the next batch. Set only when `done` is false. */
    nextRecordsUrl?: string;
};

/**
 * Collects every row of a SOQL result by following `nextRecordsUrl` until the last batch.
 * Throws instead of returning a partial list.
 * A partial list looks like a real one, so missing rows would go unnoticed.
 *
 * @param {QueryBatch<T>} first - The first batch, from the query itself.
 * @param {(nextRecordsUrl: string) => Promise<QueryBatch<T>>} fetchNext - Fetches the batch at a `nextRecordsUrl`.
 * @returns {Promise<T[]>} Every row of the result, in the order Salesforce returned them.
 * @throws {Error} When a batch isn't the last one but has no `nextRecordsUrl`.
 */
export async function fetchAllRecords<T>(
    first: QueryBatch<T>,
    fetchNext: (nextRecordsUrl: string) => Promise<QueryBatch<T>>,
): Promise<T[]> {
    const records = [...first.records];
    let batch = first;

    while (!batch.done) {
        if (!batch.nextRecordsUrl) {
            throw new Error(
                `Salesforce returned ${records.length} of ${first.totalSize} rows ` +
                    "and no link to the rest.",
            );
        }
        batch = await fetchNext(batch.nextRecordsUrl);
        records.push(...batch.records);
    }

    return records;
}
