import type { CsvColumn } from "@/lib/admin/csv";
import type { DelegateMeetingRow } from "@/app/admin/delegate-meetings/[delegateId]/actions";
import { dayCell, orBlank, sourceCell, syncCell, timeCell } from "./cells";

// ---------------------------------------------------------------------------
// Columns of one delegate's meetings download, mirroring the delegate's meeting table.
// The table shows D2D and S2D meetings, so a Type column tells them apart.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * One delegate's meetings download's columns, in order.
 * Times are shown in the event's timezone, as on the page.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<DelegateMeetingRow>[]} The columns.
 */
export function delegateMeetingColumns(timeZone: string): CsvColumn<DelegateMeetingRow>[] {
    return [
        { header: "Type", value: (m) => (m.kind === "d2d" ? "D2D" : "S2D") },
        { header: "With", value: (m) => m.otherName },
        { header: "Company", value: (m) => orBlank(m.otherCompany) },
        { header: "Not In Cvent", value: (m) => m.otherCancelled },
        // The table's "Hosts in Cvent" chip.
        { header: "Host", value: (m) => m.isHost === true },
        // The table only shows what they share and the score for a D2D meeting with a score.
        { header: "What They Share", value: (m) => (m.kind === "d2d" && m.score !== null ? orBlank(m.shared) : null) },
        { header: "Score", value: (m) => (m.kind === "d2d" ? m.score : null) },
        // The table marks a weak match by highlighting the row.
        { header: "Weak Match", value: (m) => m.weak },
        { header: "Day", value: (m) => dayCell(m.startTime, timeZone) },
        { header: "Time Slot", value: (m) => timeCell(m.startTime, timeZone) },
        { header: "Location", value: (m) => orBlank(m.location) },
        { header: "Cvent Sync", value: (m) => syncCell(m.syncStatus) },
        { header: "Source", value: (m) => sourceCell(m.source) },
    ];
}
