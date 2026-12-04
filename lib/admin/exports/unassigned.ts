import type { CsvColumn } from "@/lib/admin/csv";
import type { DelegateBrief } from "@/app/admin/roundtables/actions";
import { orBlank } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the unassigned delegates download on Roundtables.
// It mirrors the Unassigned Delegates table and adds each delegate's email.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/** The unassigned delegates download's columns, in order. */
export const UNASSIGNED_COLUMNS: CsvColumn<DelegateBrief>[] = [
    { header: "Name", value: (d) => d.name },
    { header: "Company", value: (d) => orBlank(d.company) },
    { header: "Email", value: (d) => orBlank(d.email) },
];
