import type { CsvColumn } from "@/lib/admin/csv";
import { MATCH_KIND_LABEL } from "@/lib/admin/labels";
import type { SponsorMeetingRow } from "@/app/admin/meetings/[sponsorId]/meetingRows";
import { dayCell, orBlank, sourceCell, syncCell, timeCell } from "./cells";

// ---------------------------------------------------------------------------
// Columns of the sponsor meetings download, mirroring a company's meeting table.
// "All scheduled" and one company's download share them, so one file layout serves both.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/**
 * The sponsor meetings download's columns, in order.
 * Times are shown in the event's timezone, as on the page.
 *
 * @param {string} timeZone - The event's IANA timezone.
 * @returns {CsvColumn<SponsorMeetingRow>[]} The columns.
 */
export function sponsorMeetingColumns(timeZone: string): CsvColumn<SponsorMeetingRow>[] {
    return [
        { header: "Sponsor Company", value: (m) => m.sponsorCompany },
        { header: "Delegate", value: (m) => m.delegateName },
        { header: "Delegate Not In Cvent", value: (m) => m.delegateCancelled },
        // A Cvent row has no match kind, since the portal didn't schedule it.
        { header: "Match", value: (m) => (m.source === "cvent" ? null : MATCH_KIND_LABEL[m.matchKind]) },
        { header: "Company", value: (m) => orBlank(m.delegateCompany) },
        { header: "Rank", value: (m) => m.rank },
        { header: "Day", value: (m) => dayCell(m.startTime, timeZone) },
        { header: "Time Slot", value: (m) => timeCell(m.startTime, timeZone) },
        { header: "Location", value: (m) => orBlank(m.location) },
        { header: "Cvent Sync", value: (m) => syncCell(m.syncStatus) },
        { header: "Source", value: (m) => sourceCell(m.source) },
    ];
}
