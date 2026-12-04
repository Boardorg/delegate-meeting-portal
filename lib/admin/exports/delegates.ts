import type { CsvColumn } from "@/lib/admin/csv";
import { DELEGATE_EXCLUSION_LABEL } from "@/lib/admin/labels";
import type { DelegateRow } from "@/app/admin/delegate-meetings/actions";
import { orBlank } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the delegate overview download, mirroring the Delegate Meetings table.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * One of the sync counts, as the table's chips show it.
 * The table hides a chip whose count is 0, so its cell is empty.
 *
 * @param {number} n - The count.
 * @returns {number | null} The count, or null for 0.
 */
function chipCount(n: number): number | null {
    return n > 0 ? n : null;
}

/** The delegate overview download's columns, in order. */
export const DELEGATE_COLUMNS: CsvColumn<DelegateRow>[] = [
    { header: "Delegate", value: (r) => r.name },
    { header: "Status", value: (r) => (r.exclusion ? DELEGATE_EXCLUSION_LABEL[r.exclusion] : null) },
    { header: "Company", value: (r) => orBlank(r.company) },
    { header: "S2D Meetings", value: (r) => r.s2dCount },
    { header: "D2D Meetings", value: (r) => r.d2dCount },
    { header: "D2D Cap", value: (r) => r.d2dCap },
    { header: "Synced", value: (r) => chipCount(r.sync.synced) },
    { header: "Modified", value: (r) => chipCount(r.sync.modified) },
    { header: "Not Pushed", value: (r) => chipCount(r.sync.notPushed) },
];
