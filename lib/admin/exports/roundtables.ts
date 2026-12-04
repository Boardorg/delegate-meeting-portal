import type { CsvColumn } from "@/lib/admin/csv";
import type { RoundtableListRow } from "@/app/admin/roundtables/actions";
import { dayCell, orBlank, syncCell, timeCell } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the roundtables download, mirroring the Roundtables table.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * The roundtables download's columns, in order.
 * Times are shown in the event's timezone, as on the page.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<RoundtableListRow>[]} The columns.
 */
export function roundtableColumns(timeZone: string): CsvColumn<RoundtableListRow>[] {
    return [
        { header: "Table", value: (r) => r.location },
        { header: "Short", value: (r) => r.short },
        { header: "Weak Match", value: (r) => r.weak },
        { header: "Day", value: (r) => dayCell(r.startTime, timeZone) },
        { header: "Time", value: (r) => timeCell(r.startTime, timeZone) },
        // The table shows "No theme yet" as a placeholder, which is an empty cell here.
        { header: "Theme Title", value: (r) => orBlank(r.themeTitle) },
        { header: "Seated", value: (r) => r.seated },
        { header: "Seats", value: (r) => r.seats },
        { header: "What They Share", value: (r) => orBlank(r.summary) },
        { header: "Cvent Sync", value: (r) => syncCell(r.syncStatus) },
    ];
}
