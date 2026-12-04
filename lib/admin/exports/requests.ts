import type { CsvColumn } from "@/lib/admin/csv";
import { fmtDateTime } from "@/lib/format";
import type { RequestRow } from "@/app/admin/requests/actions";
import { orBlank } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the requests download, mirroring the Sponsor Meeting Requests table.
// Also used for "All requests" on Sponsor Meetings.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * The requests download's columns, in order.
 * The page shows Created and Updated in each admin's browser timezone, which a server can't know.
 * The file uses the event's timezone instead, like every other date and time column.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<RequestRow>[]} The columns.
 */
export function requestColumns(timeZone: string): CsvColumn<RequestRow>[] {
    return [
        { header: "Requester", value: (r) => r.requesterName },
        { header: "Requester Not In Cvent", value: (r) => r.requesterCancelled },
        { header: "Target", value: (r) => r.targetName },
        { header: "Target Company", value: (r) => orBlank(r.targetCompany) },
        { header: "Target Not In Cvent", value: (r) => r.targetCancelled },
        { header: "Interest Level", value: (r) => r.rank },
        { header: "Created", value: (r) => fmtDateTime(r.createdAt, timeZone) },
        { header: "Updated", value: (r) => fmtDateTime(r.updatedAt, timeZone) },
    ];
}
