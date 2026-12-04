import type { NextRequest } from "next/server";
import { getActiveEventCode, isAdminViewer } from "@/lib/admin/globalState";
import { toCsv, type CsvColumn } from "@/lib/admin/csv";
import {
    CVENT_UNREADABLE_MESSAGE,
    exportFilename,
    parseExportRequest,
    type ExportRequest,
} from "@/lib/admin/exports/kinds";
import { requestColumns } from "@/lib/admin/exports/requests";
import { SPONSOR_COLUMNS } from "@/lib/admin/exports/sponsors";
import { sponsorMeetingColumns } from "@/lib/admin/exports/sponsorMeetings";
import { DELEGATE_COLUMNS } from "@/lib/admin/exports/delegates";
import { d2dMeetingColumns } from "@/lib/admin/exports/d2dMeetings";
import { delegateMeetingColumns } from "@/lib/admin/exports/delegateMeetings";
import { roundtableColumns } from "@/lib/admin/exports/roundtables";
import { UNASSIGNED_COLUMNS } from "@/lib/admin/exports/unassigned";
import { listRequestRows } from "@/app/admin/requests/actions";
import { listSponsorRows } from "@/app/admin/meetings/actions";
import { listAllSponsorMeetingRows, loadMeetingDetail } from "@/app/admin/meetings/[sponsorId]/actions";
import { listAllD2DMeetingRows, listDelegateRows } from "@/app/admin/delegate-meetings/actions";
import { loadDelegateMeetingDetail } from "@/app/admin/delegate-meetings/[delegateId]/actions";
import { listRoundtables } from "@/app/admin/roundtables/actions";
import { loadEventScheduleData } from "@/lib/cvent/mapper";
import { allCventRead, scheduleWasRead, type CventReads } from "@/lib/cvent/reads";

// ---------------------------------------------------------------------------
// /admin/export/[kind]: every admin CSV download.
//
// The event is the active event from the admin cookie, as on the pages.
// Each download is the whole list for that event, built by the same row
// functions as its table, so it ignores the table's search, sort and page.
//
// Route handlers don't run inside app/admin/layout.tsx, so this checks the
// admin role itself with isAdminViewer().
// Expected failures come back as plain-text responses rather than thrown errors.
// ---------------------------------------------------------------------------

/** A built download: its CSV text, and the company or delegate name for the file name. */
type BuiltExport = { ok: true; csv: string; name?: string };

/** A download that can't be built, with the status and message to refuse it with. */
type RefusedExport = { ok: false; status: 404 | 503; message: string };

/** The refusal when the sponsor or delegate a download names isn't known for the event. */
const NOT_FOUND: RefusedExport = {
    ok: false,
    status: 404,
    message: "That sponsor or delegate wasn't found for this event.",
};

/** The refusal when a Cvent read a download depends on fails, so the rows would be incomplete. */
const CVENT_UNREADABLE: RefusedExport = { ok: false, status: 503, message: CVENT_UNREADABLE_MESSAGE };

/**
 * Builds a plain-text response for a refused or missing download.
 *
 * @param {number} status - The HTTP status.
 * @param {string} message - The message.
 * @returns {Response} The response.
 */
function textResponse(status: number, message: string): Response {
    return new Response(message, {
        status,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });
}

/**
 * Builds a download's CSV, unless a Cvent read its rows depend on failed.
 * No partial file is sent, because a file is easy to share as if it were complete.
 *
 * @param {Partial<CventReads>} reads - Which reads behind the rows succeeded, from the same load as the rows.
 * @param {T[]} rows - The rows.
 * @param {CsvColumn<T>[]} columns - The columns.
 * @param {string} [name] - The company or delegate name for the file name.
 * @returns {BuiltExport | RefusedExport} The CSV, or a 503 refusal.
 */
function csvUnlessUnread<T>(
    reads: Partial<CventReads>,
    rows: T[],
    columns: CsvColumn<T>[],
    name?: string,
): BuiltExport | RefusedExport {
    if (!allCventRead(reads)) return CVENT_UNREADABLE;
    return { ok: true, csv: toCsv(rows, columns), name };
}

/**
 * Builds one download for an event.
 * Refuses with 503 when a Cvent read it depends on fails: the appointment list, the attendee lookup or the event schedule.
 * Refuses with 404 when the sponsor or delegate it names isn't known for the event.
 * The 503 is checked first, because a failed attendee lookup leaves every sponsor and delegate unknown.
 *
 * @param {ExportRequest} request - The parsed download request.
 * @param {string} eventCode - The active event.
 * @returns {Promise<BuiltExport | RefusedExport>} The CSV and name, or why it was refused.
 */
