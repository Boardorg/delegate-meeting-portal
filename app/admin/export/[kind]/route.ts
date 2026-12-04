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
import { getMeetingDetail, listAllSponsorMeetingRows } from "@/app/admin/meetings/[sponsorId]/actions";
import { listAllD2DMeetingRows, listDelegateRows } from "@/app/admin/delegate-meetings/actions";
import { getDelegateMeetingDetail } from "@/app/admin/delegate-meetings/[delegateId]/actions";
import { listRoundtables } from "@/app/admin/roundtables/actions";
import { loadEventScheduleData } from "@/lib/cvent/mapper";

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

/** The refusal when Cvent's appointment list can't be read, so the rows would be incomplete. */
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
 * Builds a download's CSV, unless Cvent's appointment list couldn't be read for it.
 * No partial file is sent, because a file is easy to share as if it were complete.
 *
 * @param {boolean} appointmentsRead - Whether the rows' loader read Cvent's appointment list.
 * @param {T[]} rows - The rows.
 * @param {CsvColumn<T>[]} columns - The columns.
 * @param {string} [name] - The company or delegate name for the file name.
 * @returns {BuiltExport | RefusedExport} The CSV, or a 503 refusal.
 */
function csvUnlessUnread<T>(
    appointmentsRead: boolean,
    rows: T[],
    columns: CsvColumn<T>[],
    name?: string,
): BuiltExport | RefusedExport {
    if (!appointmentsRead) return CVENT_UNREADABLE;
    return { ok: true, csv: toCsv(rows, columns), name };
}

/**
 * Builds one download for an event.
 * Refuses with 404 when the sponsor or delegate it names isn't known for the event.
 * Refuses with 503 when Cvent's appointment list can't be read, for every kind but requests.
 *
 * @param {ExportRequest} request - The parsed download request.
 * @param {string} eventCode - The active event.
 * @returns {Promise<BuiltExport | RefusedExport>} The CSV and name, or why it was refused.
 */
async function buildExport(request: ExportRequest, eventCode: string): Promise<BuiltExport | RefusedExport> {
    switch (request.kind) {
        case "requests": {
            // Requests don't use Cvent's appointment list, so they download whether or not it can be read.
            // Created and Updated are in the event's timezone, since a server can't know the admin's.
            const [rows, schedule] = await Promise.all([listRequestRows(eventCode), loadEventScheduleData(eventCode)]);
            return { ok: true, csv: toCsv(rows, requestColumns(schedule.timezone)) };
        }
        case "sponsors": {
            const { rows, appointmentsRead } = await listSponsorRows(eventCode);
            return csvUnlessUnread(appointmentsRead, rows, SPONSOR_COLUMNS);
        }
        case "sponsor-meetings": {
            if (!request.sponsorId) {
                const all = await listAllSponsorMeetingRows(eventCode);
                return csvUnlessUnread(all.appointmentsRead, all.rows, sponsorMeetingColumns(all.timezone));
            }
            const detail = await getMeetingDetail({ sponsorId: request.sponsorId, eventCode });
            if (!detail) return NOT_FOUND;
            const rows = detail.meetings.map((m) => ({ ...m, sponsorCompany: detail.sponsor.name }));
            return csvUnlessUnread(
                detail.appointmentsRead,
                rows,
                sponsorMeetingColumns(detail.timezone),
                detail.sponsor.name,
            );
        }
        case "delegates": {
            const { rows, appointmentsRead } = await listDelegateRows(eventCode);
            return csvUnlessUnread(appointmentsRead, rows, DELEGATE_COLUMNS);
        }
        case "d2d-meetings": {
            const all = await listAllD2DMeetingRows(eventCode);
            return csvUnlessUnread(all.appointmentsRead, all.rows, d2dMeetingColumns(all.timezone));
        }
        case "delegate-meetings": {
            const detail = await getDelegateMeetingDetail({ delegateId: request.delegateId, eventCode });
            if (!detail) return NOT_FOUND;
            return csvUnlessUnread(
                detail.appointmentsRead,
                detail.meetings,
                delegateMeetingColumns(detail.timezone),
                detail.delegate.name,
            );
        }
        case "roundtables": {
            // The page reads the timezone from the schedule data the same way.
            const [overview, schedule] = await Promise.all([listRoundtables(eventCode), loadEventScheduleData(eventCode)]);
            return csvUnlessUnread(overview.appointmentsRead, overview.rows, roundtableColumns(schedule.timezone));
        }
        case "roundtables-unassigned": {
            // Who is unassigned depends on each delegate's meetings, including those only in Cvent.
            const overview = await listRoundtables(eventCode);
            return csvUnlessUnread(overview.appointmentsRead, overview.unassigned, UNASSIGNED_COLUMNS);
        }
    }
}

/**
 * Serves one admin CSV download for the active event.
 * A non-admin gets 403.
 * An unknown kind, no active event, a missing delegateId, or an unknown sponsor or delegate gets 404.
 * Every kind but requests gets 503 when Cvent's appointment list can't be read.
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
