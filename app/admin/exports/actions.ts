"use server";

import { getAdminState } from "@/lib/admin/globalState";
import { loadMatchingContext } from "@/lib/matching/data";
import { loadAttendees } from "@/lib/attendees/loader";
import { sponsorCompaniesByAccountId } from "@/lib/attendees/companies";
import { csvFilename, toCsv } from "@/lib/admin/csv";
import { listRequestsPage } from "@/app/admin/requests/actions";
import { listSponsorsPage } from "@/app/admin/meetings/actions";
import { listDelegatesPage } from "@/app/admin/delegate-meetings/actions";
import {
    DELEGATE_DETAIL_COLUMNS,
    DELEGATE_OVERVIEW_COLUMNS,
    REQUEST_COLUMNS,
    SPONSOR_OVERVIEW_COLUMNS,
    delegateDetailRows,
    delegateMeetingColumns,
    delegateMeetingRows,
    roundtableColumns,
    roundtableRows,
    sponsorMeetingColumns,
    sponsorMeetingRows,
} from "./rows";

// ---------------------------------------------------------------------------
// Server action for the admin CSV downloads.
//
// The Download buttons under the admin tables call this, and the browser saves the text it returns as a file.
// Every download is for the active event and ignores the table's search, sort and page.
// ---------------------------------------------------------------------------

/** The downloads the admin pages offer. */
export type AdminCsvKind =
    | "requests"
    | "sponsor-overview"
    | "sponsor-meetings"
    | "delegate-details"
    | "delegate-overview"
    | "delegate-meetings"
    | "roundtables";

/** A download's file name and text, or why it couldn't be made. */
export type AdminCsvResult =
    | { ok: true; filename: string; csv: string }
    | { ok: false; error: string };

/** A page size big enough to hold every row, so a list loader returns the whole list. */
const ALL_ROWS = Number.MAX_SAFE_INTEGER;

/**
 * Builds one admin CSV download for the active event.
 * Only admins can download, the same rule the admin layout uses.
 *
 * @param {AdminCsvKind} kind - Which download.
 * @param {string} [sponsorId] - One company's Account id, for that company's scheduled meetings.
 * @returns {Promise<AdminCsvResult>} The file name and CSV text, or an error to show.
 */
export async function downloadAdminCsv(kind: AdminCsvKind, sponsorId?: string): Promise<AdminCsvResult> {
    const { user, activeEventCode } = await getAdminState();
    const authDisabled = process.env.NEXT_PUBLIC_DISABLE_LOGIN_AUTHENTICATION === "true";
    if (!authDisabled && user?.role !== "admin") {
        return { ok: false, error: "Error: only admins can download this" };
    }
    if (!activeEventCode) return { ok: false, error: "Error: no event is selected" };
    const eventCode = activeEventCode;

    try {
        switch (kind) {
            case "requests": {
                const page = await listRequestsPage({ eventCode, pageSize: ALL_ROWS });
                return csvResult(eventCode, "requests", toCsv(REQUEST_COLUMNS, page.rows));
            }
            case "sponsor-overview": {
                const page = await listSponsorsPage({ eventCode, sortField: "company", sortDir: "asc", pageSize: ALL_ROWS });
                return csvResult(eventCode, "sponsor-overview", toCsv(SPONSOR_OVERVIEW_COLUMNS, page.rows));
            }
            case "sponsor-meetings": {
                const ctx = await loadMatchingContext(eventCode);
                const columns = sponsorMeetingColumns(ctx.scheduleData.timezone);
                const csv = toCsv(columns, sponsorMeetingRows(ctx, sponsorId));
                // A company's download is named after the company.
                const company = sponsorId ? sponsorCompaniesByAccountId(ctx.attendees).get(sponsorId)?.name : null;
                return csvResult(eventCode, company ? `meetings-${company}` : "sponsor-meetings", csv);
            }
            case "delegate-details": {
                const rows = delegateDetailRows(await loadAttendees(false, eventCode));
                // The attendee list is also empty when Cvent can't be read, so don't save a blank file.
                if (rows.length === 0) {
                    return { ok: false, error: "Error: no delegates were loaded. Try again in a few minutes." };
                }
                return csvResult(eventCode, "delegate-details", toCsv(DELEGATE_DETAIL_COLUMNS, rows));
            }
            case "delegate-overview": {
                const page = await listDelegatesPage({ eventCode, sortField: "name", sortDir: "asc", pageSize: ALL_ROWS });
                return csvResult(eventCode, "delegate-overview", toCsv(DELEGATE_OVERVIEW_COLUMNS, page.rows));
            }
            case "delegate-meetings": {
                const ctx = await loadMatchingContext(eventCode);
                const csv = toCsv(delegateMeetingColumns(ctx.scheduleData.timezone), delegateMeetingRows(ctx));
                return csvResult(eventCode, "delegate-meetings", csv);
            }
            case "roundtables": {
                const ctx = await loadMatchingContext(eventCode);
                const csv = toCsv(roundtableColumns(ctx.scheduleData.timezone), roundtableRows(ctx));
                return csvResult(eventCode, "roundtables", csv);
            }
            default:
                return { ok: false, error: "Error: unknown download" };
        }
    } catch (err) {
        console.error(`downloadAdminCsv: could not build "${kind}" for "${eventCode}".`, err);
        return { ok: false, error: "Error: the download couldn't be made. Try again in a few minutes." };
    }
}

/**
 * Wraps CSV text and its file name in a successful result.
 *
 * @param {string} eventCode - The event.
 * @param {string} name - The download's name.
 * @param {string} csv - The CSV text.
 * @returns {AdminCsvResult} The result.
 */
function csvResult(eventCode: string, name: string, csv: string): AdminCsvResult {
    return { ok: true, filename: csvFilename(eventCode, name), csv };
}