async function buildExport(request: ExportRequest, eventCode: string): Promise<BuiltExport | RefusedExport> {
    switch (request.kind) {
        case "requests": {
            // Requests don't use Cvent's appointment list.
            // They need the attendee names, and the event's timezone for Created and Updated.
            // A server can't know the admin's timezone, so the event's is used.
            const [list, schedule] = await Promise.all([listRequestRows(eventCode), loadEventScheduleData(eventCode)]);
            return csvUnlessUnread(
                { ...list.reads, scheduleRead: scheduleWasRead(schedule) },
                list.rows,
                requestColumns(schedule.timezone),
            );
        }
        case "sponsors": {
            const { rows, reads } = await listSponsorRows(eventCode);
            return csvUnlessUnread(reads, rows, SPONSOR_COLUMNS);
        }
        case "sponsor-meetings": {
            if (!request.sponsorId) {
                const all = await listAllSponsorMeetingRows(eventCode);
                return csvUnlessUnread(all.reads, all.rows, sponsorMeetingColumns(all.timezone));
            }
            const { detail, reads } = await loadMeetingDetail({ sponsorId: request.sponsorId, eventCode });
            if (!allCventRead(reads)) return CVENT_UNREADABLE;
            if (!detail) return NOT_FOUND;
            const rows = detail.meetings.map((m) => ({ ...m, sponsorCompany: detail.sponsor.name }));
            return csvUnlessUnread(reads, rows, sponsorMeetingColumns(detail.timezone), detail.sponsor.name);
        }
        case "delegates": {
            const { rows, reads } = await listDelegateRows(eventCode);
            return csvUnlessUnread(reads, rows, DELEGATE_COLUMNS);
        }
        case "d2d-meetings": {
            const all = await listAllD2DMeetingRows(eventCode);
            return csvUnlessUnread(all.reads, all.rows, d2dMeetingColumns(all.timezone));
        }
        case "delegate-meetings": {
            const { detail, reads } = await loadDelegateMeetingDetail({ delegateId: request.delegateId, eventCode });
            if (!allCventRead(reads)) return CVENT_UNREADABLE;
            if (!detail) return NOT_FOUND;
            return csvUnlessUnread(
                reads,
                detail.meetings,
                delegateMeetingColumns(detail.timezone),
                detail.delegate.name,
            );
        }
        case "roundtables": {
            // The timezone comes from the same schedule data as the table times.
            const overview = await listRoundtables(eventCode);
            return csvUnlessUnread(overview.reads, overview.rows, roundtableColumns(overview.timezone));
        }
        case "roundtables-unassigned": {
            // Who is unassigned depends on each delegate's meetings, including those only in Cvent.
            const overview = await listRoundtables(eventCode);
            return csvUnlessUnread(overview.reads, overview.unassigned, UNASSIGNED_COLUMNS);
        }
    }
}

/**
 * Serves one admin CSV download for the active event.
 * A non-admin gets 403.
 * Every kind gets 503 when a Cvent read it depends on fails.
 * An unknown kind, no active event, a missing delegateId, or an unknown sponsor or delegate gets 404.
 *
 * @param {NextRequest} request - The request, for its query string.
 * @param {{ params: Promise<{ kind: string }> }} context - The route params.
 * @returns {Promise<Response>} The CSV file, or a plain-text refusal.
 */
export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ kind: string }> },
): Promise<Response> {
    if (!(await isAdminViewer())) return textResponse(403, "Only admins can download this.");

    const { kind } = await params;
    const parsed = parseExportRequest(kind, request.nextUrl.searchParams);
    if (!parsed.ok) return textResponse(404, parsed.message);

    const eventCode = await getActiveEventCode();
    if (!eventCode) return textResponse(404, "There is no active event to download.");

    const built = await buildExport(parsed.request, eventCode);
    if (!built.ok) return textResponse(built.status, built.message);

    const filename = exportFilename({ eventCode, kind: parsed.request.kind, name: built.name, now: new Date() });
    return new Response(built.csv, {
        status: 200,
        headers: {
            "Content-Type": "text/csv; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Disposition": `attachment; filename="${filename}"`,
        },
    });
}
