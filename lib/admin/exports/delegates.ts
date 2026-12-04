import type { CsvColumn } from "@/lib/admin/csv";
import { DELEGATE_EXCLUSION_LABEL } from "@/lib/admin/labels";
import type { DelegateRow } from "@/app/admin/delegate-meetings/actions";
import { orBlank } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the delegate overview download, mirroring the Delegate Meetings table.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * The delegate overview download's columns, in order.
 * The table hides a sync chip whose count is 0, but the file writes the 0, so a spreadsheet can sum it.
 */
export const DELEGATE_COLUMNS: CsvColumn<DelegateRow>[] = [
    { header: "Delegate", value: (r) => r.name },
    { header: "Status", value: (r) => (r.exclusion ? DELEGATE_EXCLUSION_LABEL[r.exclusion] : null) },
    { header: "Company", value: (r) => orBlank(r.company) },
    { header: "S2D Meetings", value: (r) => r.s2dCount },
    { header: "D2D Meetings", value: (r) => r.d2dCount },
    { header: "D2D Cap", value: (r) => r.d2dCap },
    { header: "Synced", value: (r) => r.sync.synced },
    { header: "Modified", value: (r) => r.sync.modified },
    { header: "Not Pushed", value: (r) => r.sync.notPushed },
];
