import type { CventTable, DelegateBrief, RoundtableListRow, RoundtablesOverview } from "./actions";

// ---------------------------------------------------------------------------
// What the Roundtables page sends to its client table.
//
// The page doesn't show emails, so it drops them here before they reach the browser.
// Emails only leave the server through the unassigned delegates download.
// ---------------------------------------------------------------------------

/** A delegate in the unassigned list, as the page shows it, with no email. */
export type UnassignedDelegate = Omit<DelegateBrief, "email">;

/** Everything the Roundtables table shows. */
export type RoundtablesView = {
    rows: RoundtableListRow[];
    unassigned: UnassignedDelegate[];
    cventTables: CventTable[];
    /** Shown before a run when no D2D meetings exist yet. */
    orderWarning: string | null;
};

/**
 * Picks what the Roundtables table shows out of the list data.
 * Each unassigned delegate is copied field by field, so an email or any field added later stays on the server.
 *
 * @param {RoundtablesOverview} overview - The list data from listRoundtables.
 * @returns {RoundtablesView} The data for the client table.
 */
export function roundtablesView(overview: RoundtablesOverview): RoundtablesView {
    return {
        rows: overview.rows,
        unassigned: overview.unassigned.map((d) => ({ delegateId: d.delegateId, name: d.name, company: d.company })),
        cventTables: overview.cventTables,
        orderWarning: overview.orderWarning,
    };
}
