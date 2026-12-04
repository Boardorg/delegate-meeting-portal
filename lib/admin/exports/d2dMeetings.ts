import type { CsvColumn } from "@/lib/admin/csv";
import type { D2DMeetingRow } from "@/app/admin/delegate-meetings/meetingRows";
import { dayCell, orBlank, sourceCell, syncCell, timeCell } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the "All scheduled" D2D download on Delegate Meetings.
// Each D2D meeting is one row, with both delegates on it.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * The all-D2D download's columns, in order.
 * Times are shown in the event's timezone, as on the pages.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<D2DMeetingRow>[]} The columns.
 */
export function d2dMeetingColumns(timeZone: string): CsvColumn<D2DMeetingRow>[] {
    return [
        { header: "Delegate A", value: (m) => orBlank(m.delegateAName) },
        { header: "Company A", value: (m) => orBlank(m.delegateACompany) },
        { header: "Delegate B", value: (m) => orBlank(m.delegateBName) },
        { header: "Company B", value: (m) => orBlank(m.delegateBCompany) },
        { header: "What They Share", value: (m) => orBlank(m.shared) },
        { header: "Day", value: (m) => dayCell(m.startTime, timeZone) },
        { header: "Time Slot", value: (m) => timeCell(m.startTime, timeZone) },
        { header: "Location", value: (m) => orBlank(m.location) },
        { header: "Cvent Sync", value: (m) => syncCell(m.syncStatus) },
        { header: "Source", value: (m) => sourceCell(m.source) },
    ];
}
