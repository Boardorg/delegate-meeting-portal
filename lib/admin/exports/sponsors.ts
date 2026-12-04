import type { CsvColumn } from "@/lib/admin/csv";
import type { SponsorRow } from "@/app/admin/meetings/actions";

// ---------------------------------------------------------------------------
// Columns of the sponsor overview download, mirroring the Sponsor Meetings table.
// To add a column, add one entry to the array.
// ---------------------------------------------------------------------------

/** The sponsor overview download's columns, in order. */
export const SPONSOR_COLUMNS: CsvColumn<SponsorRow>[] = [
    { header: "Company", value: (r) => r.company },
    { header: "Tier", value: (r) => (r.sponsorTier === "diamond" ? "Diamond" : "Standard") },
    { header: "Purchased", value: (r) => r.purchased },
    // The table shows a dash for a bonus of 0 or none, and "+n" otherwise.
    { header: "Bonus", value: (r) => (r.bonus !== null && r.bonus > 0 ? r.bonus : null) },
    { header: "Maximum", value: (r) => r.maximum },
    { header: "Maximum From Tier", value: (r) => r.maximumFromTier },
    { header: "Requests", value: (r) => r.requestCount },
    { header: "Scheduled", value: (r) => r.scheduledCount },
];
